import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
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
import type { DemoSubmissionRecord } from '../types/domain';
import { BOOTSTRAPPED_SUPER_ADMIN_EMAIL } from './adminRbac';
import {
  db,
  FIREBASE_PROJECT_ID,
  firebaseConfigError,
  FIRESTORE_DATABASE_ID,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { createEmptyPublishedCmsState, createEmptyTicketedEvent } from './cmsEmptyState';
import {
  formatDependentRecordsMessage,
  hasTicketedShowContent,
  type ShowDependentRecordsSummary,
} from './cmsShowHelpers';
import {
  findSamplePlaceholderIdsInCms,
  isSampleArtist,
  isSampleEvent,
  isSampleImageReference,
  isSampleRelease,
  type FilteredMigrationPlan,
} from './migrationFilter';

export const BOOTSTRAPPED_ADMIN_EMAIL = BOOTSTRAPPED_SUPER_ADMIN_EMAIL;

export interface ClientAdminActor {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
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

function randomHexSuffix(byteLength = 6): string {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('Web Crypto API is unavailable for secure ID generation.');
  }
  const bytes = new Uint8Array(byteLength);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function generateClientAuditLogId(): string {
  return `audit-${Date.now()}-${randomHexSuffix(6)}`;
}

function buildClientAuditLogPayload(params: {
  action: string;
  resourceType: string;
  resourceId: string;
  actor: ClientAdminActor;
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
    createdAt: serverTimestamp(),
  };
}

function resolveEntityPublishStatusClient(params: {
  mode: 'draft' | 'publish';
  requestedStatus?: PublishStatus;
  existingStatus?: unknown;
  actorRole: AdminRole;
}): PublishStatus {
  if (params.mode === 'draft' || params.actorRole === 'editor') {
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

function requireDb(operationType: OperationType, path: string | null): Firestore {
  if (!db) {
    handleFirestoreError(
      new Error(firebaseConfigError ?? 'Firebase client is not configured.'),
      operationType,
      path
    );
  }
  return db;
}

/**
 * Reads ONLY published content from Firestore for public visitors.
 * Draft/unpublished documents are strictly excluded by both queries and Firestore Rules.
 */
export async function fetchPublishedCmsFromFirestore(): Promise<CmsState | null> {
  if (!db) {
    return null;
  }
  try {
    const [siteSnap, releasesSnap, artistsSnap, eventsSnap] = await Promise.all([
      getDoc(doc(db, 'sitePages', 'published')),
      getDocs(query(collection(db, 'releases'), where('publishStatus', '==', 'published'), limit(50))),
      getDocs(query(collection(db, 'artists'), where('publishStatus', '==', 'published'), limit(50))),
      getDocs(query(collection(db, 'events'), where('publishStatus', '==', 'published'), limit(50))),
    ]);

    const releases = releasesSnap.docs
      .map((d) => ({ ...(d.data() as unknown as CmsRelease), id: d.id }))
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

    const artists = artistsSnap.docs
      .map((d) => ({ ...(d.data() as unknown as CmsArtist), id: d.id }))
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

    const events = eventsSnap.docs
      .map((d) => ({ ...(d.data() as unknown as CmsEvent), id: d.id }))
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

    if (siteSnap.exists()) {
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
  } catch (error) {
    console.warn('Public Firestore published read skipped:', error);
    return null;
  }
}

/**
 * Persists a validated public artist demo submission to Firestore demoSubmissions.
 * Public visitors have create-only access; PII cannot be read back publicly.
 */
export async function submitDemoToFirestore(record: DemoSubmissionRecord): Promise<string> {
  const docId = `demo-${Date.now()}-${randomHexSuffix(6)}`;
  const path = `demoSubmissions/${docId}`;
  const firestore = requireDb(OperationType.CREATE, path);
  try {
    await setDoc(doc(firestore, 'demoSubmissions', docId), {
      referenceId: record.referenceId,
      artistName: record.artistName,
      email: record.email,
      location: record.location,
      projectTitle: record.projectTitle,
      streamingLink: record.streamingLink,
      genreOrStyle: record.genreOrStyle,
      notes: record.notes,
      rightsConfirmed: true,
      reviewStatus: 'new',
      submittedAt: record.submittedAt,
      createdAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchOwnAdminRecord(uid: string): Promise<AdminAccount | null> {
  if (!db) return null;
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      ...(data as unknown as AdminAccount),
      uid: snap.id,
      createdAt: serializeTimestamp(data.createdAt),
      updatedAt: serializeTimestamp(data.updatedAt),
    };
  } catch (error) {
    // Non-admins may not have an admin record
    console.warn(`Could not read ${path}:`, error);
    return null;
  }
}

export async function appendAuditLogClient(params: {
  action: string;
  resourceType: string;
  resourceId: string;
  actor: ClientAdminActor;
  summary: string;
}): Promise<void> {
  const id = generateClientAuditLogId();
  const path = `auditLogs/${id}`;
  const firestore = requireDb(OperationType.CREATE, path);
  try {
    await setDoc(doc(firestore, 'auditLogs', id), buildClientAuditLogPayload(params));
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchAdminWorkspaceClient(): Promise<{
  draftCms: CmsState | null;
  publishedCms: CmsState | null;
  mediaItems: MediaItem[];
  demoSubmissions: DemoSubmissionEntry[];
  ticketOrders: TicketOrderRecord[];
  paymentTransactions: PaymentTransactionRecord[];
  admins: AdminAccount[];
  auditLogs: AuditLogEntry[];
}> {
  const firestore = requireDb(OperationType.LIST, 'adminWorkspace');
  try {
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
    ] = await Promise.all([
      getDoc(doc(firestore, 'sitePages', 'draft')),
      getDoc(doc(firestore, 'sitePages', 'published')),
      getDocs(query(collection(firestore, 'releases'), limit(100))),
      getDocs(query(collection(firestore, 'artists'), limit(100))),
      getDocs(query(collection(firestore, 'events'), limit(100))),
      getDocs(query(collection(firestore, 'mediaLibrary'), limit(200))),
      getDocs(query(collection(firestore, 'demoSubmissions'), limit(100))),
      getDocs(query(collection(firestore, 'ticketOrders'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(firestore, 'paymentTransactions'), orderBy('createdAt', 'desc'), limit(100))),
    ]);

    // Admins list and audit logs are restricted to admin/super_admin in rules; editors gracefully get []
    let admins: AdminAccount[] = [];
    try {
      const adminsSnap = await getDocs(query(collection(firestore, 'admins'), limit(100)));
      admins = adminsSnap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            ...(data as unknown as AdminAccount),
            uid: d.id,
            createdAt: serializeTimestamp(data.createdAt),
            updatedAt: serializeTimestamp(data.updatedAt),
          };
        })
        .sort((a, b) => a.email.localeCompare(b.email));
    } catch {
      admins = [];
    }

    let auditLogs: AuditLogEntry[] = [];
    try {
      const logsSnap = await getDocs(
        query(collection(firestore, 'auditLogs'), orderBy('createdAt', 'desc'), limit(100))
      );
      auditLogs = logsSnap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            ...(data as unknown as AuditLogEntry),
            id: d.id,
            createdAt: serializeTimestamp(data.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    } catch {
      auditLogs = [];
    }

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

    const draftRaw = draftSnap.exists() ? (draftSnap.data() as Record<string, unknown>) : null;
    const publishedRaw = publishedSnap.exists()
      ? (publishedSnap.data() as Record<string, unknown>)
      : null;
    const emptyCms = createEmptyPublishedCmsState();

    const buildSite = (
      site: Record<string, unknown> | null,
      onlyPublished: boolean,
      fallbackSite?: Record<string, unknown> | null
    ): CmsState | null => {
      if (!site) return null;
      const siteTicketed = site.ticketedEvent as CmsState['ticketedEvent'] | undefined;
      const fallbackTicketed = fallbackSite?.ticketedEvent as CmsState['ticketedEvent'] | undefined;
      const resolvedTicketed =
        onlyPublished || hasTicketedShowContent(siteTicketed) || !hasTicketedShowContent(fallbackTicketed)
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
        releases: onlyPublished
          ? allReleases.filter((r) => r.publishStatus === 'published')
          : allReleases,
        artists: onlyPublished
          ? allArtists.filter((a) => a.publishStatus === 'published')
          : allArtists,
        events: onlyPublished
          ? allEvents.filter((e) => e.publishStatus === 'published')
          : allEvents,
        publishStatus: site.publishStatus === 'published' ? 'published' : 'draft',
        publishedAt: serializeTimestamp(site.publishedAt),
        updatedBy: typeof site.updatedBy === 'string' ? site.updatedBy : undefined,
        updatedAt: serializeTimestamp(site.updatedAt),
      };
    };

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
      draftCms: buildSite(effectiveDraftSource, false, publishedRaw) ?? fallbackDraftCms,
      publishedCms: buildSite(publishedRaw, true) ?? fallbackPublishedCms,
      mediaItems,
      demoSubmissions,
      ticketOrders,
      paymentTransactions,
      admins,
      auditLogs,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'adminWorkspace');
  }
}

export async function saveCmsClient(params: {
  cms: CmsState;
  mode: 'draft' | 'publish';
  actor: ClientAdminActor;
}): Promise<void> {
  const { cms, mode, actor } = params;
  if (mode === 'publish' && actor.role === 'editor') {
    throw new Error('Editors are not permitted to publish live CMS content.');
  }
  if (mode === 'publish') {
    const sampleFlags = findSamplePlaceholderIdsInCms(cms);
    if (sampleFlags.length > 0) {
      throw new Error(
        `Cannot publish placeholder/sample records (${sampleFlags.slice(0, 4).join(', ')}). Replace or remove demonstration items before publishing.`
      );
    }
  }
  const firestore = requireDb(
    OperationType.WRITE,
    `sitePages/${mode === 'publish' ? 'published' : 'draft'}`
  );
  try {
    const [existingReleasesSnap, existingArtistsSnap, existingEventsSnap] = await Promise.all([
      getDocs(query(collection(firestore, 'releases'), limit(100))),
      getDocs(query(collection(firestore, 'artists'), limit(100))),
      getDocs(query(collection(firestore, 'events'), limit(100))),
    ]);

    const releaseExistingMap = new Map(existingReleasesSnap.docs.map((d) => [d.id, d.data()]));
    const artistExistingMap = new Map(existingArtistsSnap.docs.map((d) => [d.id, d.data()]));
    const eventExistingMap = new Map(existingEventsSnap.docs.map((d) => [d.id, d.data()]));

    const batch = writeBatch(firestore);
    const siteBase = stripUndefined({
      homepageHero: cms.homepageHero,
      aboutVisual: cms.aboutVisual,
      promotionalGraphics: cms.promotionalGraphics,
      ticketedEvent: cms.ticketedEvent,
      homepageContent: cms.homepageContent,
      aboutContent: cms.aboutContent,
      siteSettings: cms.siteSettings,
      updatedBy: actor.email,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(firestore, 'sitePages', 'draft'), {
      ...siteBase,
      publishStatus: 'draft',
    });

    if (mode === 'publish') {
      batch.set(doc(firestore, 'sitePages', 'published'), {
        ...siteBase,
        publishStatus: 'published',
        publishedAt: serverTimestamp(),
      });
    }

    cms.releases.forEach((release, idx) => {
      const prev = releaseExistingMap.get(release.id);
      batch.set(
        doc(firestore, 'releases', release.id),
        stripUndefined({
          ...(prev ?? {}),
          id: release.id,
          catalogNumber: release.catalogNumber,
          title: release.title,
          artistName: release.artistName,
          artistSlug: release.artistSlug,
          featuredArtists: release.featuredArtists,
          featuredArtistSlugs: release.featuredArtistSlugs,
          releaseType: release.releaseType,
          releaseDate: release.releaseDate,
          streamingUrl: release.streamingUrl,
          streamingLabel: release.streamingLabel,
          coverImage: release.coverImage,
          coverMediaId: release.coverMediaId,
          artworkPlate: release.artworkPlate,
          notes: release.notes,
          credits: release.credits,
          tracks: release.tracks,
          publishStatus: resolveEntityPublishStatusClient({
            mode,
            requestedStatus: release.publishStatus,
            existingStatus: prev?.publishStatus,
            actorRole: actor.role,
          }),
          sortOrder: idx,
          isSamplePlaceholder: release.isSamplePlaceholder,
          updatedBy: actor.email,
          createdAt: prev?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    cms.artists.forEach((artist, idx) => {
      const prev = artistExistingMap.get(artist.id);
      batch.set(
        doc(firestore, 'artists', artist.id),
        stripUndefined({
          ...(prev ?? {}),
          id: artist.id,
          slug: artist.slug,
          name: artist.name,
          discipline: artist.discipline,
          origin: artist.origin,
          bio: artist.bio,
          portraitImage: artist.portraitImage,
          portraitMediaId: artist.portraitMediaId,
          portraitPlate: artist.portraitPlate,
          socialLinks: artist.socialLinks,
          publishStatus: resolveEntityPublishStatusClient({
            mode,
            requestedStatus: artist.publishStatus,
            existingStatus: prev?.publishStatus,
            actorRole: actor.role,
          }),
          sortOrder: idx,
          isSamplePlaceholder: artist.isSamplePlaceholder,
          updatedBy: actor.email,
          createdAt: prev?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    cms.events.forEach((ev, idx) => {
      const prev = eventExistingMap.get(ev.id);
      batch.set(
        doc(firestore, 'events', ev.id),
        stripUndefined({
          ...(prev ?? {}),
          id: ev.id,
          slug: ev.slug,
          title: ev.title,
          date: ev.date,
          time: ev.time,
          venue: ev.venue,
          city: ev.city,
          status: ev.status,
          posterImage: ev.posterImage,
          posterMediaId: ev.posterMediaId,
          description: ev.description,
          ticketPath: ev.ticketPath,
          lineupNote: ev.lineupNote,
          publishStatus: resolveEntityPublishStatusClient({
            mode,
            requestedStatus: ev.publishStatus,
            existingStatus: prev?.publishStatus,
            actorRole: actor.role,
          }),
          sortOrder: idx,
          isSamplePlaceholder: ev.isSamplePlaceholder,
          updatedBy: actor.email,
          createdAt: prev?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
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
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `sitePages/${mode === 'publish' ? 'published' : 'draft'}`);
  }
}

export async function saveCmsEntityClient(params: {
  entityType: 'releases' | 'artists' | 'events';
  entity: CmsRelease | CmsArtist | CmsEvent;
  sortOrder?: number;
  mode: 'draft' | 'publish';
  actor: ClientAdminActor;
}): Promise<{ publishStatus: PublishStatus; entity: CmsRelease | CmsArtist | CmsEvent }> {
  const { entityType, entity, mode, actor } = params;
  if (mode === 'publish' && actor.role === 'editor') {
    throw new Error('Editors are not permitted to publish live CMS content.');
  }
  if (mode === 'publish') {
    const isSample =
      entityType === 'artists'
        ? isSampleArtist(entity as CmsArtist) ||
          isSampleImageReference(
            (entity as CmsArtist).portraitMediaId,
            (entity as CmsArtist).portraitImage
          )
        : entityType === 'releases'
          ? isSampleRelease(entity as CmsRelease) ||
            isSampleImageReference(
              (entity as CmsRelease).coverMediaId,
              (entity as CmsRelease).coverImage
            )
          : isSampleEvent(entity as CmsEvent) ||
            isSampleImageReference(
              (entity as CmsEvent).posterMediaId,
              (entity as CmsEvent).posterImage
            );
    if (isSample) {
      throw new Error(
        'Cannot publish placeholder or sample records. Replace sample details and artwork before publishing.'
      );
    }
  }

  const targetPath = `${entityType}/${entity.id}`;
  const firestore = requireDb(OperationType.WRITE, targetPath);
  try {
    const ref = doc(firestore, entityType, entity.id);
    const existingSnap = await getDoc(ref);
    const prev = existingSnap.exists() ? existingSnap.data() : undefined;

    const nextPublishStatus = resolveEntityPublishStatusClient({
      mode,
      requestedStatus: entity.publishStatus,
      existingStatus: prev?.publishStatus,
      actorRole: actor.role,
    });

    const resolvedSortOrder =
      typeof params.sortOrder === 'number' && Number.isFinite(params.sortOrder)
        ? params.sortOrder
        : typeof entity.sortOrder === 'number' && Number.isFinite(entity.sortOrder)
          ? entity.sortOrder
          : typeof prev?.sortOrder === 'number' && Number.isFinite(prev.sortOrder)
            ? prev.sortOrder
            : 0;

    let mergedBase: Record<string, unknown>;
    if (entityType === 'releases') {
      const release = entity as CmsRelease;
      mergedBase = stripUndefined({
        ...(prev ?? {}),
        id: release.id,
        catalogNumber: release.catalogNumber,
        title: release.title,
        artistName: release.artistName,
        artistSlug: release.artistSlug,
        featuredArtists: release.featuredArtists,
        featuredArtistSlugs: release.featuredArtistSlugs,
        releaseType: release.releaseType,
        releaseDate: release.releaseDate,
        streamingUrl: release.streamingUrl,
        streamingLabel: release.streamingLabel,
        coverImage: release.coverImage,
        coverMediaId: release.coverMediaId,
        artworkPlate: release.artworkPlate,
        notes: release.notes,
        credits: release.credits,
        tracks: release.tracks,
        publishStatus: nextPublishStatus,
        sortOrder: resolvedSortOrder,
        isSamplePlaceholder: release.isSamplePlaceholder,
        updatedBy: actor.email,
      });
    } else if (entityType === 'artists') {
      const artist = entity as CmsArtist;
      mergedBase = stripUndefined({
        ...(prev ?? {}),
        id: artist.id,
        slug: artist.slug,
        name: artist.name,
        discipline: artist.discipline,
        origin: artist.origin,
        bio: artist.bio,
        portraitImage: artist.portraitImage,
        portraitMediaId: artist.portraitMediaId,
        portraitPlate: artist.portraitPlate,
        socialLinks: artist.socialLinks,
        publishStatus: nextPublishStatus,
        sortOrder: resolvedSortOrder,
        isSamplePlaceholder: artist.isSamplePlaceholder,
        updatedBy: actor.email,
      });
    } else {
      const ev = entity as CmsEvent;
      mergedBase = stripUndefined({
        ...(prev ?? {}),
        id: ev.id,
        slug: ev.slug,
        title: ev.title,
        date: ev.date,
        time: ev.time,
        venue: ev.venue,
        city: ev.city,
        status: ev.status,
        posterImage: ev.posterImage,
        posterMediaId: ev.posterMediaId,
        description: ev.description,
        ticketPath: ev.ticketPath,
        lineupNote: ev.lineupNote,
        publishStatus: nextPublishStatus,
        sortOrder: resolvedSortOrder,
        isSamplePlaceholder: ev.isSamplePlaceholder,
        updatedBy: actor.email,
      });
    }

    const batch = writeBatch(firestore);
    batch.set(ref, {
      ...mergedBase,
      createdAt: prev?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const singular = entityType.slice(0, -1);
    const actionVerb =
      nextPublishStatus === 'published'
        ? 'publish'
        : nextPublishStatus === 'archived'
          ? 'archive'
          : 'save_draft';
    const label =
      (entity as { title?: string; name?: string }).title ||
      (entity as { title?: string; name?: string }).name ||
      entity.id;

    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: `${singular}.${actionVerb}`,
        resourceType: entityType,
        resourceId: entity.id,
        actor,
        summary:
          nextPublishStatus === 'published'
            ? `Published ${singular} "${label}" (${entity.id})`
            : `Saved ${singular} "${label}" (${entity.id}) with status ${nextPublishStatus}`,
      })
    );

    await batch.commit();
    const nowIso = new Date().toISOString();
    return {
      publishStatus: nextPublishStatus,
      entity: stripUndefined({
        ...mergedBase,
        createdAt: prev?.createdAt !== undefined ? serializeTimestamp(prev.createdAt) : nowIso,
        updatedAt: nowIso,
      }) as unknown as CmsRelease | CmsArtist | CmsEvent,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, targetPath);
  }
}

export async function saveTicketedShowClient(params: {
  ticketedEvent: CmsTicketedEvent;
  mode: 'draft' | 'publish';
  actor: ClientAdminActor;
}): Promise<{ publishStatus: 'draft' | 'published'; ticketedEvent: CmsTicketedEvent }> {
  const { ticketedEvent, mode, actor } = params;
  if (mode === 'publish' && actor.role === 'editor') {
    throw new Error('Editors are not permitted to publish live show details.');
  }
  const firestore = requireDb(
    OperationType.WRITE,
    `sitePages/${mode === 'publish' ? 'published' : 'draft'}`
  );
  try {
    const draftRef = doc(firestore, 'sitePages', 'draft');
    const publishedRef = doc(firestore, 'sitePages', 'published');
    const [draftSnap, publishedSnap] = await Promise.all([
      getDoc(draftRef),
      getDoc(publishedRef),
    ]);
    const draftPrev = draftSnap.exists() ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists()
      ? (publishedSnap.data() as Record<string, unknown>)
      : {};
    const prevShow =
      mode === 'publish' && publishedPrev.ticketedEvent && typeof publishedPrev.ticketedEvent === 'object'
        ? (publishedPrev.ticketedEvent as Record<string, unknown>)
        : draftPrev.ticketedEvent && typeof draftPrev.ticketedEvent === 'object'
          ? (draftPrev.ticketedEvent as Record<string, unknown>)
          : {};
    const mergedShow = stripUndefined({
      ...prevShow,
      ...ticketedEvent,
    }) as unknown as CmsTicketedEvent;

    const batch = writeBatch(firestore);
    batch.set(
      draftRef,
      {
        ...draftPrev,
        publishStatus: draftPrev.publishStatus === 'published' ? 'published' : 'draft',
        ticketedEvent: mergedShow,
        updatedBy: actor.email,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    if (mode === 'publish') {
      batch.set(
        publishedRef,
        {
          ...publishedPrev,
          publishStatus: 'published',
          ticketedEvent: mergedShow,
          updatedBy: actor.email,
          updatedAt: serverTimestamp(),
          publishedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    const label = mergedShow.title || mergedShow.id || 'Ticketed Show';
    batch.set(
      doc(firestore, 'auditLogs', generateClientAuditLogId()),
      buildClientAuditLogPayload({
        action: mode === 'publish' ? 'show.publish' : 'show.save_draft',
        resourceType: 'sitePages',
        resourceId: mode === 'publish' ? 'published' : 'draft',
        actor,
        summary:
          mode === 'publish' ? `Published show "${label}"` : `Saved show draft "${label}"`,
      })
    );
    await batch.commit();
    return {
      publishStatus: mode === 'publish' ? 'published' : 'draft',
      ticketedEvent: mergedShow,
    };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `sitePages/${mode === 'publish' ? 'published' : 'draft'}`
    );
  }
}

export async function inspectShowDependentRecordsClient(
  showId: string
): Promise<ShowDependentRecordsSummary> {
  const cleanShowId = showId.trim();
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
  const firestore = requireDb(OperationType.LIST, 'ticketOrders');
  try {
    const [ordersSnap, issuedSnap] = await Promise.all([
      getDocs(query(collection(firestore, 'ticketOrders'), where('eventId', '==', cleanShowId), limit(100))),
      getDocs(query(collection(firestore, 'issuedTickets'), where('eventId', '==', cleanShowId), limit(100))),
    ]);
    const orderIds = ordersSnap.docs.map((d) => d.id);
    const paymentTxIds = new Set<string>();
    const refundKeys = new Set<string>();
    const checkedInTicketOrderIds = new Set<string>();
    let checkIns = 0;

    for (const orderDoc of ordersSnap.docs) {
      const data = orderDoc.data() as Record<string, unknown>;
      if (data.status === 'refunded') refundKeys.add(`order:${orderDoc.id}`);
      if (typeof data.paymentTransactionId === 'string' && data.paymentTransactionId.trim()) {
        paymentTxIds.add(data.paymentTransactionId.trim());
      }
    }
    for (const ticketDoc of issuedSnap.docs) {
      const data = ticketDoc.data() as Record<string, unknown>;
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
      const data = orderDoc.data() as Record<string, unknown>;
      if (data.status === 'checked_in' && !checkedInTicketOrderIds.has(orderDoc.id)) {
        checkIns += 1;
      }
    }
    for (let i = 0; i < orderIds.length; i += 30) {
      const chunk = orderIds.slice(i, i + 30);
      const txSnap = await getDocs(
        query(collection(firestore, 'paymentTransactions'), where('orderId', 'in', chunk), limit(100))
      );
      for (const txDoc of txSnap.docs) {
        paymentTxIds.add(txDoc.id);
        const data = txDoc.data() as Record<string, unknown>;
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
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'ticketOrders');
  }
}

export async function archiveTicketedShowClient(params: {
  actor: ClientAdminActor;
}): Promise<{ ticketedEvent: CmsTicketedEvent; previousTitle: string }> {
  const { actor } = params;
  if (actor.role === 'editor') {
    throw new Error('Editors are not permitted to archive live show details.');
  }
  const firestore = requireDb(OperationType.WRITE, 'sitePages/published');
  try {
    const draftRef = doc(firestore, 'sitePages', 'draft');
    const publishedRef = doc(firestore, 'sitePages', 'published');
    const [draftSnap, publishedSnap] = await Promise.all([
      getDoc(draftRef),
      getDoc(publishedRef),
    ]);
    const draftPrev = draftSnap.exists() ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists()
      ? (publishedSnap.data() as Record<string, unknown>)
      : {};
    const pubShow = publishedPrev.ticketedEvent as CmsTicketedEvent | undefined;
    const draftShow = draftPrev.ticketedEvent as CmsTicketedEvent | undefined;
    const baseShow = hasTicketedShowContent(pubShow) ? pubShow! : draftShow;
    if (!hasTicketedShowContent(baseShow)) {
      throw new Error('No live show found to archive.');
    }
    const previousTitle = baseShow!.title?.trim() || baseShow!.id?.trim() || 'Live Show';
    const archivedShow = stripUndefined({
      ...baseShow!,
      showStatus: 'Archive',
    }) as unknown as CmsTicketedEvent;

    const batch = writeBatch(firestore);
    batch.set(
      draftRef,
      {
        ...draftPrev,
        publishStatus: 'draft',
        ticketedEvent: archivedShow,
        updatedBy: actor.email,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    if (publishedSnap.exists()) {
      batch.set(
        publishedRef,
        {
          ...publishedPrev,
          publishStatus: 'published',
          ticketedEvent: archivedShow,
          updatedBy: actor.email,
          updatedAt: serverTimestamp(),
          publishedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    batch.set(
      doc(firestore, 'auditLogs', generateClientAuditLogId()),
      buildClientAuditLogPayload({
        action: 'show.archive',
        resourceType: 'sitePages',
        resourceId: 'published',
        actor,
        summary: `Archived live show "${previousTitle}" (historical records preserved)`,
      })
    );
    await batch.commit();
    return { ticketedEvent: archivedShow, previousTitle };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'sitePages/published');
  }
}

export async function deleteTicketedShowClient(params: {
  actor: ClientAdminActor;
}): Promise<{ ticketedEvent: CmsTicketedEvent; previousTitle: string }> {
  const { actor } = params;
  if (actor.role === 'editor') {
    throw new Error('Editors are not permitted to delete live show details.');
  }
  const firestore = requireDb(OperationType.WRITE, 'sitePages/published');
  const emptyShow = createEmptyTicketedEvent();
  try {
    const draftRef = doc(firestore, 'sitePages', 'draft');
    const publishedRef = doc(firestore, 'sitePages', 'published');
    const [draftSnap, publishedSnap] = await Promise.all([
      getDoc(draftRef),
      getDoc(publishedRef),
    ]);
    const draftPrev = draftSnap.exists() ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists()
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
    const candidateShowId =
      (typeof pubShow?.id === 'string' && pubShow.id.trim()) ||
      (typeof draftShow?.id === 'string' && draftShow.id.trim()) ||
      '';
    if (candidateShowId) {
      const dependencies = await inspectShowDependentRecordsClient(candidateShowId);
      if (dependencies.hasDependencies) {
        const err = new Error(formatDependentRecordsMessage(dependencies)) as Error & {
          code?: string;
          dependencies?: ShowDependentRecordsSummary;
        };
        err.code = 'SHOW_HAS_DEPENDENT_RECORDS';
        err.dependencies = dependencies;
        throw err;
      }
    }

    const previousTitle =
      (typeof pubShow?.title === 'string' && pubShow.title.trim()) ||
      (typeof draftShow?.title === 'string' && draftShow.title.trim()) ||
      candidateShowId ||
      'Live Show';

    const batch = writeBatch(firestore);
    batch.set(
      draftRef,
      {
        ...draftPrev,
        publishStatus: 'draft',
        ticketedEvent: emptyShow,
        updatedBy: actor.email,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    if (publishedSnap.exists()) {
      batch.set(
        publishedRef,
        {
          ...publishedPrev,
          publishStatus: 'published',
          ticketedEvent: emptyShow,
          updatedBy: actor.email,
          updatedAt: serverTimestamp(),
          publishedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    batch.set(
      doc(firestore, 'auditLogs', generateClientAuditLogId()),
      buildClientAuditLogPayload({
        action: 'show.delete',
        resourceType: 'sitePages',
        resourceId: 'published',
        actor,
        summary: `Deleted live show "${previousTitle}"`,
      })
    );
    await batch.commit();
    return { ticketedEvent: emptyShow, previousTitle };
  } catch (error) {
    if (error instanceof Error && (error as { code?: string }).code === 'SHOW_HAS_DEPENDENT_RECORDS') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'sitePages/published');
  }
}

export async function saveSiteContentClient(params: {
  patch: Partial<
    Pick<
      CmsState,
      | 'homepageHero'
      | 'aboutVisual'
      | 'promotionalGraphics'
      | 'homepageContent'
      | 'aboutContent'
      | 'siteSettings'
    >
  >;
  mode: 'draft' | 'publish';
  actor: ClientAdminActor;
}): Promise<{ publishStatus: 'draft' | 'published' }> {
  const { patch, mode, actor } = params;
  if (mode === 'publish' && actor.role === 'editor') {
    throw new Error('Editors are not permitted to publish live website content.');
  }
  const firestore = requireDb(
    OperationType.WRITE,
    `sitePages/${mode === 'publish' ? 'published' : 'draft'}`
  );
  try {
    const cleanedPatch = stripUndefined({ ...patch }) as Record<string, unknown>;
    const draftRef = doc(firestore, 'sitePages', 'draft');
    const publishedRef = doc(firestore, 'sitePages', 'published');
    const [draftSnap, publishedSnap] = await Promise.all([
      getDoc(draftRef),
      getDoc(publishedRef),
    ]);
    const draftPrev = draftSnap.exists() ? (draftSnap.data() as Record<string, unknown>) : {};
    const publishedPrev = publishedSnap.exists()
      ? (publishedSnap.data() as Record<string, unknown>)
      : {};

    const batch = writeBatch(firestore);
    batch.set(
      draftRef,
      {
        ...draftPrev,
        ...cleanedPatch,
        publishStatus: draftPrev.publishStatus === 'published' ? 'published' : 'draft',
        updatedBy: actor.email,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    if (mode === 'publish') {
      batch.set(
        publishedRef,
        {
          ...publishedPrev,
          ...cleanedPatch,
          publishStatus: 'published',
          updatedBy: actor.email,
          updatedAt: serverTimestamp(),
          publishedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    const fieldsLabel = Object.keys(cleanedPatch).join(', ') || 'none';
    batch.set(
      doc(firestore, 'auditLogs', generateClientAuditLogId()),
      buildClientAuditLogPayload({
        action: mode === 'publish' ? 'site_content.publish' : 'site_content.save_draft',
        resourceType: 'sitePages',
        resourceId: mode === 'publish' ? 'published' : 'draft',
        actor,
        summary:
          mode === 'publish'
            ? `Updated live website content (${fieldsLabel})`
            : `Saved website content draft (${fieldsLabel})`,
      })
    );
    await batch.commit();
    return { publishStatus: mode === 'publish' ? 'published' : 'draft' };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `sitePages/${mode === 'publish' ? 'published' : 'draft'}`
    );
  }
}

export async function saveMediaItemsClient(
  items: MediaItem[],
  actor: ClientAdminActor
): Promise<void> {
  const firestore = requireDb(OperationType.CREATE, 'mediaLibrary');
  try {
    const batch = writeBatch(firestore);
    for (const item of items) {
      batch.set(
        doc(firestore, 'mediaLibrary', item.id),
        stripUndefined({
          ...item,
          uploadedByUid: actor.uid,
        })
      );
    }
    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: 'media.upload',
        resourceType: 'mediaLibrary',
        resourceId: items[0]?.id ?? 'batch',
        actor,
        summary: `Uploaded ${items.length} media ${items.length === 1 ? 'asset' : 'assets'} (${items.map((i) => i.displayName).join(', ').slice(0, 200)})`,
      })
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'mediaLibrary');
  }
}

async function addPropagateMediaUpdatesToBatch(
  firestore: Firestore,
  batch: WriteBatch,
  mediaId: string,
  newUrl: string | undefined,
  actor: ClientAdminActor
): Promise<void> {
  const [draftSnap, publishedSnap, relSnap, artSnap, evSnap] = await Promise.all([
    getDoc(doc(firestore, 'sitePages', 'draft')),
    actor.role !== 'editor' ? getDoc(doc(firestore, 'sitePages', 'published')) : Promise.resolve(null),
    getDocs(query(collection(firestore, 'releases'), where('coverMediaId', '==', mediaId), limit(50))),
    getDocs(query(collection(firestore, 'artists'), where('portraitMediaId', '==', mediaId), limit(50))),
    getDocs(query(collection(firestore, 'events'), where('posterMediaId', '==', mediaId), limit(50))),
  ]);

  const queueSiteDoc = (snap: typeof draftSnap) => {
    if (!snap || !snap.exists()) return;
    const data = snap.data() as Record<string, unknown>;
    const hero = data.homepageHero as CmsState['homepageHero'];
    const about = data.aboutVisual as CmsState['aboutVisual'];
    const promos = (data.promotionalGraphics as CmsState['promotionalGraphics']) ?? [];
    const ticketed = data.ticketedEvent as CmsState['ticketedEvent'];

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
          { ...ticketed, posterMediaId: newUrl ? mediaId : '', posterImage: newUrl ?? '' })
        : ticketed;

    if (changed) {
      batch.update(snap.ref, {
        homepageHero: nextHero,
        aboutVisual: nextAbout,
        promotionalGraphics: nextPromos,
        ticketedEvent: nextTicketed,
        updatedBy: actor.email,
        updatedAt: serverTimestamp(),
      });
    }
  };

  queueSiteDoc(draftSnap);
  if (publishedSnap) queueSiteDoc(publishedSnap);

  relSnap.forEach((docSnap) => {
    batch.update(docSnap.ref, {
      coverImage: newUrl ?? '',
      coverMediaId: newUrl ? mediaId : '',
      updatedBy: actor.email,
      updatedAt: serverTimestamp(),
    });
  });

  artSnap.forEach((docSnap) => {
    batch.update(docSnap.ref, {
      portraitImage: newUrl ?? '',
      portraitMediaId: newUrl ? mediaId : '',
      updatedBy: actor.email,
      updatedAt: serverTimestamp(),
    });
  });

  evSnap.forEach((docSnap) => {
    batch.update(docSnap.ref, {
      posterImage: newUrl ?? '',
      posterMediaId: newUrl ? mediaId : '',
      updatedBy: actor.email,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function propagateMediaUrlClient(
  mediaId: string,
  newUrl: string | undefined,
  actor: ClientAdminActor
): Promise<void> {
  const firestore = requireDb(OperationType.UPDATE, `mediaLibrary/${mediaId}`);
  const batch = writeBatch(firestore);
  await addPropagateMediaUpdatesToBatch(firestore, batch, mediaId, newUrl, actor);
  await batch.commit();
}

export async function updateMediaItemClient(
  item: MediaItem,
  actor: ClientAdminActor,
  summary: string,
  propagateUrl = false
): Promise<void> {
  const path = `mediaLibrary/${item.id}`;
  const firestore = requireDb(OperationType.UPDATE, path);
  try {
    const batch = writeBatch(firestore);
    if (propagateUrl) {
      batch.set(
        doc(firestore, 'mediaLibrary', item.id),
        stripUndefined({ ...item, uploadedByUid: item.uploadedByUid ?? actor.uid })
      );
      await addPropagateMediaUpdatesToBatch(firestore, batch, item.id, item.url, actor);
    } else {
      batch.update(doc(firestore, 'mediaLibrary', item.id), {
        displayName: item.displayName,
        category: item.category,
        folder: item.folder,
        associatedEntityType: item.associatedEntityType,
        associatedEntityId: item.associatedEntityId,
      });
    }
    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: propagateUrl ? 'media.replace' : 'media.update',
        resourceType: 'mediaLibrary',
        resourceId: item.id,
        actor,
        summary,
      })
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMediaRecordClient(
  mediaId: string,
  remoteDeleted: boolean,
  actor: ClientAdminActor
): Promise<void> {
  const path = `mediaLibrary/${mediaId}`;
  const firestore = requireDb(OperationType.DELETE, path);
  try {
    const batch = writeBatch(firestore);
    batch.delete(doc(firestore, 'mediaLibrary', mediaId));
    await addPropagateMediaUpdatesToBatch(firestore, batch, mediaId, undefined, actor);
    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: 'media.delete',
        resourceType: 'mediaLibrary',
        resourceId: mediaId,
        actor,
        summary: `Deleted media metadata ${mediaId} (remote ImageKit file ${remoteDeleted ? 'deleted by explicit confirmation' : 'preserved'})`,
      })
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteCmsEntityClient(params: {
  entityType: 'releases' | 'artists' | 'events';
  id: string;
  actor: ClientAdminActor;
}): Promise<void> {
  const targetPath = `${params.entityType}/${params.id}`;
  const firestore = requireDb(OperationType.DELETE, targetPath);
  try {
    const batch = writeBatch(firestore);
    batch.delete(doc(firestore, params.entityType, params.id));
    const actionMap: Record<'releases' | 'artists' | 'events', string> = {
      releases: 'release.delete',
      artists: 'artist.delete',
      events: 'event.delete',
    };
    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: actionMap[params.entityType],
        resourceType: params.entityType,
        resourceId: params.id,
        actor: params.actor,
        summary: `Deleted ${params.entityType.slice(0, -1)} ${params.id}`,
      })
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, targetPath);
  }
}

export async function updateDemoSubmissionClient(params: {
  id: string;
  reviewStatus: DemoReviewStatus;
  reviewerNotes?: string;
  actor: ClientAdminActor;
}): Promise<void> {
  const path = `demoSubmissions/${params.id}`;
  const firestore = requireDb(OperationType.UPDATE, path);
  try {
    const batch = writeBatch(firestore);
    batch.update(doc(firestore, 'demoSubmissions', params.id), {
      reviewStatus: params.reviewStatus,
      ...(params.reviewerNotes !== undefined
        ? { reviewerNotes: params.reviewerNotes.slice(0, 1000) }
        : {}),
    });
    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: 'demo.review',
        resourceType: 'demoSubmissions',
        resourceId: params.id,
        actor: params.actor,
        summary: `Updated demo submission ${params.id} status to ${params.reviewStatus}`,
      })
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTicketOrderClient(params: {
  id: string;
  status: TicketOrderStatus;
  internalNotes?: string;
  actor: ClientAdminActor;
}): Promise<void> {
  const path = `ticketOrders/${params.id}`;
  const firestore = requireDb(OperationType.UPDATE, path);
  try {
    const batch = writeBatch(firestore);
    batch.update(
      doc(firestore, 'ticketOrders', params.id),
      stripUndefined({
        status: params.status,
        internalNotes:
          params.internalNotes !== undefined ? params.internalNotes.slice(0, 1000) : undefined,
        updatedBy: params.actor.email,
        updatedAt: serverTimestamp(),
      })
    );
    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: 'ticket.update',
        resourceType: 'ticketOrders',
        resourceId: params.id,
        actor: params.actor,
        summary: `Updated ticket order ${params.id} status to ${params.status}`,
      })
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePaymentTransactionClient(params: {
  id: string;
  status?: Extract<PaymentTransactionStatus, 'refund_requested' | 'refunded'>;
  reconciliationStatus: PaymentReconciliationStatus;
  refundReferenceId?: string;
  refundReason?: string;
  refundNotes?: string;
  cashfreeProcessingFeeInr?: number;
  netSettlementInr?: number;
  actor: ClientAdminActor;
}): Promise<void> {
  const path = `paymentTransactions/${params.id}`;
  const firestore = requireDb(OperationType.UPDATE, path);
  try {
    const batch = writeBatch(firestore);
    batch.update(
      doc(firestore, 'paymentTransactions', params.id),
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
        updatedAt: serverTimestamp(),
      })
    );
    const auditId = generateClientAuditLogId();
    batch.set(
      doc(firestore, 'auditLogs', auditId),
      buildClientAuditLogPayload({
        action: 'payment.update',
        resourceType: 'paymentTransactions',
        resourceId: params.id,
        actor: params.actor,
        summary: `Updated payment ${params.id} reconciliation=${params.reconciliationStatus}`,
      })
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// Direct client-side /admins mutations are permanently disabled in firestore.rules.
// Administrator role creation, updates, bootstrap, and removal execute exclusively
// through the trusted Express backend (Firebase Admin SDK).

/**
 * Strictly READ-ONLY dry-run check against Cloud Firestore (preview client fallback).
 * Inspects which authentic (sample-filtered) records would be created vs. skipped
 * without writing, modifying, or deleting any Firestore documents.
 */
export async function dryRunMigrationClient(params: {
  plan: FilteredMigrationPlan;
  sourceFound: { localCmsFile: boolean; localMediaFile: boolean };
  actor: ClientAdminActor;
}): Promise<MigrationDryRunReport> {
  const firestore = requireDb(OperationType.GET, 'migration/dry-run');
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
    col: string,
    id: string,
    key: keyof MigrationDryRunReport['wouldCreate']
  ) => {
    const snap = await getDoc(doc(firestore, col, id));
    if (snap.exists()) {
      wouldSkipExisting[key].push(id);
    } else {
      wouldCreate[key].push(id);
    }
  };

  try {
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

    // Note: /admins writes are strictly backend-only and excluded from client-SDK fallback.

    const totalWouldCreate =
      wouldCreate.sitePages.length +
      wouldCreate.artists.length +
      wouldCreate.releases.length +
      wouldCreate.events.length +
      wouldCreate.mediaLibrary.length +
      wouldCreate.admins.length;

    return {
      dryRun: true,
      via: 'client-sdk',
      projectId: FIREBASE_PROJECT_ID,
      firestoreDatabaseId: FIRESTORE_DATABASE_ID,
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
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'migration/dry-run');
  }
}

/**
 * Non-destructive client-authenticated migration (create-if-absent only; never imports
 * sampleCatalog.ts, never auto-publishes sitePages/published, and never overwrites
 * or deletes existing Firestore documents). Preview-only fallback.
 */
export async function migrateRecordsNonDestructiveClient(params: {
  plan: FilteredMigrationPlan;
  sourceFound: { localCmsFile: boolean; localMediaFile: boolean };
  actor: ClientAdminActor;
}): Promise<MigrationSummary> {
  const firestore = requireDb(OperationType.WRITE, 'migration');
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
    col: string,
    id: string,
    payload: Record<string, unknown>,
    key: keyof MigrationCounts
  ) => {
    const ref = doc(firestore, col, id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      skipped[key] += 1;
      return;
    }
    await setDoc(ref, stripUndefined(payload));
    created[key] += 1;
  };

  try {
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
          updatedAt: serverTimestamp(),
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
          id: artist.id,
          slug: artist.slug,
          name: artist.name,
          discipline: artist.discipline,
          origin: artist.origin,
          bio: artist.bio,
          portraitImage: artist.portraitImage,
          portraitMediaId: artist.portraitMediaId,
          portraitPlate: artist.portraitPlate,
          socialLinks: artist.socialLinks,
          publishStatus: artist.publishStatus === 'published' ? 'published' : 'draft',
          sortOrder: artist.sortOrder ?? i,
          isSamplePlaceholder: false,
          updatedBy: params.actor.email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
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
          id: release.id,
          catalogNumber: release.catalogNumber,
          title: release.title,
          artistName: release.artistName,
          artistSlug: release.artistSlug,
          releaseType: release.releaseType,
          releaseDate: release.releaseDate,
          streamingUrl: release.streamingUrl,
          streamingLabel: release.streamingLabel,
          coverImage: release.coverImage,
          coverMediaId: release.coverMediaId,
          artworkPlate: release.artworkPlate,
          notes: release.notes,
          tracks: release.tracks,
          publishStatus: release.publishStatus === 'published' ? 'published' : 'draft',
          sortOrder: release.sortOrder ?? i,
          isSamplePlaceholder: false,
          updatedBy: params.actor.email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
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
          id: ev.id,
          slug: ev.slug,
          title: ev.title,
          date: ev.date,
          time: ev.time,
          venue: ev.venue,
          city: ev.city,
          status: ev.status,
          posterImage: ev.posterImage,
          posterMediaId: ev.posterMediaId,
          description: ev.description,
          ticketPath: ev.ticketPath,
          lineupNote: ev.lineupNote,
          publishStatus: ev.publishStatus === 'published' ? 'published' : 'draft',
          sortOrder: ev.sortOrder ?? i,
          isSamplePlaceholder: false,
          updatedBy: params.actor.email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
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

    // /admins writes are strictly backend-only (enforced by firestore.rules); skipped in client fallback.

    const totalCreated = Object.values(created).reduce((sum, n) => sum + n, 0);
    if (totalCreated > 0) {
      await appendAuditLogClient({
        action: 'migration.import',
        resourceType: 'firestore',
        resourceId: FIREBASE_PROJECT_ID,
        actor: params.actor,
        summary: `Confirmed non-destructive migration imported ${totalCreated} authentic records into Firestore (sample catalog excluded, zero overwrites).`,
      });
    }

    return {
      migrated: true,
      via: 'client-sdk',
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
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'migration');
  }
}
