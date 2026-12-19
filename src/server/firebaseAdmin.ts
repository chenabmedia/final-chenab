import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cert, getApp, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type {
  AdminAccount,
  AdminRole,
  AuditLogEntry,
  CmsArtist,
  CmsEvent,
  CmsRelease,
  CmsState,
  CmsTicketedEvent,
  DemoReviewStatus,
  DemoSubmissionEntry,
  MediaItem,
  MigrationCounts,
  MigrationDryRunReport,
  MigrationSummary,
  PaymentReconciliationStatus,
  PaymentTransactionRecord,
  PaymentTransactionStatus,
  PublishStatus,
  TicketOrderRecord,
  TicketOrderStatus,
} from '../types/media';
import type { SiteContentPatch } from './payloadValidation';
import {
  BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
  isPrimaryOwnerEmail,
  isPrimaryOwnerUid,
  SOLE_SUPER_ADMIN_EMAIL,
  SOLE_SUPER_ADMIN_UID,
  validateAdminAccountMutation,
} from '../lib/adminRbac';
import type { FilteredMigrationPlan } from '../lib/migrationFilter';
import { createEmptyPublishedCmsState, createEmptyTicketedEvent } from '../lib/cmsEmptyState';
import {
  formatDependentRecordsMessage,
  hasTicketedShowContent,
  type ShowDependentRecordsSummary,
} from '../lib/cmsShowHelpers';
import {
  AdminValidationError,
  MediaForbiddenError,
  MediaNotFoundError,
  logServerError,
} from './errorHandling';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

export interface VerifiedAdminActor {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  isBootstrapped: boolean;
}

export interface AdminSdkCredentialStatus {
  mode: 'service_account_json' | 'adc' | 'invalid';
  valid: boolean;
  reason?: string;
}

export interface ParsedServiceAccountResult {
  ok: true;
  serviceAccount: ServiceAccount & {
    project_id: string;
    client_email: string;
    private_key: string;
  };
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('Missing firebase-applet-config.json in workspace root.');
  }
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<FirebaseAppletConfig>;
  const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not provisioned in firebase-applet-config.json.');
  }
  const firestoreDatabaseId =
    typeof parsed.firestoreDatabaseId === 'string' ? parsed.firestoreDatabaseId.trim() : '';
  if (firestoreDatabaseId !== '(default)') {
    throw new Error(
      'Firestore database ID in firebase-applet-config.json must be "(default)".'
    );
  }
  return {
    projectId,
    firestoreDatabaseId,
  };
}

const FIREBASE_CONFIG = loadFirebaseAppletConfig();

export function parseAndValidateServiceAccountJson(
  rawJson: string | undefined,
  expectedProjectId: string = FIREBASE_CONFIG.projectId
): ParsedServiceAccountResult | { ok: false; reason: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, reason: 'FIREBASE_SERVICE_ACCOUNT_JSON is empty.' };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson.trim()) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'FIREBASE_SERVICE_ACCOUNT_JSON must be a JSON object.' };
  }

  if (parsed.type !== undefined && parsed.type !== 'service_account') {
    return {
      ok: false,
      reason: 'FIREBASE_SERVICE_ACCOUNT_JSON must use type "service_account".',
    };
  }

  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const normalizedPrivateKey = rawPrivateKey.replace(/\\n/g, '\n').trim();

  if (!projectId) {
    return { ok: false, reason: 'Service account JSON is missing project_id.' };
  }
  if (projectId !== expectedProjectId) {
    return {
      ok: false,
      reason: `Service account project_id "${projectId}" does not match expected project "${expectedProjectId}".`,
    };
  }
  if (!clientEmail || !clientEmail.includes('@')) {
    return { ok: false, reason: 'Service account JSON is missing a valid client_email.' };
  }
  if (
    !normalizedPrivateKey.includes('BEGIN') ||
    !normalizedPrivateKey.includes('PRIVATE KEY') ||
    !normalizedPrivateKey.includes('END')
  ) {
    return { ok: false, reason: 'Service account JSON is missing a valid PEM private_key.' };
  }

  return {
    ok: true,
    serviceAccount: {
      projectId,
      clientEmail,
      privateKey: normalizedPrivateKey,
      project_id: projectId,
      client_email: clientEmail,
      private_key: normalizedPrivateKey,
    },
  };
}

let adminSdkCredentialStatus: AdminSdkCredentialStatus = {
  mode: 'adc',
  valid: true,
};

function getOrInitAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }

  const rawServiceAccountJson =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (rawServiceAccountJson && rawServiceAccountJson.trim()) {
    const validated = parseAndValidateServiceAccountJson(
      rawServiceAccountJson,
      FIREBASE_CONFIG.projectId
    );
    if (!validated.ok) {
      adminSdkCredentialStatus = {
        mode: 'invalid',
        valid: false,
        reason: validated.reason,
      };
      console.error(`[firebase-admin] ${validated.reason}`);
      return initializeApp({
        projectId: FIREBASE_CONFIG.projectId,
      });
    }
    adminSdkCredentialStatus = {
      mode: 'service_account_json',
      valid: true,
    };
    return initializeApp({
      credential: cert(validated.serviceAccount),
      projectId: FIREBASE_CONFIG.projectId,
    });
  }

  adminSdkCredentialStatus = {
    mode: 'adc',
    valid: true,
  };
  return initializeApp({
    projectId: FIREBASE_CONFIG.projectId,
  });
}

const adminApp = getOrInitAdminApp();
export const adminAuth = getAuth(adminApp);
export const adminDb: Firestore = getFirestore(adminApp);

export const SERVER_FIREBASE_PROJECT_ID = FIREBASE_CONFIG.projectId;
export const SERVER_FIRESTORE_DATABASE_ID = FIREBASE_CONFIG.firestoreDatabaseId;

export function getAdminSdkCredentialStatus(): AdminSdkCredentialStatus {
  return { ...adminSdkCredentialStatus };
}

let loggedBootstrapOverrideWarning = false;

export function getBootstrappedAdminEmail(): string {
  const configured = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  if (configured && configured !== SOLE_SUPER_ADMIN_EMAIL && !loggedBootstrapOverrideWarning) {
    loggedBootstrapOverrideWarning = true;
    console.warn(
      `[rbac] Ignoring BOOTSTRAP_ADMIN_EMAIL override because sole super_admin ownership is locked to ${SOLE_SUPER_ADMIN_EMAIL}.`
    );
  }
  return SOLE_SUPER_ADMIN_EMAIL;
}

export function isPermissionDeniedError(error: unknown): boolean {
  if (!error) return false;
  const err = error as { code?: number | string; message?: string };
  if (err.code === 7 || err.code === 'permission-denied' || err.code === 'PERMISSION_DENIED') {
    return true;
  }
  const msg = String(err.message ?? '').toLowerCase();
  return (
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('could not refresh access token') ||
    msg.includes('unauthenticated')
  );
}

export function isAdminSdkInfraError(error: unknown): boolean {
  if (!error) return false;
  const err = error as { code?: number | string; message?: string };
  const code = String(err.code ?? '');
  if (
    code === 'app/invalid-credential' ||
    code === 'app/network-error' ||
    code === 'app/internal-error' ||
    code === 'auth/internal-error' ||
    code === 'PERMISSION_DENIED' ||
    code === 'UNAVAILABLE' ||
    code === '7' ||
    code === '14'
  ) {
    return true;
  }

  const msg = String(err.message ?? '').toLowerCase();
  return (
    msg.includes('could not load the default credentials') ||
    msg.includes('could not refresh access token') ||
    msg.includes('failed to determine service account') ||
    msg.includes('service account') ||
    msg.includes('metadata') ||
    msg.includes('credential implementation') ||
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('error fetching access token') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('enotfound') ||
    msg.includes('fetch failed')
  );
}

function serializeTimestamp(value: unknown): string {
  if (!value) return '';
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    const fn = (value as { toDate?: () => Date }).toDate;
    if (typeof fn === 'function') return fn().toISOString();
  }
  if (typeof value === 'string') return value;
  return '';
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Checks whether the server-side Firebase Admin SDK runtime identity currently
 * has valid credentials and IAM access to Firestore on the configured Firebase project.
 */
export async function checkAdminSdkFirestoreAccess(): Promise<{
  ready: boolean;
  error?: string;
}> {
  if (!adminSdkCredentialStatus.valid) {
    return {
      ready: false,
      error: adminSdkCredentialStatus.reason || 'Firebase Admin SDK credentials are invalid.',
    };
  }
  try {
    await adminDb.collection('sitePages').doc('published').get();
    return { ready: true };
  } catch (error) {
    return {
      ready: false,
      error: error instanceof Error ? error.message : 'Admin SDK Firestore access unavailable.',
    };
  }
}

/**
 * Enables Firebase ID token revocation checks by default in production.
 * Outside production, checking remains enabled unless FIREBASE_CHECK_REVOKED === 'false'.
 */
export function shouldCheckRevokedTokens(env: NodeJS.ProcessEnv = process.env): boolean {
  const isProd = env.NODE_ENV === 'production' || env.STRICT_ADMIN_SDK === 'true';
  if (isProd) {
    return true;
  }
  return env.FIREBASE_CHECK_REVOKED !== 'false';
}

/**
 * Verifies a Firebase Auth ID token and resolves the caller's CHENAB Media RBAC role.
 * - Sole permitted super_admin: shahtohid722@gmail.com (verified email).
 * - Other admins/editors are resolved exclusively from Firestore admins/{uid}.
 * - Legacy or rogue non-owner docs carrying role === 'super_admin' are rejected with 403.
 * - Credential, ADC, and IAM infrastructure failures return 503 rather than misreporting 401.
 */
export async function verifyFirebaseAdminToken(
  bearerToken: string | undefined,
  options?: {
    authClient?: Pick<Auth, 'verifyIdToken'>;
    dbClient?: Pick<Firestore, 'collection'>;
    credentialStatus?: AdminSdkCredentialStatus;
    env?: NodeJS.ProcessEnv;
  }
): Promise<
  | { ok: true; actor: VerifiedAdminActor; decoded: DecodedIdToken }
  | { ok: false; status: 401 | 403 | 503; code: string; error: string }
> {
  if (!bearerToken) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Administrator sign-in required.',
    };
  }

  const effectiveCredStatus = options?.credentialStatus ?? adminSdkCredentialStatus;
  if (!effectiveCredStatus.valid) {
    return {
      ok: false,
      status: 503,
      code: 'ADMIN_SDK_CREDENTIALS_INVALID',
      error:
        'Backend Firebase Admin SDK credentials are invalid or missing. Check server service account configuration.',
    };
  }

  let decoded: DecodedIdToken;
  try {
    const checkRevoked = shouldCheckRevokedTokens(options?.env ?? process.env);
    const verifier = options?.authClient ?? adminAuth;
    decoded = await verifier.verifyIdToken(bearerToken, checkRevoked);
  } catch (error) {
    if (isAdminSdkInfraError(error)) {
      logServerError('firebase-admin-auth', error);
      return {
        ok: false,
        status: 503,
        code: 'ADMIN_SDK_AUTH_UNAVAILABLE',
        error:
          'Backend Firebase Admin authentication verification is unavailable because server credentials or IAM permissions are missing.',
      };
    }
    return {
      ok: false,
      status: 401,
      code: 'INVALID_AUTH_TOKEN',
      error: 'Invalid or expired Firebase authentication token.',
    };
  }

  const email = (decoded.email ?? '').trim().toLowerCase();
  if (!email || decoded.email_verified !== true) {
    return {
      ok: false,
      status: 403,
      code: 'VERIFIED_EMAIL_REQUIRED',
      error: 'A verified administrator email address is required.',
    };
  }

  const isPrimaryOwnerEmailMatch = email === getBootstrappedAdminEmail();
  const isPrimaryOwnerUid = decoded.uid === SOLE_SUPER_ADMIN_UID;

  if (isPrimaryOwnerEmailMatch && !isPrimaryOwnerUid) {
    return {
      ok: false,
      status: 403,
      code: 'PRIMARY_OWNER_UID_MISMATCH',
      error: 'Authenticated UID does not match the designated primary owner UID for shahtohid722@gmail.com.',
    };
  }

  const isPrimaryOwner = isPrimaryOwnerEmailMatch && isPrimaryOwnerUid;

  const displayName =
    (typeof decoded.name === 'string' && decoded.name.trim()) ||
    email.split('@')[0] ||
    'CHENAB Admin';

  const dbClient = options?.dbClient ?? adminDb;

  try {
    const snap = await dbClient.collection('admins').doc(decoded.uid).get();
    if (snap.exists) {
      const data = snap.data() as {
        email?: string;
        role?: AdminRole;
        active?: boolean;
        displayName?: string;
      };
      const docEmail = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
      const emailMatches = Boolean(docEmail) && docEmail === email;

      if (!isPrimaryOwner && data.role === 'super_admin') {
        return {
          ok: false,
          status: 403,
          code: 'SUPER_ADMIN_OWNERSHIP_REQUIRED',
          error: 'Only the designated primary owner account may hold super_admin privileges.',
        };
      }

      if (isPrimaryOwner) {
        return {
          ok: true,
          decoded,
          actor: {
            uid: decoded.uid,
            email,
            displayName: data.displayName || displayName,
            role: 'super_admin',
            isBootstrapped: true,
          },
        };
      }

      if (emailMatches && data.active === true && (data.role === 'admin' || data.role === 'editor')) {
        return {
          ok: true,
          decoded,
          actor: {
            uid: decoded.uid,
            email,
            displayName: data.displayName || displayName,
            role: data.role,
            isBootstrapped: false,
          },
        };
      }

      return {
        ok: false,
        status: 403,
        code: 'ADMIN_UNAUTHORIZED',
        error: 'Administrator account is inactive or unauthorized.',
      };
    }
  } catch (error) {
    if (!isPrimaryOwner) {
      logServerError('firebase-admin-role-lookup', error);
      return {
        ok: false,
        status: 503,
        code:
          isAdminSdkInfraError(error) || isPermissionDeniedError(error)
            ? 'ADMIN_SDK_IAM_REQUIRED'
            : 'ADMIN_ROLE_LOOKUP_FAILED',
        error:
          'Backend Firestore Admin SDK credentials or IAM permissions are unavailable for role verification.',
      };
    }
  }

  if (isPrimaryOwner) {
    return {
      ok: true,
      decoded,
      actor: {
        uid: decoded.uid,
        email,
        displayName,
        role: 'super_admin',
        isBootstrapped: true,
      },
    };
  }

  return {
    ok: false,
    status: 403,
    code: 'ADMIN_UNAUTHORIZED',
    error: 'This account is not authorized to access the CHENAB Admin Portal.',
  };
}

export function generateAuditLogId(): string {
  return `audit-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
}

function buildAuditLogData(params: {
  action: string;
  resourceType: string;
  resourceId: string;
  actor: VerifiedAdminActor;
  summary: string;
}) {
  return {
    action: params.action.slice(0, 80),
    resourceType: params.resourceType.slice(0, 60),
    resourceId: params.resourceId.slice(0, 128),
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    summary: params.summary.slice(0, 500),
    createdAt: FieldValue.serverTimestamp(),
  };
}

export async function appendAuditLogAdminSdk(params: {
  action: string;
  resourceType: string;
  resourceId: string;
  actor: VerifiedAdminActor;
  summary: string;
}): Promise<void> {
  const id = generateAuditLogId();
  await adminDb.collection('auditLogs').doc(id).set(buildAuditLogData(params));
}

/**
 * Reads ONLY published content from Firestore for public website visitors.
 * Draft/unpublished documents are strictly excluded.
 */
export async function readPublishedCmsFromAdminSdk(options?: {
  credentialStatus?: AdminSdkCredentialStatus;
  dbClient?: Pick<Firestore, 'collection'>;
}): Promise<CmsState | null> {
  const effectiveCredStatus = options?.credentialStatus ?? adminSdkCredentialStatus;
  if (!effectiveCredStatus.valid) {
    return null;
  }

  const dbClient = options?.dbClient ?? adminDb;
  let siteSnap: FirebaseFirestore.DocumentSnapshot;
  let releasesSnap: FirebaseFirestore.QuerySnapshot;
  let artistsSnap: FirebaseFirestore.QuerySnapshot;
  let eventsSnap: FirebaseFirestore.QuerySnapshot;
  try {
    [siteSnap, releasesSnap, artistsSnap, eventsSnap] = await Promise.all([
      dbClient.collection('sitePages').doc('published').get(),
      dbClient.collection('releases').where('publishStatus', '==', 'published').limit(100).get(),
      dbClient.collection('artists').where('publishStatus', '==', 'published').limit(100).get(),
      dbClient.collection('events').where('publishStatus', '==', 'published').limit(100).get(),
    ]);
  } catch (error) {
    if (isPermissionDeniedError(error) || isAdminSdkInfraError(error)) {
      logServerError('published-cms-read', error);
      return null;
    }
    throw error;
  }

  const releases = releasesSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as CmsRelease),
        id: d.id,
        ...(data.createdAt !== undefined ? { createdAt: serializeTimestamp(data.createdAt) } : {}),
        ...(data.updatedAt !== undefined ? { updatedAt: serializeTimestamp(data.updatedAt) } : {}),
      };
    })
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

  const artists = artistsSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as CmsArtist),
        id: d.id,
        ...(data.createdAt !== undefined ? { createdAt: serializeTimestamp(data.createdAt) } : {}),
        ...(data.updatedAt !== undefined ? { updatedAt: serializeTimestamp(data.updatedAt) } : {}),
      };
    })
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

  const events = eventsSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as CmsEvent),
        id: d.id,
        ...(data.createdAt !== undefined ? { createdAt: serializeTimestamp(data.createdAt) } : {}),
        ...(data.updatedAt !== undefined ? { updatedAt: serializeTimestamp(data.updatedAt) } : {}),
      };
    })
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

  if (siteSnap.exists) {
    const site = siteSnap.data() as Record<string, unknown>;
    if (site.publishStatus === 'published') {
      return {
        homepageHero: site.homepageHero as CmsState['homepageHero'],
        aboutVisual: site.aboutVisual as CmsState['aboutVisual'],
        promotionalGraphics: (site.promotionalGraphics as CmsState['promotionalGraphics']) ?? [],
        ticketedEvent: site.ticketedEvent as CmsState['ticketedEvent'],
        ...(site.homepageContent
          ? { homepageContent: site.homepageContent as CmsState['homepageContent'] }
          : {}),
        ...(site.aboutContent
          ? { aboutContent: site.aboutContent as CmsState['aboutContent'] }
          : {}),
        ...(site.siteSettings
          ? { siteSettings: site.siteSettings as CmsState['siteSettings'] }
          : {}),
        releases,
        artists,
        events,
        publishStatus: 'published',
        publishedAt: serializeTimestamp(site.publishedAt),
        updatedBy: typeof site.updatedBy === 'string' ? site.updatedBy : undefined,
        updatedAt: serializeTimestamp(site.updatedAt),
      };
    }
  }

  if (releases.length === 0 && artists.length === 0 && events.length === 0) {
    return null;
  }

  return {
    ...createEmptyPublishedCmsState(),
    releases,
    artists,
    events,
    publishStatus: 'published',
  };
}

export async function readAdminWorkspaceFromAdminSdk(
  actorRole: AdminRole = 'super_admin'
): Promise<{
  draftCms: CmsState | null;
  publishedCms: CmsState | null;
  mediaItems: MediaItem[];
  demoSubmissions: DemoSubmissionEntry[];
  ticketOrders: TicketOrderRecord[];
  paymentTransactions: PaymentTransactionRecord[];
  admins: AdminAccount[];
  auditLogs: AuditLogEntry[];
}> {
  const includeAdminsRoster = actorRole === 'super_admin' || actorRole === 'admin';
  const includeAuditLogs = actorRole === 'super_admin' || actorRole === 'admin';
  const [
    draftSnap,
    publishedSnap,
    releasesSnap,
    artistsSnap,
    eventsSnap,
    mediaSnap,
    demosSnap,
    ticketOrdersSnap,
    paymentsSnap,
    adminsSnap,
    logsSnap,
  ] = await Promise.all([
    adminDb.collection('sitePages').doc('draft').get(),
    adminDb.collection('sitePages').doc('published').get(),
    adminDb.collection('releases').limit(100).get(),
    adminDb.collection('artists').limit(100).get(),
    adminDb.collection('events').limit(100).get(),
    adminDb.collection('mediaLibrary').limit(200).get(),
    adminDb.collection('demoSubmissions').limit(100).get(),
    adminDb.collection('ticketOrders').orderBy('createdAt', 'desc').limit(100).get(),
    adminDb.collection('paymentTransactions').orderBy('createdAt', 'desc').limit(100).get(),
    includeAdminsRoster ? adminDb.collection('admins').limit(100).get() : Promise.resolve(null),
    includeAuditLogs
      ? adminDb.collection('auditLogs').orderBy('createdAt', 'desc').limit(100).get()
      : Promise.resolve(null),
  ]);

  const allReleases = releasesSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as CmsRelease),
        id: d.id,
        ...(data.createdAt !== undefined ? { createdAt: serializeTimestamp(data.createdAt) } : {}),
        ...(data.updatedAt !== undefined ? { updatedAt: serializeTimestamp(data.updatedAt) } : {}),
      };
    })
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

  const allArtists = artistsSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as CmsArtist),
        id: d.id,
        ...(data.createdAt !== undefined ? { createdAt: serializeTimestamp(data.createdAt) } : {}),
        ...(data.updatedAt !== undefined ? { updatedAt: serializeTimestamp(data.updatedAt) } : {}),
      };
    })
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

  const allEvents = eventsSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as CmsEvent),
        id: d.id,
        ...(data.createdAt !== undefined ? { createdAt: serializeTimestamp(data.createdAt) } : {}),
        ...(data.updatedAt !== undefined ? { updatedAt: serializeTimestamp(data.updatedAt) } : {}),
      };
    })
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

  const draftRaw = draftSnap.exists ? (draftSnap.data() as Record<string, unknown>) : null;
  const publishedRaw = publishedSnap.exists
    ? (publishedSnap.data() as Record<string, unknown>)
    : null;
  const emptyCms = createEmptyPublishedCmsState();

  const mapSiteDoc = (
    site: Record<string, unknown> | null,
    onlyPublishedEntities: boolean,
    fallbackSite?: Record<string, unknown> | null
  ): CmsState | null => {
    if (!site) return null;
    const siteTicketed = site.ticketedEvent as CmsState['ticketedEvent'] | undefined;
    const fallbackTicketed = fallbackSite?.ticketedEvent as CmsState['ticketedEvent'] | undefined;
    const resolvedTicketed =
      onlyPublishedEntities || hasTicketedShowContent(siteTicketed) || !hasTicketedShowContent(fallbackTicketed)
        ? (siteTicketed ?? emptyCms.ticketedEvent)
        : fallbackTicketed!;

    return {
      homepageHero: (site.homepageHero as CmsState['homepageHero']) ?? emptyCms.homepageHero,
      aboutVisual: (site.aboutVisual as CmsState['aboutVisual']) ?? emptyCms.aboutVisual,
      promotionalGraphics: (site.promotionalGraphics as CmsState['promotionalGraphics']) ?? [],
      ticketedEvent: resolvedTicketed,
      ...(site.homepageContent
        ? { homepageContent: site.homepageContent as CmsState['homepageContent'] }
        : {}),
      ...(site.aboutContent ? { aboutContent: site.aboutContent as CmsState['aboutContent'] } : {}),
      ...(site.siteSettings ? { siteSettings: site.siteSettings as CmsState['siteSettings'] } : {}),
      releases: onlyPublishedEntities
        ? allReleases.filter((r) => r.publishStatus === 'published')
        : allReleases,
      artists: onlyPublishedEntities
        ? allArtists.filter((a) => a.publishStatus === 'published')
        : allArtists,
      events: onlyPublishedEntities
        ? allEvents.filter((e) => e.publishStatus === 'published')
        : allEvents,
      publishStatus: site.publishStatus === 'published' ? 'published' : 'draft',
      publishedAt: serializeTimestamp(site.publishedAt),
      updatedBy: typeof site.updatedBy === 'string' ? site.updatedBy : undefined,
      updatedAt: serializeTimestamp(site.updatedAt),
    };
  };

  // Never drop catalog collections or live show data when sitePages/draft is absent.
  const effectiveDraftSource: Record<string, unknown> | null =
    draftRaw ??
    publishedRaw ??
    (allReleases.length > 0 || allArtists.length > 0 || allEvents.length > 0
      ? {
          homepageHero: emptyCms.homepageHero,
          aboutVisual: emptyCms.aboutVisual,
          promotionalGraphics: [],
          ticketedEvent: emptyCms.ticketedEvent,
          publishStatus: 'draft',
        }
      : null);

  const mediaItems = mediaSnap.docs
    .map((d) => ({ ...(d.data() as unknown as MediaItem), id: d.id }))
    .sort((a, b) => (b.uploadedAt || '').localeCompare(a.uploadedAt || ''));

  const demoSubmissions = demosSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as DemoSubmissionEntry),
        id: d.id,
        createdAt: serializeTimestamp(data.createdAt),
      };
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const ticketOrders: TicketOrderRecord[] = ticketOrdersSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as TicketOrderRecord),
        id: d.id,
        createdAt: serializeTimestamp(data.createdAt),
        updatedAt: serializeTimestamp(data.updatedAt),
      };
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const paymentTransactions: PaymentTransactionRecord[] = paymentsSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...(data as unknown as PaymentTransactionRecord),
        id: d.id,
        createdAt: serializeTimestamp(data.createdAt),
        updatedAt: serializeTimestamp(data.updatedAt),
      };
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const admins = adminsSnap
    ? adminsSnap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            ...(data as unknown as AdminAccount),
            uid: d.id,
            createdAt: serializeTimestamp(data.createdAt),
            updatedAt: serializeTimestamp(data.updatedAt),
          };
        })
        .sort((a, b) => a.email.localeCompare(b.email))
    : [];

  const auditLogs = logsSnap
    ? logsSnap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            ...(data as unknown as AuditLogEntry),
            id: d.id,
            createdAt: serializeTimestamp(data.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    : [];

  const publishedReleases = allReleases.filter((r) => r.publishStatus === 'published');
  const publishedArtists = allArtists.filter((a) => a.publishStatus === 'published');
  const publishedEvents = allEvents.filter((e) => e.publishStatus === 'published');

  const fallbackDraftCms: CmsState | null =
    allReleases.length > 0 || allArtists.length > 0 || allEvents.length > 0
      ? {
          ...createEmptyPublishedCmsState(),
          publishStatus: 'draft',
          releases: allReleases,
          artists: allArtists,
          events: allEvents,
        }
      : null;

  const fallbackPublishedCms: CmsState | null =
    publishedReleases.length > 0 || publishedArtists.length > 0 || publishedEvents.length > 0
      ? {
          ...createEmptyPublishedCmsState(),
          publishStatus: 'published',
          releases: publishedReleases,
          artists: publishedArtists,
          events: publishedEvents,
        }
      : null;

  return {
    draftCms: mapSiteDoc(effectiveDraftSource, false, publishedRaw) ?? fallbackDraftCms,
    publishedCms: mapSiteDoc(publishedRaw, true) ?? fallbackPublishedCms,
    mediaItems,
    demoSubmissions,
    ticketOrders,
    paymentTransactions,
    admins,
    auditLogs,
  };
}

export async function saveMediaItemsToAdminSdk(
  items: MediaItem[],
  actor: VerifiedAdminActor
): Promise<void> {
  const batch = adminDb.batch();
  for (const item of items) {
    const ref = adminDb.collection('mediaLibrary').doc(item.id);
    batch.set(
      ref,
      stripUndefined({
        ...item,
        uploadedByUid: actor.uid,
      })
    );
  }
  const auditRef = adminDb.collection('auditLogs').doc(generateAuditLogId());
  batch.set(
    auditRef,
    buildAuditLogData({
      action: 'media.upload',
      resourceType: 'mediaLibrary',
      resourceId: items[0]?.id ?? 'batch',
      actor,
      summary: `Uploaded ${items.length} media ${items.length === 1 ? 'asset' : 'assets'} (${items.map((i) => i.displayName).join(', ').slice(0, 200)})`,
    })
  );
  await batch.commit();
}

function buildPropagatedSiteUpdates(
  data: Record<string, unknown>,
  mediaId: string,
  newUrl: string | undefined,
  actorEmail: string
) {
  const hero = data.homepageHero as CmsState['homepageHero'] | undefined;
  const about = data.aboutVisual as CmsState['aboutVisual'] | undefined;
  const promos = (data.promotionalGraphics as CmsState['promotionalGraphics']) ?? [];
  const ticketed = data.ticketedEvent as CmsState['ticketedEvent'] | undefined;

  let changed = false;
  const nextHero =
    hero?.mediaId === mediaId
      ? ((changed = true), { ...hero, mediaId: newUrl ? mediaId : '', imageUrl: newUrl ?? '' })
      : hero;
  const nextAbout =
    about?.mediaId === mediaId
      ? ((changed = true), { ...about, mediaId: newUrl ? mediaId : '', imageUrl: newUrl ?? '' })
      : about;
  const nextPromos = promos.map((p) => {
    if (p.mediaId === mediaId) {
      changed = true;
      return { ...p, mediaId: newUrl ? mediaId : '', imageUrl: newUrl ?? '' };
    }
    return p;
  });
  const nextTicketed =
    ticketed?.posterMediaId === mediaId
      ? ((changed = true),
        {
          ...ticketed,
          posterMediaId: newUrl ? mediaId : '',
          posterImage: newUrl ?? '',
        })
      : ticketed;

  if (!changed) return null;
  return {
    homepageHero: nextHero,
    aboutVisual: nextAbout,
    promotionalGraphics: nextPromos,
    ticketedEvent: nextTicketed,
    updatedBy: actorEmail,
    updatedAt: FieldValue.serverTimestamp(),
  };
}

export async function updateMediaItemInAdminSdk(
  item: MediaItem,
  actor: VerifiedAdminActor,
  summary: string,
  options?: { propagateUrl?: boolean }
): Promise<MediaItem> {
  const propagateUrl = options?.propagateUrl === true;
  if (propagateUrl && actor.role === 'editor') {
    throw new MediaForbiddenError('Editors are not permitted to replace media files or propagate URLs.');
  }

  let savedItem = item;
  await adminDb.runTransaction(async (tx) => {
    const mediaRef = adminDb.collection('mediaLibrary').doc(item.id);
    const existing = await tx.get(mediaRef);
    const existingData = existing.exists ? (existing.data() as Record<string, unknown>) : undefined;
    const existingUid = existingData?.uploadedByUid as string | undefined;

    if (!propagateUrl && !existing.exists) {
      throw new MediaNotFoundError('Media record not found.');
    }

    if (!propagateUrl && actor.role === 'editor' && existingData) {
      const immutableChanged =
        item.imagekitFileId !== String(existingData.imagekitFileId ?? '') ||
        item.originalFilename !== String(existingData.originalFilename ?? '') ||
        item.url !== String(existingData.url ?? '') ||
        item.thumbnailUrl !== String(existingData.thumbnailUrl ?? '') ||
        item.fileType !== String(existingData.fileType ?? '') ||
        item.fileSize !== Number(existingData.fileSize ?? 0) ||
        item.width !== Number(existingData.width ?? 0) ||
        item.height !== Number(existingData.height ?? 0) ||
        item.storageProvider !== String(existingData.storageProvider ?? '') ||
        item.uploadedAt !== String(existingData.uploadedAt ?? '') ||
        item.uploadedBy !== String(existingData.uploadedBy ?? '');

      if (immutableChanged) {
        throw new MediaForbiddenError(
          'Editors may only update media metadata and cannot alter media URLs or file attributes.'
        );
      }

      savedItem = {
        ...(existingData as unknown as MediaItem),
        id: item.id,
        displayName: item.displayName,
        category: item.category,
        folder: item.folder,
        associatedEntityType: item.associatedEntityType,
        associatedEntityId: item.associatedEntityId,
        uploadedByUid: existingUid ?? actor.uid,
      };
    }

    let draftSiteSnap: FirebaseFirestore.DocumentSnapshot | null = null;
    let pubSiteSnap: FirebaseFirestore.DocumentSnapshot | null = null;
    let relSnap: FirebaseFirestore.QuerySnapshot | null = null;
    let artSnap: FirebaseFirestore.QuerySnapshot | null = null;
    let evSnap: FirebaseFirestore.QuerySnapshot | null = null;

    if (propagateUrl) {
      [draftSiteSnap, pubSiteSnap, relSnap, artSnap, evSnap] = await Promise.all([
        tx.get(adminDb.collection('sitePages').doc('draft')),
        tx.get(adminDb.collection('sitePages').doc('published')),
        tx.get(adminDb.collection('releases').where('coverMediaId', '==', item.id)),
        tx.get(adminDb.collection('artists').where('portraitMediaId', '==', item.id)),
        tx.get(adminDb.collection('events').where('posterMediaId', '==', item.id)),
      ]);
    }

    tx.set(
      mediaRef,
      stripUndefined({
        ...savedItem,
        uploadedByUid: existingUid ?? actor.uid,
      }),
      { merge: true }
    );

    if (propagateUrl) {
      if (draftSiteSnap?.exists) {
        const update = buildPropagatedSiteUpdates(
          draftSiteSnap.data() as Record<string, unknown>,
          item.id,
          item.url,
          actor.email
        );
        if (update) tx.update(draftSiteSnap.ref, update);
      }
      if (pubSiteSnap?.exists) {
        const update = buildPropagatedSiteUpdates(
          pubSiteSnap.data() as Record<string, unknown>,
          item.id,
          item.url,
          actor.email
        );
        if (update) tx.update(pubSiteSnap.ref, update);
      }
      relSnap?.forEach((docSnap) => {
        tx.update(docSnap.ref, {
          coverImage: item.url,
          coverMediaId: item.id,
          updatedBy: actor.email,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
      artSnap?.forEach((docSnap) => {
        tx.update(docSnap.ref, {
          portraitImage: item.url,
          portraitMediaId: item.id,
          updatedBy: actor.email,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
      evSnap?.forEach((docSnap) => {
        tx.update(docSnap.ref, {
          posterImage: item.url,
          posterMediaId: item.id,
          updatedBy: actor.email,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
    }

    const auditRef = adminDb.collection('auditLogs').doc(generateAuditLogId());
    tx.create(
      auditRef,
      buildAuditLogData({
        action: propagateUrl ? 'media.replace' : 'media.update',
        resourceType: 'mediaLibrary',
        resourceId: item.id,
        actor,
        summary,
      })
    );
  });

  return savedItem;
}

export async function propagateMediaUrlInFirestoreAdminSdk(
  mediaId: string,
  newUrl: string | undefined,
  actor: VerifiedAdminActor
): Promise<void> {
  await adminDb.runTransaction(async (tx) => {
    const [draftSiteSnap, pubSiteSnap, relSnap, artSnap, evSnap] = await Promise.all([
      tx.get(adminDb.collection('sitePages').doc('draft')),
      tx.get(adminDb.collection('sitePages').doc('published')),
      tx.get(adminDb.collection('releases').where('coverMediaId', '==', mediaId)),
      tx.get(adminDb.collection('artists').where('portraitMediaId', '==', mediaId)),
      tx.get(adminDb.collection('events').where('posterMediaId', '==', mediaId)),
    ]);

    if (draftSiteSnap.exists) {
      const update = buildPropagatedSiteUpdates(
        draftSiteSnap.data() as Record<string, unknown>,
        mediaId,
        newUrl,
        actor.email
      );
      if (update) tx.update(draftSiteSnap.ref, update);
    }
    if (pubSiteSnap.exists) {
      const update = buildPropagatedSiteUpdates(
        pubSiteSnap.data() as Record<string, unknown>,
        mediaId,
        newUrl,
        actor.email
      );
      if (update) tx.update(pubSiteSnap.ref, update);
    }

    relSnap.forEach((docSnap) => {
      tx.update(docSnap.ref, {
        coverImage: newUrl ?? '',
        coverMediaId: newUrl ? mediaId : '',
        updatedBy: actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    artSnap.forEach((docSnap) => {
      tx.update(docSnap.ref, {
        portraitImage: newUrl ?? '',
        portraitMediaId: newUrl ? mediaId : '',
        updatedBy: actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    evSnap.forEach((docSnap) => {
      tx.update(docSnap.ref, {
        posterImage: newUrl ?? '',
        posterMediaId: newUrl ? mediaId : '',
        updatedBy: actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  });
}

export async function deleteMediaRecordFromAdminSdk(
  mediaId: string,
  remoteDeleted: boolean,
  actor: VerifiedAdminActor
): Promise<void> {
  await adminDb.runTransaction(async (tx) => {
    const mediaRef = adminDb.collection('mediaLibrary').doc(mediaId);
    const [mediaSnap, draftSiteSnap, pubSiteSnap, relSnap, artSnap, evSnap] = await Promise.all([
      tx.get(mediaRef),
      tx.get(adminDb.collection('sitePages').doc('draft')),
      tx.get(adminDb.collection('sitePages').doc('published')),
      tx.get(adminDb.collection('releases').where('coverMediaId', '==', mediaId)),
      tx.get(adminDb.collection('artists').where('portraitMediaId', '==', mediaId)),
      tx.get(adminDb.collection('events').where('posterMediaId', '==', mediaId)),
    ]);

    if (!mediaSnap.exists) {
      throw new Error('MEDIA_NOT_FOUND');
    }

    tx.delete(mediaRef);

    if (draftSiteSnap.exists) {
      const update = buildPropagatedSiteUpdates(
        draftSiteSnap.data() as Record<string, unknown>,
        mediaId,
        undefined,
        actor.email
      );
      if (update) tx.update(draftSiteSnap.ref, update);
    }
    if (pubSiteSnap.exists) {
      const update = buildPropagatedSiteUpdates(
        pubSiteSnap.data() as Record<string, unknown>,
        mediaId,
        undefined,
        actor.email
      );
      if (update) tx.update(pubSiteSnap.ref, update);
    }

    relSnap.forEach((docSnap) => {
      tx.update(docSnap.ref, {
        coverImage: '',
        coverMediaId: '',
        updatedBy: actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    artSnap.forEach((docSnap) => {
      tx.update(docSnap.ref, {
        portraitImage: '',
        portraitMediaId: '',
        updatedBy: actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    evSnap.forEach((docSnap) => {
      tx.update(docSnap.ref, {
        posterImage: '',
        posterMediaId: '',
        updatedBy: actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    const auditRef = adminDb.collection('auditLogs').doc(generateAuditLogId());
    tx.create(
      auditRef,
      buildAuditLogData({
        action: 'media.delete',
        resourceType: 'mediaLibrary',
        resourceId: mediaId,
        actor,
        summary: `Deleted media metadata ${mediaId} (remote ImageKit file ${remoteDeleted ? 'deleted by explicit confirmation' : 'preserved'})`,
      })
    );
  });
}

export function resolveEntityPublishStatus(params: {
  mode: 'draft' | 'publish';
  requestedStatus?: PublishStatus;
  existingStatus?: unknown;
  actorRole: AdminRole;
}): PublishStatus {
  if (params.mode === 'draft' || params.actorRole === 'editor') {
    // Draft saves and editor saves NEVER promote unpublished or new records to 'published'.
    if (params.existingStatus === 'published') {
      if (params.actorRole === 'editor') {
        return 'published';
      }
      if (params.requestedStatus === 'draft' || params.requestedStatus === 'archived') {
        return params.requestedStatus;
      }
      return 'published';
    }
    if (params.existingStatus === 'archived') {
      if (params.actorRole === 'editor') {
        return 'archived';
      }
      return params.requestedStatus === 'draft' ? 'draft' : 'archived';
    }
    if (params.actorRole !== 'editor' && params.requestedStatus === 'archived') {
      return 'archived';
    }
    return 'draft';
  }
  if (
    params.requestedStatus === 'draft' ||
    params.requestedStatus === 'archived' ||
    params.requestedStatus === 'published'
  ) {
    return params.requestedStatus;
  }
  return 'published';
}

export async function saveCmsViaAdminSdk(params: {
  cms: CmsState;
  mode: 'draft' | 'publish';
  actor: VerifiedAdminActor;
  dbClient?: Pick<Firestore, 'batch' | 'collection'>;
}): Promise<void> {
  const { cms, mode, actor } = params;
  if (mode === 'publish' && actor.role === 'editor') {
    throw new Error('Editors are not permitted to publish live CMS content.');
  }

  const dbClient = params.dbClient ?? adminDb;
  const batch = dbClient.batch();

  const sitePayload = stripUndefined({
    publishStatus: mode === 'publish' ? 'published' : 'draft',
    homepageHero: cms.homepageHero,
    aboutVisual: cms.aboutVisual,
    promotionalGraphics: cms.promotionalGraphics,
    ticketedEvent: cms.ticketedEvent,
    homepageContent: cms.homepageContent,
    aboutContent: cms.aboutContent,
    siteSettings: cms.siteSettings,
    updatedBy: actor.email,
    updatedAt: FieldValue.serverTimestamp(),
    publishedAt: mode === 'publish' ? FieldValue.serverTimestamp() : undefined,
  });

  // Always keep draft in sync; publish additionally writes sitePages/published
  batch.set(
    dbClient.collection('sitePages').doc('draft'),
    { ...sitePayload, publishStatus: 'draft' },
    { merge: true }
  );
  if (mode === 'publish') {
    batch.set(dbClient.collection('sitePages').doc('published'), sitePayload, { merge: true });
  }

  // Persist artists, releases, events preserving existing createdAt & draft isolation
  const [existingReleases, existingArtists, existingEvents] = await Promise.all([
    dbClient.collection('releases').get(),
    dbClient.collection('artists').get(),
    dbClient.collection('events').get(),
  ]);

  const existingReleaseMap = new Map(existingReleases.docs.map((d) => [d.id, d.data()]));
  cms.releases.forEach((release, idx) => {
    const prev = existingReleaseMap.get(release.id);
    const ref = dbClient.collection('releases').doc(release.id);
    batch.set(
      ref,
      stripUndefined({
        ...(prev ?? {}),
        ...release,
        publishStatus: resolveEntityPublishStatus({
          mode,
          requestedStatus: release.publishStatus,
          existingStatus: prev?.publishStatus,
          actorRole: actor.role,
        }),
        sortOrder: idx,
        updatedBy: actor.email,
        createdAt: prev?.createdAt ?? FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    );
  });

  const existingArtistMap = new Map(existingArtists.docs.map((d) => [d.id, d.data()]));
  cms.artists.forEach((artist, idx) => {
    const prev = existingArtistMap.get(artist.id);
    const ref = dbClient.collection('artists').doc(artist.id);
    batch.set(
      ref,
      stripUndefined({
        ...(prev ?? {}),
        ...artist,
        publishStatus: resolveEntityPublishStatus({
          mode,
          requestedStatus: artist.publishStatus,
          existingStatus: prev?.publishStatus,
          actorRole: actor.role,
        }),
        sortOrder: idx,
        updatedBy: actor.email,
        createdAt: prev?.createdAt ?? FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    );
  });

  const existingEventMap = new Map(existingEvents.docs.map((d) => [d.id, d.data()]));
  cms.events.forEach((ev, idx) => {
    const prev = existingEventMap.get(ev.id);
    const ref = dbClient.collection('events').doc(ev.id);
    batch.set(
      ref,
      stripUndefined({
        ...(prev ?? {}),
        ...ev,
        publishStatus: resolveEntityPublishStatus({
          mode,
          requestedStatus: ev.publishStatus,
          existingStatus: prev?.publishStatus,
          actorRole: actor.role,
        }),
        sortOrder: idx,
        updatedBy: actor.email,
        createdAt: prev?.createdAt ?? FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    );
  });

  const auditRef = dbClient.collection('auditLogs').doc(generateAuditLogId());
  batch.set(
    auditRef,
    buildAuditLogData({
      action: mode === 'publish' ? 'cms.publish' : 'cms.save_draft',
      resourceType: 'sitePages',
      resourceId: mode === 'publish' ? 'published' : 'draft',
      actor,
      summary:
        mode === 'publish'
          ? `Published live website snapshot (${cms.releases.length} releases, ${cms.artists.length} artists, ${cms.events.length} events)`
          : `Saved CMS draft (${cms.releases.length} releases, ${cms.artists.length} artists, ${cms.events.length} events)`,
    })
  );

  await batch.commit();
}

export async function saveCmsEntityAdminSdk<
  T extends 'releases' | 'artists' | 'events',
>(params: {
  entityType: T;
  entity: T extends 'releases' ? CmsRelease : T extends 'artists' ? CmsArtist : CmsEvent;
  sortOrder?: number;
  mode: 'draft' | 'publish';
  actor: VerifiedAdminActor;
  dbClient?: Pick<Firestore, 'collection' | 'runTransaction'>;
}): Promise<{
  publishStatus: PublishStatus;
  entity: T extends 'releases' ? CmsRelease : T extends 'artists' ? CmsArtist : CmsEvent;
}> {
  if (params.mode === 'publish' && params.actor.role === 'editor') {
    throw new MediaForbiddenError('Editors are not permitted to publish live CMS content.');
  }

  const dbClient = params.dbClient ?? adminDb;
  let nextPublishStatus: PublishStatus = 'draft';
  let savedEntity: Record<string, unknown> = {};

  await dbClient.runTransaction(async (tx) => {
    const ref = dbClient.collection(params.entityType).doc(params.entity.id);
    const snap = await tx.get(ref);
    const prev = snap.exists ? (snap.data() as Record<string, unknown>) : undefined;

    nextPublishStatus = resolveEntityPublishStatus({
      mode: params.mode,
      requestedStatus: params.entity.publishStatus,
      existingStatus: prev?.publishStatus,
      actorRole: params.actor.role,
    });

    const resolvedSortOrder =
      typeof params.sortOrder === 'number' && Number.isFinite(params.sortOrder)
        ? params.sortOrder
        : typeof params.entity.sortOrder === 'number' && Number.isFinite(params.entity.sortOrder)
          ? params.entity.sortOrder
          : typeof prev?.sortOrder === 'number' && Number.isFinite(prev.sortOrder)
            ? prev.sortOrder
            : 0;

    const mergedBase = stripUndefined({
      ...(prev ?? {}),
      ...params.entity,
      id: params.entity.id,
      publishStatus: nextPublishStatus,
      sortOrder: resolvedSortOrder,
      updatedBy: params.actor.email,
    });

    tx.set(ref, {
      ...mergedBase,
      createdAt: prev?.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const nowIso = new Date().toISOString();
    savedEntity = stripUndefined({
      ...mergedBase,
      createdAt: prev?.createdAt !== undefined ? serializeTimestamp(prev.createdAt) : nowIso,
      updatedAt: nowIso,
    });

    const singular = params.entityType.slice(0, -1) as 'release' | 'artist' | 'event';
    const actionVerb =
      nextPublishStatus === 'published'
        ? 'publish'
        : nextPublishStatus === 'archived'
          ? 'archive'
          : 'save_draft';
    const entityRecord = params.entity as { title?: string; name?: string };
    const label = entityRecord.title || entityRecord.name || params.entity.id;

    tx.create(
      dbClient.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: `${singular}.${actionVerb}`,
        resourceType: params.entityType,
        resourceId: params.entity.id,
        actor: params.actor,
        summary:
          nextPublishStatus === 'published'
            ? `Published ${singular} "${label}" (${params.entity.id})`
            : `Saved ${singular} "${label}" (${params.entity.id}) with status ${nextPublishStatus}`,
      })
    );
  });

  return {
    publishStatus: nextPublishStatus,
    entity: savedEntity as unknown as T extends 'releases'
      ? CmsRelease
      : T extends 'artists'
        ? CmsArtist
        : CmsEvent,
  };
}

export async function saveTicketedShowAdminSdk(params: {
  ticketedEvent: CmsTicketedEvent;
  mode: 'draft' | 'publish';
  actor: VerifiedAdminActor;
  dbClient?: Pick<Firestore, 'collection' | 'runTransaction'>;
}): Promise<{ publishStatus: 'draft' | 'published'; ticketedEvent: CmsTicketedEvent }> {
  if (params.mode === 'publish' && params.actor.role === 'editor') {
    throw new MediaForbiddenError('Editors are not permitted to publish live show details.');
  }

  const dbClient = params.dbClient ?? adminDb;
  let mergedShow: CmsTicketedEvent = params.ticketedEvent;

  await dbClient.runTransaction(async (tx) => {
    const draftRef = dbClient.collection('sitePages').doc('draft');
    const publishedRef = dbClient.collection('sitePages').doc('published');
    const [draftSnap, publishedSnap] = await Promise.all([tx.get(draftRef), tx.get(publishedRef)]);

    const draftPrev = draftSnap.exists ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists
      ? (publishedSnap.data() as Record<string, unknown>)
      : {};
    const prevShow =
      params.mode === 'publish' &&
      publishedPrev.ticketedEvent &&
      typeof publishedPrev.ticketedEvent === 'object'
        ? (publishedPrev.ticketedEvent as Record<string, unknown>)
        : draftPrev.ticketedEvent && typeof draftPrev.ticketedEvent === 'object'
          ? (draftPrev.ticketedEvent as Record<string, unknown>)
          : {};

    mergedShow = stripUndefined({
      ...prevShow,
      ...params.ticketedEvent,
    }) as unknown as CmsTicketedEvent;

    tx.set(
      draftRef,
      {
        ...draftPrev,
        publishStatus: draftPrev.publishStatus === 'published' ? 'published' : 'draft',
        ticketedEvent: mergedShow,
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (params.mode === 'publish') {
      tx.set(
        publishedRef,
        {
          ...publishedPrev,
          publishStatus: 'published',
          ticketedEvent: mergedShow,
          updatedBy: params.actor.email,
          updatedAt: FieldValue.serverTimestamp(),
          publishedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    const label = mergedShow.title || mergedShow.id || 'Ticketed Show';
    tx.create(
      dbClient.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: params.mode === 'publish' ? 'show.publish' : 'show.save_draft',
        resourceType: 'sitePages',
        resourceId: params.mode === 'publish' ? 'published' : 'draft',
        actor: params.actor,
        summary:
          params.mode === 'publish'
            ? `Published show "${label}"`
            : `Saved show draft "${label}"`,
      })
    );
  });

  return {
    publishStatus: params.mode === 'publish' ? 'published' : 'draft',
    ticketedEvent: mergedShow,
  };
}

export class ShowHasDependentRecordsError extends Error {
  public readonly status = 409;
  public readonly code = 'SHOW_HAS_DEPENDENT_RECORDS';
  public readonly dependencies: ShowDependentRecordsSummary;

  constructor(dependencies: ShowDependentRecordsSummary) {
    super(formatDependentRecordsMessage(dependencies));
    this.name = 'ShowHasDependentRecordsError';
    this.dependencies = dependencies;
  }
}

type QueryableDbClient = Pick<Firestore, 'collection' | 'runTransaction'>;

function chunkStrings(items: string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function inspectShowDependentRecordsAdminSdk(params: {
  showId: string;
  dbClient?: QueryableDbClient;
}): Promise<ShowDependentRecordsSummary> {
  const cleanShowId = params.showId.trim();
  const checkedAt = new Date().toISOString();
  if (!cleanShowId) {
    return {
      hasDependencies: false,
      ticketOrders: 0,
      paymentTransactions: 0,
      issuedTickets: 0,
      refunds: 0,
      checkIns: 0,
      checkedAt,
    };
  }

  const dbClient = params.dbClient ?? adminDb;
  const [ordersSnap, issuedSnap] = await Promise.all([
    dbClient.collection('ticketOrders').where('eventId', '==', cleanShowId).limit(100).get(),
    dbClient.collection('issuedTickets').where('eventId', '==', cleanShowId).limit(100).get(),
  ]);

  const orderIds = ordersSnap.docs.map((d) => d.id);
  const paymentTxIds = new Set<string>();
  const refundKeys = new Set<string>();
  const checkedInTicketOrderIds = new Set<string>();
  let checkIns = 0;

  for (const orderDoc of ordersSnap.docs) {
    const data = (orderDoc.data() ?? {}) as Record<string, unknown>;
    if (data.status === 'refunded') {
      refundKeys.add(`order:${orderDoc.id}`);
    }
    if (typeof data.paymentTransactionId === 'string' && data.paymentTransactionId.trim()) {
      paymentTxIds.add(data.paymentTransactionId.trim());
    }
  }

  for (const ticketDoc of issuedSnap.docs) {
    const data = (ticketDoc.data() ?? {}) as Record<string, unknown>;
    if (data.status === 'refunded' || Boolean(data.refundedAt)) {
      refundKeys.add(`ticket:${ticketDoc.id}`);
    }
    if (data.status === 'checked_in' || Boolean(data.checkedInAt)) {
      checkIns += 1;
      if (typeof data.orderId === 'string' && data.orderId.trim()) {
        checkedInTicketOrderIds.add(data.orderId.trim());
      }
    }
  }

  for (const orderDoc of ordersSnap.docs) {
    const data = (orderDoc.data() ?? {}) as Record<string, unknown>;
    if (data.status === 'checked_in' && !checkedInTicketOrderIds.has(orderDoc.id)) {
      checkIns += 1;
    }
  }

  // Also check linked paymentTransactions by orderId in batches of 30 (Firestore 'in' limit)
  for (const batch of chunkStrings(orderIds, 30)) {
    const txSnap = await dbClient
      .collection('paymentTransactions')
      .where('orderId', 'in', batch)
      .limit(100)
      .get();
    for (const txDoc of txSnap.docs) {
      paymentTxIds.add(txDoc.id);
      const data = (txDoc.data() ?? {}) as Record<string, unknown>;
      if (
        data.status === 'refunded' ||
        (typeof data.refundStatus === 'string' && data.refundStatus.trim().length > 0) ||
        (typeof data.refundReferenceId === 'string' && data.refundReferenceId.trim().length > 0)
      ) {
        refundKeys.add(`tx:${txDoc.id}`);
      }
    }
  }

  const ticketOrders = ordersSnap.docs.length;
  const issuedTickets = issuedSnap.docs.length;
  const paymentTransactions = paymentTxIds.size;
  const refunds = refundKeys.size;

  return {
    hasDependencies: ticketOrders > 0 || paymentTransactions > 0 || issuedTickets > 0 || refunds > 0 || checkIns > 0,
    ticketOrders,
    paymentTransactions,
    issuedTickets,
    refunds,
    checkIns,
    checkedAt,
  };
}

export async function archiveTicketedShowAdminSdk(params: {
  actor: VerifiedAdminActor;
  dbClient?: QueryableDbClient;
}): Promise<{ ticketedEvent: CmsTicketedEvent; previousTitle: string }> {
  if (params.actor.role === 'editor') {
    throw new MediaForbiddenError('Editors are not permitted to archive live show details.');
  }

  const dbClient = params.dbClient ?? adminDb;
  let archivedShow: CmsTicketedEvent = createEmptyTicketedEvent();
  let previousTitle = '';

  await dbClient.runTransaction(async (tx) => {
    const draftRef = dbClient.collection('sitePages').doc('draft');
    const publishedRef = dbClient.collection('sitePages').doc('published');
    const [draftSnap, publishedSnap] = await Promise.all([tx.get(draftRef), tx.get(publishedRef)]);

    const draftPrev = draftSnap.exists ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists
      ? (publishedSnap.data() as Record<string, unknown>)
      : {};

    const pubShow =
      publishedPrev.ticketedEvent && typeof publishedPrev.ticketedEvent === 'object'
        ? (publishedPrev.ticketedEvent as CmsTicketedEvent)
        : undefined;
    const draftShow =
      draftPrev.ticketedEvent && typeof draftPrev.ticketedEvent === 'object'
        ? (draftPrev.ticketedEvent as CmsTicketedEvent)
        : undefined;
    const baseShow = hasTicketedShowContent(pubShow) ? pubShow! : draftShow;
    if (!hasTicketedShowContent(baseShow)) {
      throw new Error('SHOW_NOT_FOUND');
    }

    previousTitle = baseShow!.title?.trim() || baseShow!.id?.trim() || 'Live Show';
    archivedShow = stripUndefined({
      ...baseShow!,
      showStatus: 'Archive',
    }) as unknown as CmsTicketedEvent;

    tx.set(
      draftRef,
      {
        ...draftPrev,
        publishStatus: 'draft',
        ticketedEvent: archivedShow,
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (publishedSnap.exists) {
      tx.set(
        publishedRef,
        {
          ...publishedPrev,
          publishStatus: 'published',
          ticketedEvent: archivedShow,
          updatedBy: params.actor.email,
          updatedAt: FieldValue.serverTimestamp(),
          publishedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    tx.create(
      dbClient.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: 'show.archive',
        resourceType: 'sitePages',
        resourceId: 'published',
        actor: params.actor,
        summary: `Archived live show "${previousTitle}" (historical records preserved)`,
      })
    );
  });

  return {
    ticketedEvent: archivedShow,
    previousTitle,
  };
}

export async function deleteTicketedShowAdminSdk(params: {
  actor: VerifiedAdminActor;
  dbClient?: QueryableDbClient;
}): Promise<{ ticketedEvent: CmsTicketedEvent; previousTitle: string }> {
  if (params.actor.role === 'editor') {
    throw new MediaForbiddenError('Editors are not permitted to delete live show details.');
  }

  const dbClient = params.dbClient ?? adminDb;
  const emptyShow = createEmptyTicketedEvent();

  // Check current show IDs & dependent ticket/payment/refund/check-in records BEFORE deleting
  const draftPreSnap = await dbClient.collection('sitePages').doc('draft').get();
  const publishedPreSnap = await dbClient.collection('sitePages').doc('published').get();
  const preDraftShow =
    draftPreSnap.exists && draftPreSnap.data()?.ticketedEvent && typeof draftPreSnap.data()?.ticketedEvent === 'object'
      ? (draftPreSnap.data()!.ticketedEvent as { id?: unknown; title?: unknown })
      : undefined;
  const prePubShow =
    publishedPreSnap.exists && publishedPreSnap.data()?.ticketedEvent && typeof publishedPreSnap.data()?.ticketedEvent === 'object'
      ? (publishedPreSnap.data()!.ticketedEvent as { id?: unknown; title?: unknown })
      : undefined;
  const candidateShowId =
    (typeof prePubShow?.id === 'string' && prePubShow.id.trim()) ||
    (typeof preDraftShow?.id === 'string' && preDraftShow.id.trim()) ||
    '';

  if (candidateShowId) {
    const dependencies = await inspectShowDependentRecordsAdminSdk({
      showId: candidateShowId,
      dbClient,
    });
    if (dependencies.hasDependencies) {
      throw new ShowHasDependentRecordsError(dependencies);
    }
  }

  let previousTitle = '';

  await dbClient.runTransaction(async (tx) => {
    const draftRef = dbClient.collection('sitePages').doc('draft');
    const publishedRef = dbClient.collection('sitePages').doc('published');
    const [draftSnap, publishedSnap] = await Promise.all([tx.get(draftRef), tx.get(publishedRef)]);

    const draftPrev = draftSnap.exists ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists
      ? (publishedSnap.data() as Record<string, unknown>)
      : {};

    const pubShow =
      publishedPrev.ticketedEvent && typeof publishedPrev.ticketedEvent === 'object'
        ? (publishedPrev.ticketedEvent as { title?: unknown; id?: unknown })
        : undefined;
    const draftShow =
      draftPrev.ticketedEvent && typeof draftPrev.ticketedEvent === 'object'
        ? (draftPrev.ticketedEvent as { title?: unknown; id?: unknown })
        : undefined;
    previousTitle =
      (typeof pubShow?.title === 'string' && pubShow.title.trim()) ||
      (typeof draftShow?.title === 'string' && draftShow.title.trim()) ||
      (typeof pubShow?.id === 'string' && pubShow.id.trim()) ||
      (typeof draftShow?.id === 'string' && draftShow.id.trim()) ||
      'Live Show';

    tx.set(
      draftRef,
      {
        ...draftPrev,
        publishStatus: 'draft',
        ticketedEvent: emptyShow,
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (publishedSnap.exists) {
      tx.set(
        publishedRef,
        {
          ...publishedPrev,
          publishStatus: 'published',
          ticketedEvent: emptyShow,
          updatedBy: params.actor.email,
          updatedAt: FieldValue.serverTimestamp(),
          publishedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    tx.create(
      dbClient.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: 'show.delete',
        resourceType: 'sitePages',
        resourceId: 'published',
        actor: params.actor,
        summary: `Deleted live show "${previousTitle}"`,
      })
    );
  });

  return {
    ticketedEvent: emptyShow,
    previousTitle,
  };
}

export async function saveSiteContentAdminSdk(params: {
  patch: SiteContentPatch;
  mode: 'draft' | 'publish';
  actor: VerifiedAdminActor;
  dbClient?: Pick<Firestore, 'collection' | 'runTransaction'>;
}): Promise<{ publishStatus: 'draft' | 'published'; patch: SiteContentPatch }> {
  if (params.mode === 'publish' && params.actor.role === 'editor') {
    throw new MediaForbiddenError('Editors are not permitted to publish live website content.');
  }

  const dbClient = params.dbClient ?? adminDb;
  const cleanedPatch = stripUndefined({ ...params.patch }) as Record<string, unknown>;
  const updatedKeys = Object.keys(cleanedPatch);

  await dbClient.runTransaction(async (tx) => {
    const draftRef = dbClient.collection('sitePages').doc('draft');
    const publishedRef = dbClient.collection('sitePages').doc('published');
    const [draftSnap, publishedSnap] = await Promise.all([tx.get(draftRef), tx.get(publishedRef)]);

    const draftPrev = draftSnap.exists ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists
      ? (publishedSnap.data() as Record<string, unknown>)
      : {};

    tx.set(
      draftRef,
      {
        ...draftPrev,
        ...cleanedPatch,
        publishStatus: draftPrev.publishStatus === 'published' ? 'published' : 'draft',
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (params.mode === 'publish') {
      tx.set(
        publishedRef,
        {
          ...publishedPrev,
          ...cleanedPatch,
          publishStatus: 'published',
          updatedBy: params.actor.email,
          updatedAt: FieldValue.serverTimestamp(),
          publishedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    const fieldsLabel = updatedKeys.length > 0 ? updatedKeys.join(', ') : 'none';
    tx.create(
      dbClient.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: params.mode === 'publish' ? 'site_content.publish' : 'site_content.save_draft',
        resourceType: 'sitePages',
        resourceId: params.mode === 'publish' ? 'published' : 'draft',
        actor: params.actor,
        summary:
          params.mode === 'publish'
            ? `Updated live website content (${fieldsLabel})`
            : `Saved website content draft (${fieldsLabel})`,
      })
    );
  });

  return {
    publishStatus: params.mode === 'publish' ? 'published' : 'draft',
    patch: cleanedPatch as SiteContentPatch,
  };
}

export async function deleteCmsEntityAdminSdk(params: {
  entityType: 'releases' | 'artists' | 'events';
  id: string;
  actor: VerifiedAdminActor;
  dbClient?: QueryableDbClient;
}): Promise<void> {
  const dbClient = params.dbClient ?? adminDb;

  if (params.entityType === 'events') {
    const dependencies = await inspectShowDependentRecordsAdminSdk({
      showId: params.id,
      dbClient,
    });
    if (dependencies.hasDependencies) {
      throw new ShowHasDependentRecordsError(dependencies);
    }
    const pubSnap = await dbClient.collection('sitePages').doc('published').get();
    const pubShow = pubSnap.exists
      ? (pubSnap.data()?.ticketedEvent as { id?: unknown; associatedEventId?: unknown } | undefined)
      : undefined;
    if (
      pubShow &&
      pubShow.associatedEventId === params.id &&
      typeof pubShow.id === 'string' &&
      pubShow.id.trim() &&
      pubShow.id.trim() !== params.id
    ) {
      const linkedDeps = await inspectShowDependentRecordsAdminSdk({
        showId: pubShow.id.trim(),
        dbClient,
      });
      if (linkedDeps.hasDependencies) {
        throw new ShowHasDependentRecordsError(linkedDeps);
      }
    }
  }

  await dbClient.runTransaction(async (tx) => {
    const ref = dbClient.collection(params.entityType).doc(params.id);
    const snap = await tx.get(ref);
    if (!snap.exists) {
      throw new Error('ENTITY_NOT_FOUND');
    }
    const labelMap: Record<'releases' | 'artists' | 'events', string> = {
      releases: 'release.delete',
      artists: 'artist.delete',
      events: 'event.delete',
    };
    const data = snap.data() as { title?: string; name?: string };
    const title = data.title || data.name || params.id;
    tx.delete(ref);
    tx.create(
      dbClient.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: labelMap[params.entityType],
        resourceType: params.entityType,
        resourceId: params.id,
        actor: params.actor,
        summary: `Deleted ${params.entityType.slice(0, -1)} "${title}" (${params.id})`,
      })
    );
  });
}

export async function updateDemoSubmissionAdminSdk(params: {
  id: string;
  reviewStatus: DemoReviewStatus;
  reviewerNotes?: string;
  actor: VerifiedAdminActor;
}): Promise<void> {
  const batch = adminDb.batch();
  const demoRef = adminDb.collection('demoSubmissions').doc(params.id);
  batch.update(demoRef, {
    reviewStatus: params.reviewStatus,
    ...(params.reviewerNotes !== undefined
      ? { reviewerNotes: params.reviewerNotes.slice(0, 1000) }
      : {}),
  });
  const auditRef = adminDb.collection('auditLogs').doc(generateAuditLogId());
  batch.set(
    auditRef,
    buildAuditLogData({
      action: 'demo.review',
      resourceType: 'demoSubmissions',
      resourceId: params.id,
      actor: params.actor,
      summary: `Updated demo submission ${params.id} status to ${params.reviewStatus}`,
    })
  );
  await batch.commit();
}

export async function updateTicketOrderAdminSdk(params: {
  id: string;
  status: TicketOrderStatus;
  internalNotes?: string;
  actor: VerifiedAdminActor;
}): Promise<void> {
  await adminDb.runTransaction(async (tx) => {
    const ref = adminDb.collection('ticketOrders').doc(params.id);
    const snap = await tx.get(ref);
    if (!snap.exists) {
      throw new Error('ORDER_NOT_FOUND');
    }
    tx.update(
      ref,
      stripUndefined({
        status: params.status,
        internalNotes:
          params.internalNotes !== undefined ? params.internalNotes.slice(0, 1000) : undefined,
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      })
    );
    tx.create(
      adminDb.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: 'ticket.update',
        resourceType: 'ticketOrders',
        resourceId: params.id,
        actor: params.actor,
        summary: `Updated ticket order ${params.id} status to ${params.status}`,
      })
    );
  });
}

export async function updatePaymentTransactionAdminSdk(params: {
  id: string;
  status?: Extract<PaymentTransactionStatus, 'refund_requested' | 'refunded'>;
  reconciliationStatus: PaymentReconciliationStatus;
  refundReferenceId?: string;
  refundReason?: string;
  refundNotes?: string;
  cashfreeProcessingFeeInr?: number;
  netSettlementInr?: number;
  actor: VerifiedAdminActor;
}): Promise<void> {
  await adminDb.runTransaction(async (tx) => {
    const ref = adminDb.collection('paymentTransactions').doc(params.id);
    const snap = await tx.get(ref);
    if (!snap.exists) {
      throw new Error('PAYMENT_NOT_FOUND');
    }
    tx.update(
      ref,
      stripUndefined({
        status: params.status,
        reconciliationStatus: params.reconciliationStatus,
        refundReferenceId:
          params.refundReferenceId !== undefined ? params.refundReferenceId.slice(0, 128) : undefined,
        refundReason:
          params.refundReason !== undefined ? params.refundReason.slice(0, 300) : undefined,
        refundNotes:
          params.refundNotes !== undefined ? params.refundNotes.slice(0, 1000) : undefined,
        cashfreeProcessingFeeInr: params.cashfreeProcessingFeeInr,
        netSettlementInr: params.netSettlementInr,
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      })
    );
    tx.create(
      adminDb.collection('auditLogs').doc(generateAuditLogId()),
      buildAuditLogData({
        action: 'payment.update',
        resourceType: 'paymentTransactions',
        resourceId: params.id,
        actor: params.actor,
        summary: `Updated payment ${params.id} reconciliation=${params.reconciliationStatus}${params.status ? `, status=${params.status}` : ''}`,
      })
    );
  });
}

export async function bootstrapSuperAdminAdminSdk(
  actor: VerifiedAdminActor,
  options?: { dbClient?: Pick<Firestore, 'collection' | 'runTransaction'> }
): Promise<{ status: 'created' | 'already_exists'; uid: string; email: string }> {
  const ownerEmail = getBootstrappedAdminEmail();
  const ownerUid = SOLE_SUPER_ADMIN_UID;

  if (!actor.isBootstrapped || actor.email !== ownerEmail || actor.uid !== ownerUid) {
    throw new AdminValidationError(
      'Only the designated primary owner account (uid: fiXJZKa3MoZ4hnB6dEXTUWcOyM43, email: shahtohid722@gmail.com) can run super_admin bootstrap.',
      403,
      'SUPER_ADMIN_OWNERSHIP_REQUIRED'
    );
  }

  const dbClient = options?.dbClient ?? adminDb;
  const outcome = await dbClient.runTransaction(async (tx) => {
    const adminsSnap = await tx.get(dbClient.collection('admins').limit(100));
    const conflictByEmail = adminsSnap.docs.find(
      (d) => String(d.data()?.email ?? '').trim().toLowerCase() === ownerEmail && d.id !== ownerUid
    );
    if (conflictByEmail) {
      throw new AdminValidationError(
        'Primary owner email is already bound to a conflicting administrator UID in Firestore.',
        409,
        'ADMIN_CONFLICT'
      );
    }

    const ref = dbClient.collection('admins').doc(ownerUid);
    const snap = await tx.get(ref);
    if (snap.exists) {
      const existingData = snap.data() as Record<string, unknown>;
      if (existingData.role === 'super_admin' && existingData.active === true) {
        return 'already_exists' as const;
      }
      throw new AdminValidationError(
        'An administrator document already exists for the primary owner UID with non-standard configuration or role. Manual inspection required.',
        409,
        'ADMIN_CONFLICT'
      );
    }

    tx.create(ref, {
      uid: ownerUid,
      email: ownerEmail,
      displayName: actor.displayName,
      role: 'super_admin',
      active: true,
      addedBy: 'system-bootstrap',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const auditRef = dbClient.collection('auditLogs').doc(generateAuditLogId());
    tx.create(
      auditRef,
      buildAuditLogData({
        action: 'admin.bootstrap',
        resourceType: 'admins',
        resourceId: ownerUid,
        actor,
        summary: `Bootstrapped primary super_admin document for ${ownerEmail} (${ownerUid})`,
      })
    );

    return 'created' as const;
  });

  return { status: outcome, uid: ownerUid, email: ownerEmail };
}

export async function upsertAdminAccountAdminSdk(params: {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  active: boolean;
  actor: VerifiedAdminActor;
}): Promise<void> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const ownerEmail = getBootstrappedAdminEmail();

  await adminDb.runTransaction(async (tx) => {
    const adminsSnap = await tx.get(adminDb.collection('admins').limit(100));
    const existingAdmins = adminsSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        uid: d.id,
        email: String(data.email ?? ''),
        role: (data.role as AdminRole) ?? 'editor',
        active: data.active === true,
      };
    });

    const guard = validateAdminAccountMutation({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      targetUid: params.uid,
      targetEmail: normalizedEmail,
      nextRole: params.role,
      nextActive: params.active,
      action: 'upsert',
      existingAdmins,
      bootstrappedEmail: ownerEmail,
    });
    if (!guard.allowed) {
      throw new AdminValidationError(guard.reason ?? 'Administrator role change rejected.');
    }

    const ref = adminDb.collection('admins').doc(params.uid);
    const existing = await tx.get(ref);
    const existingData = existing.exists
      ? (existing.data() as Record<string, unknown>)
      : undefined;

    tx.set(ref, {
      uid: params.uid,
      email: existingData
        ? String(existingData.email ?? normalizedEmail).toLowerCase()
        : normalizedEmail,
      displayName: params.displayName.trim().slice(0, 120),
      role: params.role,
      active: params.active,
      addedBy: existingData ? String(existingData.addedBy ?? params.actor.email) : params.actor.email,
      createdAt: existingData ? existingData.createdAt : FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const auditRef = adminDb.collection('auditLogs').doc(generateAuditLogId());
    tx.create(
      auditRef,
      buildAuditLogData({
        action: existing.exists ? 'admin.update_role' : 'admin.create',
        resourceType: 'admins',
        resourceId: params.uid,
        actor: params.actor,
        summary: `${existing.exists ? 'Updated' : 'Added'} admin ${normalizedEmail} (${params.role}, active=${params.active})`,
      })
    );
  });
}

export async function deleteAdminAccountAdminSdk(
  uid: string,
  actor: VerifiedAdminActor
): Promise<void> {
  const ownerEmail = getBootstrappedAdminEmail();

  await adminDb.runTransaction(async (tx) => {
    const adminsSnap = await tx.get(adminDb.collection('admins').limit(100));
    const existingAdmins = adminsSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        uid: d.id,
        email: String(data.email ?? ''),
        role: (data.role as AdminRole) ?? 'editor',
        active: data.active === true,
      };
    });
    const target = existingAdmins.find((a) => a.uid === uid);

    const guard = validateAdminAccountMutation({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      targetUid: uid,
      targetEmail: target?.email ?? '',
      action: 'delete',
      existingAdmins,
      bootstrappedEmail: ownerEmail,
    });
    if (!guard.allowed) {
      throw new AdminValidationError(guard.reason ?? 'Administrator deletion rejected.');
    }

    tx.delete(adminDb.collection('admins').doc(uid));
    const auditRef = adminDb.collection('auditLogs').doc(generateAuditLogId());
    tx.create(
      auditRef,
      buildAuditLogData({
        action: 'admin.delete',
        resourceType: 'admins',
        resourceId: uid,
        actor,
        summary: `Removed administrator access for UID ${uid}`,
      })
    );
  });
}

/**
 * Strictly READ-ONLY dry-run check against Cloud Firestore.
 * Inspects which authentic (sample-filtered) records would be created vs. skipped
 * without writing, modifying, or deleting any Firestore documents.
 */
export async function dryRunMigrationAdminSdk(params: {
  plan: FilteredMigrationPlan;
  sourceFound: { localCmsFile: boolean; localMediaFile: boolean };
  actor: VerifiedAdminActor;
}): Promise<MigrationDryRunReport> {
  const wouldCreate: MigrationDryRunReport['wouldCreate'] = {
    sitePages: [],
    artists: [],
    releases: [],
    events: [],
    mediaLibrary: [],
    admins: [],
  };
  const wouldSkipExisting: MigrationDryRunReport['wouldSkipExisting'] = {
    sitePages: [],
    artists: [],
    releases: [],
    events: [],
    mediaLibrary: [],
    admins: [],
  };

  const inspectDoc = async (
    collectionName: string,
    docId: string,
    key: keyof MigrationDryRunReport['wouldCreate']
  ) => {
    const snap = await adminDb.collection(collectionName).doc(docId).get();
    if (snap.exists) {
      wouldSkipExisting[key].push(docId);
    } else {
      wouldCreate[key].push(docId);
    }
  };

  // Never auto-publishes sitePages/published; only drafts genuine sitePages if supplied
  if (params.plan.sitePagesDraft) {
    await inspectDoc('sitePages', 'draft', 'sitePages');
  }

  for (const artist of params.plan.artists) {
    await inspectDoc('artists', artist.id, 'artists');
  }

  for (const release of params.plan.releases) {
    await inspectDoc('releases', release.id, 'releases');
  }

  for (const ev of params.plan.events) {
    await inspectDoc('events', ev.id, 'events');
  }

  for (const media of params.plan.mediaItems) {
    await inspectDoc('mediaLibrary', media.id, 'mediaLibrary');
  }

  await inspectDoc('admins', params.actor.uid, 'admins');

  const totalWouldCreate =
    wouldCreate.sitePages.length +
    wouldCreate.artists.length +
    wouldCreate.releases.length +
    wouldCreate.events.length +
    wouldCreate.mediaLibrary.length +
    wouldCreate.admins.length;

  return {
    dryRun: true,
    via: 'admin-sdk',
    projectId: SERVER_FIREBASE_PROJECT_ID,
    firestoreDatabaseId: SERVER_FIRESTORE_DATABASE_ID,
    sourceFound: {
      ...params.sourceFound,
      sampleCatalogExcluded: true,
    },
    wouldCreate,
    wouldSkipExisting,
    excludedSampleIds: params.plan.excludedSampleIds,
    totalWouldCreate,
    hasAuthenticCatalogData: params.plan.hasAuthenticContent,
  };
}

/**
 * Non-destructive, idempotent migration of ONLY explicitly supplied & sample-filtered
 * CHENAB records into Firestore. NEVER imports sampleCatalog.ts, NEVER auto-publishes
 * sitePages/published, and NEVER overwrites or deletes existing Firestore documents.
 */
export async function migrateRecordsNonDestructiveAdminSdk(params: {
  plan: FilteredMigrationPlan;
  sourceFound: { localCmsFile: boolean; localMediaFile: boolean };
  actor: VerifiedAdminActor;
}): Promise<MigrationSummary> {
  const created: MigrationCounts = {
    sitePages: 0,
    artists: 0,
    releases: 0,
    events: 0,
    mediaLibrary: 0,
    admins: 0,
  };
  const skipped: MigrationCounts = {
    sitePages: 0,
    artists: 0,
    releases: 0,
    events: 0,
    mediaLibrary: 0,
    admins: 0,
  };

  const createIfMissing = async (
    collectionName: string,
    docId: string,
    payload: Record<string, unknown>,
    counterKey: keyof MigrationCounts
  ) => {
    const ref = adminDb.collection(collectionName).doc(docId);
    const snap = await ref.get();
    if (snap.exists) {
      skipped[counterKey] += 1;
      return;
    }
    try {
      await ref.create(stripUndefined(payload));
      created[counterKey] += 1;
    } catch (error) {
      // Atomic idempotency guard against concurrent migration requests
      const err = error as { code?: number | string };
      if (err.code === 6 || err.code === 'already-exists') {
        skipped[counterKey] += 1;
        return;
      }
      throw error;
    }
  };

  // Only import authentic sitePages into draft — NEVER auto-publish sitePages/published
  if (params.plan.sitePagesDraft) {
    await createIfMissing(
      'sitePages',
      'draft',
      {
        homepageHero: params.plan.sitePagesDraft.homepageHero,
        aboutVisual: params.plan.sitePagesDraft.aboutVisual,
        promotionalGraphics: params.plan.sitePagesDraft.promotionalGraphics,
        ticketedEvent: params.plan.sitePagesDraft.ticketedEvent,
        publishStatus: 'draft',
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      },
      'sitePages'
    );
  }

  for (let i = 0; i < params.plan.artists.length; i += 1) {
    const artist = params.plan.artists[i];
    await createIfMissing(
      'artists',
      artist.id,
      {
        ...artist,
        publishStatus: artist.publishStatus === 'published' ? 'published' : 'draft',
        sortOrder: artist.sortOrder ?? i,
        updatedBy: params.actor.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      'artists'
    );
  }

  for (let i = 0; i < params.plan.releases.length; i += 1) {
    const release = params.plan.releases[i];
    await createIfMissing(
      'releases',
      release.id,
      {
        ...release,
        publishStatus: release.publishStatus === 'published' ? 'published' : 'draft',
        sortOrder: release.sortOrder ?? i,
        updatedBy: params.actor.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      'releases'
    );
  }

  for (let i = 0; i < params.plan.events.length; i += 1) {
    const ev = params.plan.events[i];
    await createIfMissing(
      'events',
      ev.id,
      {
        ...ev,
        publishStatus: ev.publishStatus === 'published' ? 'published' : 'draft',
        sortOrder: ev.sortOrder ?? i,
        updatedBy: params.actor.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      'events'
    );
  }

  for (const media of params.plan.mediaItems) {
    await createIfMissing(
      'mediaLibrary',
      media.id,
      {
        ...media,
        uploadedByUid: media.uploadedByUid ?? params.actor.uid,
      },
      'mediaLibrary'
    );
  }

  await createIfMissing(
    'admins',
    params.actor.uid,
    {
      uid: params.actor.uid,
      email: params.actor.email,
      displayName: params.actor.displayName,
      role: params.actor.role,
      active: true,
      addedBy: params.actor.isBootstrapped ? 'system-bootstrap' : params.actor.email,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    'admins'
  );

  const totalCreated = Object.values(created).reduce((sum, n) => sum + n, 0);
  if (totalCreated > 0) {
    await appendAuditLogAdminSdk({
      action: 'migration.import',
      resourceType: 'firestore',
      resourceId: SERVER_FIREBASE_PROJECT_ID,
      actor: params.actor,
      summary: `Confirmed non-destructive migration imported ${totalCreated} authentic records into Firestore (sample catalog excluded, zero overwrites).`,
    });
  }

  return {
    migrated: true,
    via: 'admin-sdk',
    created,
    skipped,
    excludedSamples: {
      artists: params.plan.excludedSampleIds.artists.length,
      releases: params.plan.excludedSampleIds.releases.length,
      events: params.plan.excludedSampleIds.events.length,
      mediaLibrary: params.plan.excludedSampleIds.mediaLibrary.length,
      sitePagesExcluded: params.plan.excludedSampleIds.sitePagesExcluded,
    },
    sourceFound: params.sourceFound,
  };
}
