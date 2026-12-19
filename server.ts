import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { isValidEmailAddress } from './src/lib/validation';
import { isPrimaryOwnerEmail } from './src/lib/adminRbac';
import { createCorsMiddleware } from './src/server/corsConfig';
import {
  AdminValidationError,
  MediaForbiddenError,
  MediaNotFoundError,
  logServerError,
  sendSafeErrorResponse,
} from './src/server/errorHandling';
import {
  deleteCmsEntityAdminSdk,
  deleteMediaRecordFromAdminSdk,
  adminDb,
  bootstrapSuperAdminAdminSdk,
  checkAdminSdkFirestoreAccess,
  deleteAdminAccountAdminSdk,
  dryRunMigrationAdminSdk,
  getAdminSdkCredentialStatus,
  isAdminSdkInfraError,
  isPermissionDeniedError,
  migrateRecordsNonDestructiveAdminSdk,
  readAdminWorkspaceFromAdminSdk,
  readPublishedCmsFromAdminSdk,
  saveCmsEntityAdminSdk,
  saveCmsViaAdminSdk,
  saveMediaItemsToAdminSdk,
  saveSiteContentAdminSdk,
  saveTicketedShowAdminSdk,
  SERVER_FIREBASE_PROJECT_ID,
  SERVER_FIRESTORE_DATABASE_ID,
  updateDemoSubmissionAdminSdk,
  updateMediaItemInAdminSdk,
  updatePaymentTransactionAdminSdk,
  updateTicketOrderAdminSdk,
  upsertAdminAccountAdminSdk,
  verifyFirebaseAdminToken,
  type VerifiedAdminActor,
} from './src/server/firebaseAdmin';
import {
  findSamplePlaceholderIdsInCms,
  isSampleArtist,
  isSampleEvent,
  isSampleImageReference,
  isSampleRelease,
} from './src/lib/migrationFilter';
import {
  deleteRemoteImageKitFile,
  getImageKitServerStatus,
  uploadBufferToImageKit,
} from './src/server/imagekitClient';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  createBoundedMemoryStorage,
  detectImageFormatAndDimensions,
  isValidLocalMediaFilename,
  isValidMediaCategory,
  MAX_CONCURRENT_UPLOADS,
  MAX_IMAGE_FILE_SIZE_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_HTTP_BYTES,
  MAX_UPLOAD_REQUEST_BYTES,
  sanitizeFolderPath,
  sanitizeUploadFilename,
  UploadConcurrencyLimiter,
  UploadGuardError,
} from './src/server/mediaSecurity';
import {
  validateAndSanitizeCmsEntity,
  validateAndSanitizeCmsPayload,
  validateAndSanitizeMediaPatchItem,
  validateAndSanitizeSiteContentPatch,
  validateAndSanitizeTicketedEvent,
} from './src/server/payloadValidation';
import {
  LOCAL_UPLOAD_DIR,
  readLegacyMigrationSnapshot,
  saveLocalPreviewImage,
} from './src/server/store';
import type {
  AdminRole,
  AssociatedEntityType,
  CmsArtist,
  CmsEvent,
  CmsRelease,
  DemoReviewStatus,
  MediaCategory,
  MediaItem,
  PaymentReconciliationStatus,
  PaymentTransactionStatus,
  TicketOrderStatus,
} from './src/types/media';

dotenv.config();

interface AuthenticatedRequest extends Request {
  adminActor?: VerifiedAdminActor;
}

const VALID_ENTITY_TYPES = new Set<AssociatedEntityType>([
  'none',
  'artist',
  'release',
  'event',
  'homepage',
  'about',
  'promo',
]);

const VALID_ADMIN_ROLES = new Set<AdminRole>(['super_admin', 'admin', 'editor']);
const VALID_DEMO_STATUSES = new Set<DemoReviewStatus>([
  'new',
  'reviewing',
  'shortlisted',
  'archived',
]);
const VALID_TICKET_ORDER_STATUSES = new Set<TicketOrderStatus>([
  'pending',
  'confirmed',
  'checked_in',
  'cancelled',
  'refunded',
]);
const VALID_RECONCILIATION_STATUSES = new Set<PaymentReconciliationStatus>([
  'unreconciled',
  'matched',
  'mismatch',
  'resolved',
]);
const VALID_PAYMENT_REFUND_STATUSES = new Set<
  Extract<PaymentTransactionStatus, 'refund_requested' | 'refunded'>
>(['refund_requested', 'refunded']);
const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function isValidDocId(value: unknown): value is string {
  return typeof value === 'string' && DOC_ID_RE.test(value);
}

const uploadMiddleware = multer({
  storage: createBoundedMemoryStorage(MAX_UPLOAD_REQUEST_BYTES),
  limits: {
    fileSize: MAX_IMAGE_FILE_SIZE_BYTES,
    files: MAX_UPLOAD_FILES,
    fields: 32,
    fieldSize: 64 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
      callback(
        new UploadGuardError(
          400,
          'INVALID_IMAGE_MIME_TYPE',
          'Only JPEG, PNG, WebP, and AVIF images are allowed.'
        )
      );
      return;
    }
    callback(null, true);
  },
});

function formatUploadError(err: unknown): { status: number; code: string; error: string } {
  if (err instanceof UploadGuardError) {
    return { status: err.status, code: err.code, error: err.message };
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return {
        status: 413,
        code: 'UPLOAD_FILE_TOO_LARGE',
        error: 'Each uploaded image must be 10 MB or smaller.',
      };
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return {
        status: 400,
        code: 'UPLOAD_TOO_MANY_FILES',
        error: `Maximum ${MAX_UPLOAD_FILES} images can be uploaded per batch.`,
      };
    }
    return {
      status: 400,
      code: err.code || 'UPLOAD_REJECTED',
      error: err.message,
    };
  }
  return {
    status: 400,
    code: 'UPLOAD_REJECTED',
    error: err instanceof Error ? err.message : 'Upload rejected.',
  };
}

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim();
}

async function requireFirebaseAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const token = extractBearerToken(req);
  const verified = await verifyFirebaseAdminToken(token);
  if (!verified.ok) {
    res.status(verified.status).json({
      code: verified.code,
      error: verified.error,
    });
    return;
  }
  req.adminActor = verified.actor;
  next();
}

function requireRoles(...allowedRoles: AdminRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const actor = req.adminActor;
    if (!actor || !allowedRoles.includes(actor.role)) {
      res.status(403).json({
        error: 'Insufficient administrator role for this action.',
      });
      return;
    }
    next();
  };
}

async function uploadImageBinary(params: {
  file: Express.Multer.File;
  category: MediaCategory;
  subfolder?: string;
  displayName?: string;
  associatedEntityType?: AssociatedEntityType;
  associatedEntityId?: string;
  actor: VerifiedAdminActor;
  allowLocalPreviewFallback: boolean;
}): Promise<MediaItem> {
  const detected = detectImageFormatAndDimensions(params.file.buffer);
  if (!detected) {
    throw new UploadGuardError(
      400,
      'INVALID_IMAGE_FILE',
      `File "${params.file.originalname}" is not a valid JPEG, PNG, WebP, or AVIF image.`
    );
  }

  const safeFolder = sanitizeFolderPath(params.category, params.subfolder);
  const safeFilename = sanitizeUploadFilename(params.file.originalname, detected.extension);
  const cleanDisplayName =
    (params.displayName ?? '').trim().slice(0, 120) ||
    params.file.originalname.replace(/\.[^/.]+$/, '').slice(0, 120) ||
    safeFilename;

  const entityType: AssociatedEntityType =
    params.associatedEntityType && VALID_ENTITY_TYPES.has(params.associatedEntityType)
      ? params.associatedEntityType
      : 'none';
  const entityId = (params.associatedEntityId ?? '').trim().slice(0, 80);

  const ikStatus = getImageKitServerStatus();
  let imagekitFileId: string;
  let url: string;
  let thumbnailUrl: string;
  let width = detected.width;
  let height = detected.height;
  let fileSize = params.file.buffer.length;
  let storageProvider: 'imagekit' | 'local-preview' = 'local-preview';

  if (ikStatus.configured) {
    const ikResult = await uploadBufferToImageKit({
      buffer: params.file.buffer,
      filename: safeFilename,
      folder: safeFolder,
      mimeType: detected.mimeType,
      tags: ['chenab-media', params.category.toLowerCase().replace(/\s+/g, '-')],
    });
    imagekitFileId = ikResult.fileId;
    url = ikResult.url;
    thumbnailUrl = ikResult.thumbnailUrl;
    width = ikResult.width || detected.width;
    height = ikResult.height || detected.height;
    fileSize = ikResult.size || params.file.buffer.length;
    storageProvider = 'imagekit';
  } else if (params.allowLocalPreviewFallback) {
    const localStored = saveLocalPreviewImage(params.file.buffer, safeFilename);
    imagekitFileId = localStored.fileId;
    url = localStored.url;
    thumbnailUrl = localStored.url;
    storageProvider = 'local-preview';
  } else {
    throw new UploadGuardError(
      503,
      'IMAGEKIT_NOT_CONFIGURED',
      ikStatus.reason ||
        'ImageKit server credentials are missing or invalid in production. Local preview uploads are disabled.'
    );
  }

  return {
    id: `media-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    imagekitFileId,
    originalFilename: params.file.originalname.slice(0, 180),
    displayName: cleanDisplayName,
    url,
    thumbnailUrl,
    fileType: detected.mimeType,
    fileSize,
    width,
    height,
    category: params.category,
    folder: safeFolder,
    associatedEntityType: entityType,
    associatedEntityId: entityId,
    uploadedAt: new Date().toISOString(),
    uploadedBy: params.actor.email,
    uploadedByUid: params.actor.uid,
    storageProvider,
  };
}

export async function createAppServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const isProd = process.env.NODE_ENV === 'production' || process.env.STRICT_ADMIN_SDK === 'true';
  const allowPreviewClientFallback = !isProd;
  const uploadLimiter = new UploadConcurrencyLimiter(MAX_CONCURRENT_UPLOADS);

  // Enforce strict CORS origin allowlisting before body parsing so disallowed origins
  // cannot trigger JSON parsing or 2 MB payload buffering.
  app.use(
    '/api',
    createCorsMiddleware({
      isProd,
      extraOriginsEnv: process.env.CORS_ALLOWED_ORIGINS,
      serviceOriginEnv: process.env.RENDER_EXTERNAL_URL,
    })
  );

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      projectId: SERVER_FIREBASE_PROJECT_ID,
      firestoreDatabaseId: SERVER_FIRESTORE_DATABASE_ID,
      runtimeMode: isProd ? 'production' : 'preview',
    });
  });

  const requireImageKitReadyInProduction = (
    _req: Request,
    res: Response,
    next: NextFunction
  ) => {
    if (!isProd) {
      next();
      return;
    }
    const ikStatus = getImageKitServerStatus();
    if (!ikStatus.configured) {
      res.status(503).json({
        code: 'IMAGEKIT_NOT_CONFIGURED',
        error:
          ikStatus.reason ||
          'ImageKit server credentials are missing or invalid in production. Local preview uploads are disabled.',
      });
      return;
    }
    next();
  };

  const handleMultipartUpload = (mode: 'array' | 'single') => {
    const parser =
      mode === 'array'
        ? uploadMiddleware.array('files', MAX_UPLOAD_FILES)
        : uploadMiddleware.single('file');

    return (req: Request, res: Response, next: NextFunction) => {
      const contentLengthHeader = req.headers['content-length'];
      const contentLength =
        typeof contentLengthHeader === 'string' ? Number(contentLengthHeader) : Number.NaN;
      if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_HTTP_BYTES) {
        const limitMb = Math.round(MAX_UPLOAD_REQUEST_BYTES / (1024 * 1024));
        res.status(413).json({
          code: 'UPLOAD_PAYLOAD_TOO_LARGE',
          error: `Total upload batch size exceeds the ${limitMb} MB per-request limit.`,
        });
        return;
      }

      if (!uploadLimiter.tryAcquire()) {
        res.status(429).json({
          code: 'UPLOAD_CONCURRENCY_LIMIT',
          error: 'Too many concurrent media uploads in progress. Please retry in a moment.',
        });
        return;
      }

      let released = false;
      const releaseSlot = () => {
        if (released) return;
        released = true;
        uploadLimiter.release();
      };
      res.once('finish', releaseSlot);
      res.once('close', releaseSlot);

      parser(req, res, (err) => {
        if (err) {
          releaseSlot();
          const formatted = formatUploadError(err);
          res.status(formatted.status).json({
            code: formatted.code,
            error: formatted.error,
          });
          return;
        }
        next();
      });
    };
  };

  const sendAdminSdkIamError = (res: Response, previewMessage: string) => {
    if (allowPreviewClientFallback) {
      res.status(503).json({
        code: 'ADMIN_SDK_IAM_REQUIRED',
        clientFallbackAllowed: true,
        error: previewMessage,
      });
      return;
    }
    res.status(503).json({
      code: 'ADMIN_SDK_SERVICE_ACCOUNT_ERROR',
      clientFallbackAllowed: false,
      error:
        'Production backend service account lacks Firestore IAM access (roles/datastore.user). Client-side admin fallback is disabled in production.',
    });
  };

  // --- Public Published CMS Endpoint (STRICTLY published content only, never drafts) ---

  app.get(['/api/cms/published', '/api/cms/content'], async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    if (!getAdminSdkCredentialStatus().valid) {
      res.status(200).json({
        cms: null,
        source: 'client-firestore-required',
      });
      return;
    }
    try {
      const published = await readPublishedCmsFromAdminSdk();
      res.json({
        cms: published,
        source: published ? 'firestore-admin-sdk' : 'firestore-empty',
      });
    } catch (error) {
      res.status(200).json({
        cms: null,
        source:
          isPermissionDeniedError(error) || isAdminSdkInfraError(error)
            ? 'client-firestore-required'
            : 'unavailable',
      });
    }
  });

  // Confined local preview binary delivery (used only before ImageKit server secrets are set)
  app.get('/api/media/local/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!isValidLocalMediaFilename(filename)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }

    const resolvedPath = path.resolve(LOCAL_UPLOAD_DIR, filename);
    if (!resolvedPath.startsWith(LOCAL_UPLOAD_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolvedPath);
  });

  // --- Admin Auth & Server Configuration Status (Firebase Auth ID Token Verification) ---

  app.get('/api/admin/auth/status', async (req, res) => {
    const token = extractBearerToken(req);
    const ikStatus = getImageKitServerStatus();
    const credStatus = getAdminSdkCredentialStatus();
    const fsAccess = await checkAdminSdkFirestoreAccess();

    if (!fsAccess.ready) {
      logServerError('auth-status', fsAccess.error ?? 'Admin SDK Firestore unavailable');
    }

    if (!token) {
      res.json({
        projectId: SERVER_FIREBASE_PROJECT_ID,
        firestoreDatabaseId: SERVER_FIRESTORE_DATABASE_ID,
        runtimeMode: isProd ? 'production' : 'preview',
        clientFallbackAllowed: allowPreviewClientFallback,
        authenticated: false,
        authorized: false,
        imagekitConfigured: ikStatus.configured,
        imagekitEndpointHost: ikStatus.endpointHost,
        adminSdkFirestoreReady: fsAccess.ready,
        adminSdkCredentialsValid: credStatus.valid,
      });
      return;
    }

    const verified = await verifyFirebaseAdminToken(token);
    if (!verified.ok) {
      res.json({
        projectId: SERVER_FIREBASE_PROJECT_ID,
        firestoreDatabaseId: SERVER_FIRESTORE_DATABASE_ID,
        runtimeMode: isProd ? 'production' : 'preview',
        clientFallbackAllowed: allowPreviewClientFallback,
        authenticated: verified.status === 403,
        authorized: false,
        imagekitConfigured: ikStatus.configured,
        imagekitEndpointHost: ikStatus.endpointHost,
        adminSdkFirestoreReady: fsAccess.ready,
        adminSdkCredentialsValid: credStatus.valid,
      });
      return;
    }

    res.json({
      projectId: SERVER_FIREBASE_PROJECT_ID,
      firestoreDatabaseId: SERVER_FIRESTORE_DATABASE_ID,
      runtimeMode: isProd ? 'production' : 'preview',
      clientFallbackAllowed: allowPreviewClientFallback,
      authenticated: true,
      authorized: true,
      uid: verified.actor.uid,
      email: verified.actor.email,
      adminLabel: verified.actor.displayName,
      role: verified.actor.role,
      imagekitConfigured: ikStatus.configured,
      imagekitEndpointHost: ikStatus.endpointHost,
      adminSdkFirestoreReady: fsAccess.ready,
      adminSdkCredentialsValid: credStatus.valid,
      adminSdkFirestoreError: fsAccess.ready
        ? undefined
        : 'Admin SDK Firestore access unavailable.',
    });
  });

  // --- Idempotent Primary Super Admin Bootstrap (Verified Owner Email Only) ---

  app.post(
    '/api/admin/bootstrap-super-admin',
    requireFirebaseAdmin,
    requireRoles('super_admin'),
    async (req: AuthenticatedRequest, res) => {
      if (!req.adminActor?.isBootstrapped || !isPrimaryOwnerEmail(req.adminActor.email)) {
        res.status(403).json({
          code: 'SUPER_ADMIN_OWNERSHIP_REQUIRED',
          error: 'Only the designated primary owner account may run super_admin bootstrap.',
        });
        return;
      }
      try {
        const result = await bootstrapSuperAdminAdminSdk(req.adminActor);
        res.json({ ...result, firestoreSynced: true });
      } catch (error) {
        if (error instanceof AdminValidationError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(
            res,
            'Preview Admin SDK lacks Firestore IAM; bootstrap will run under verified Firestore rules.'
          );
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'SUPER_ADMIN_BOOTSTRAP_FAILED',
          message: 'Super admin bootstrap failed.',
          context: 'bootstrap-super-admin',
          error,
        });
      }
    }
  );

  // --- Protected Admin Workspace & Migration Endpoints ---

  app.get('/api/admin/workspace', requireFirebaseAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const actorRole = req.adminActor!.role;
      const workspace = await readAdminWorkspaceFromAdminSdk(actorRole);
      res.json({
        ...workspace,
        admins: actorRole === 'editor' ? [] : workspace.admins,
        auditLogs: actorRole === 'editor' ? [] : workspace.auditLogs,
        via: 'admin-sdk',
      });
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        sendAdminSdkIamError(
          res,
          `AI Studio preview service account does not have Firestore IAM on ${SERVER_FIREBASE_PROJECT_ID}; using preview client rules fallback.`
        );
        return;
      }
      sendSafeErrorResponse(res, {
        status: 500,
        code: 'WORKSPACE_LOAD_FAILED',
        message: 'Failed to load Firestore admin workspace.',
        context: 'admin-workspace',
        error,
      });
    }
  });

  // Read-only legacy local snapshot (strictly sample-filtered; never reads sampleCatalog.ts)
  app.get(
    '/api/admin/migration/snapshot',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    (_req, res) => {
      const snapshot = readLegacyMigrationSnapshot();
      res.json(snapshot);
    }
  );

  // Read-only migration dry-run report showing exact doc IDs to create vs. skip vs. exclude
  app.get(
    '/api/admin/migrate/dry-run',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const snapshot = readLegacyMigrationSnapshot();
        const report = await dryRunMigrationAdminSdk({
          plan: snapshot.plan,
          sourceFound: snapshot.sourceFound,
          actor: req.adminActor!,
        });
        res.json({ report });
      } catch (error) {
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(
            res,
            'Preview Admin SDK lacks Firestore IAM; running preview client-authenticated dry-run.'
          );
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'MIGRATION_DRY_RUN_FAILED',
          message: 'Migration dry-run failed.',
          context: 'migration-dry-run',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/migrate',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      if (req.body?.confirmed !== true) {
        res.status(400).json({
          error:
            'Explicit confirmation required. Run GET /api/admin/migrate/dry-run first and pass { "confirmed": true } to execute migration.',
        });
        return;
      }

      try {
        const snapshot = readLegacyMigrationSnapshot();
        const summary = await migrateRecordsNonDestructiveAdminSdk({
          plan: snapshot.plan,
          sourceFound: snapshot.sourceFound,
          actor: req.adminActor!,
        });
        res.json({ summary });
      } catch (error) {
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(
            res,
            'Preview Admin SDK lacks Firestore IAM; running preview client-authenticated migration.'
          );
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'MIGRATION_FAILED',
          message: 'Non-destructive migration failed.',
          context: 'migration-execute',
          error,
        });
      }
    }
  );

  // --- Protected ImageKit Media Upload / Replace / Metadata / Delete ---

  app.post(
    '/api/admin/media/upload',
    requireFirebaseAdmin,
    requireImageKitReadyInProduction,
    handleMultipartUpload('array'),
    async (req: AuthenticatedRequest, res) => {
      const files = (req.files as Express.Multer.File[]) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Select at least one image file to upload.' });
        return;
      }

      const rawCategory = req.body?.category;
      const category: MediaCategory = isValidMediaCategory(rawCategory)
        ? rawCategory
        : 'General media';
      const subfolder = typeof req.body?.subfolder === 'string' ? req.body.subfolder : '';
      const associatedEntityType = (req.body?.associatedEntityType ??
        'none') as AssociatedEntityType;
      const associatedEntityId =
        typeof req.body?.associatedEntityId === 'string' ? req.body.associatedEntityId : '';

      let displayNames: string[] = [];
      if (typeof req.body?.displayNames === 'string') {
        try {
          const parsed = JSON.parse(req.body.displayNames);
          if (Array.isArray(parsed)) displayNames = parsed.map(String);
        } catch {
          displayNames = [req.body.displayNames];
        }
      } else if (typeof req.body?.displayName === 'string') {
        displayNames = [req.body.displayName];
      }

      try {
        const uploadedItems: MediaItem[] = [];
        for (let i = 0; i < files.length; i += 1) {
          const created = await uploadImageBinary({
            file: files[i],
            category,
            subfolder,
            displayName: displayNames[i],
            associatedEntityType,
            associatedEntityId,
            actor: req.adminActor!,
            allowLocalPreviewFallback: !isProd,
          });
          uploadedItems.push(created);
        }

        let firestoreSynced = false;
        try {
          await saveMediaItemsToAdminSdk(uploadedItems, req.adminActor!);
          firestoreSynced = true;
        } catch (fsError) {
          if (!isPermissionDeniedError(fsError) || !allowPreviewClientFallback) {
            throw fsError;
          }
        }

        res.status(201).json({
          items: uploadedItems,
          firestoreSynced,
          clientFallbackAllowed: allowPreviewClientFallback,
        });
      } catch (error) {
        if (error instanceof UploadGuardError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        const isImageKitErr = error instanceof Error && error.message.startsWith('ImageKit ');
        sendSafeErrorResponse(res, {
          status: isImageKitErr ? 502 : 500,
          code: isImageKitErr ? 'IMAGEKIT_UPLOAD_FAILED' : 'UPLOAD_FAILED',
          message: isImageKitErr
            ? 'ImageKit upload service rejected or failed the request.'
            : 'Image upload failed.',
          context: 'media-upload',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/media/:id/replace',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    (req, res, next) => {
      if (!isValidDocId(req.params.id)) {
        res.status(400).json({ error: 'Invalid media ID.' });
        return;
      }
      next();
    },
    requireImageKitReadyInProduction,
    handleMultipartUpload('single'),
    async (req: AuthenticatedRequest, res) => {
      const targetId = req.params.id;
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Provide a replacement image file.' });
        return;
      }

      const rawCategory = req.body?.category;
      const category: MediaCategory = isValidMediaCategory(rawCategory)
        ? rawCategory
        : 'General media';
      const subfolder = typeof req.body?.subfolder === 'string' ? req.body.subfolder : '';
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName : '';
      const associatedEntityType = (req.body?.associatedEntityType ??
        'none') as AssociatedEntityType;
      const associatedEntityId =
        typeof req.body?.associatedEntityId === 'string' ? req.body.associatedEntityId : '';

      try {
        const uploaded = await uploadImageBinary({
          file,
          category,
          subfolder,
          displayName,
          associatedEntityType,
          associatedEntityId,
          actor: req.adminActor!,
          allowLocalPreviewFallback: !isProd,
        });

        const updatedItem: MediaItem = {
          ...uploaded,
          id: targetId,
          displayName: displayName.trim().slice(0, 120) || uploaded.displayName,
        };

        let firestoreSynced = false;
        try {
          await updateMediaItemInAdminSdk(
            updatedItem,
            req.adminActor!,
            `Replaced image file for media record ${targetId}`,
            { propagateUrl: true }
          );
          firestoreSynced = true;
        } catch (fsError) {
          if (!isPermissionDeniedError(fsError) || !allowPreviewClientFallback) {
            throw fsError;
          }
        }

        res.json({
          item: updatedItem,
          firestoreSynced,
          clientFallbackAllowed: allowPreviewClientFallback,
        });
      } catch (error) {
        if (error instanceof UploadGuardError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        const isImageKitErr = error instanceof Error && error.message.startsWith('ImageKit ');
        sendSafeErrorResponse(res, {
          status: isImageKitErr ? 502 : 500,
          code: isImageKitErr ? 'IMAGEKIT_UPLOAD_FAILED' : 'MEDIA_REPLACE_FAILED',
          message: isImageKitErr
            ? 'ImageKit upload service rejected or failed the replacement request.'
            : 'Failed to replace image.',
          context: 'media-replace',
          error,
        });
      }
    }
  );

  app.patch('/api/admin/media/:id', requireFirebaseAdmin, async (req: AuthenticatedRequest, res) => {
    const targetId = req.params.id;
    if (!isValidDocId(targetId)) {
      res.status(400).json({ error: 'Invalid media ID.' });
      return;
    }

    const validation = validateAndSanitizeMediaPatchItem(req.body?.item, targetId, {
      allowLocalDevUrls: !isProd,
    });
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const sanitizedItem = validation.item;
    try {
      const savedItem = await updateMediaItemInAdminSdk(
        sanitizedItem,
        req.adminActor!,
        `Updated metadata for "${sanitizedItem.displayName}" (${targetId})`
      );
      res.json({ item: savedItem, firestoreSynced: true });
    } catch (error) {
      if (error instanceof MediaForbiddenError) {
        res.status(error.status).json({ code: error.code, error: error.message });
        return;
      }
      if (error instanceof MediaNotFoundError) {
        res.status(error.status).json({ code: error.code, error: error.message });
        return;
      }
      if (isPermissionDeniedError(error)) {
        sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
        return;
      }
      sendSafeErrorResponse(res, {
        status: 500,
        code: 'MEDIA_UPDATE_FAILED',
        message: 'Failed to update media metadata.',
        context: 'media-patch',
        error,
      });
    }
  });

  app.delete(
    '/api/admin/media/:id',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const targetId = req.params.id;
      if (!isValidDocId(targetId)) {
        res.status(400).json({ error: 'Invalid media ID.' });
        return;
      }
      // IMPORTANT: Never auto-delete remote ImageKit assets unless explicitly confirmed,
      // and never accept caller-supplied imagekitFileId/storageProvider query parameters.
      const deleteRemoteAsset = req.query.deleteRemoteAsset === 'true';
      let imagekitFileId = '';
      let storageProvider = '';
      let iamFallbackActive = false;

      try {
        const storedSnap = await adminDb.collection('mediaLibrary').doc(targetId).get();
        if (!storedSnap.exists) {
          res.status(404).json({ error: 'Media record not found.' });
          return;
        }
        const stored = storedSnap.data() as {
          imagekitFileId?: string;
          storageProvider?: string;
        };
        imagekitFileId = typeof stored.imagekitFileId === 'string' ? stored.imagekitFileId : '';
        storageProvider = typeof stored.storageProvider === 'string' ? stored.storageProvider : '';
      } catch (err) {
        if (isPermissionDeniedError(err) && allowPreviewClientFallback) {
          if (deleteRemoteAsset) {
            sendAdminSdkIamError(
              res,
              'Admin SDK Firestore verification is required before deleting remote ImageKit assets.'
            );
            return;
          }
          iamFallbackActive = true;
        } else {
          res.status(500).json({ error: 'Unable to verify media record before deletion.' });
          return;
        }
      }

      if (!iamFallbackActive && deleteRemoteAsset && storageProvider === 'imagekit' && imagekitFileId) {
        if (!/^[a-zA-Z0-9_.-]{1,256}$/.test(imagekitFileId)) {
          res.status(400).json({ error: 'Invalid ImageKit file identifier.' });
          return;
        }
        try {
          await deleteRemoteImageKitFile(imagekitFileId);
        } catch (error) {
          sendSafeErrorResponse(res, {
            status: 502,
            code: 'IMAGEKIT_DELETE_FAILED',
            message: 'Remote ImageKit deletion failed; Firestore metadata preserved.',
            context: 'media-delete-remote',
            error,
          });
          return;
        }
      }

      let firestoreSynced = false;
      if (!iamFallbackActive) {
        try {
          await deleteMediaRecordFromAdminSdk(
            targetId,
            Boolean(deleteRemoteAsset && storageProvider === 'imagekit'),
            req.adminActor!
          );
          firestoreSynced = true;
        } catch (fsError) {
          if (fsError instanceof Error && fsError.message === 'MEDIA_NOT_FOUND') {
            res.status(404).json({ error: 'Media record not found.' });
            return;
          }
          if (!isPermissionDeniedError(fsError) || !allowPreviewClientFallback) {
            sendSafeErrorResponse(res, {
              status: 500,
              code: 'MEDIA_DELETE_FAILED',
              message: 'Failed to delete Firestore media metadata.',
              context: 'media-delete',
              error: fsError,
            });
            return;
          }
        }
      }

      res.json({
        ok: true,
        deletedId: targetId,
        remoteAssetDeleted: Boolean(
          !iamFallbackActive && deleteRemoteAsset && storageProvider === 'imagekit' && imagekitFileId
        ),
        firestoreSynced,
        clientFallbackAllowed: allowPreviewClientFallback,
      });
    }
  );

  // --- Protected CMS Draft & Publish Endpoints ---

  app.put('/api/admin/cms/draft', requireFirebaseAdmin, async (req: AuthenticatedRequest, res) => {
    const validation = validateAndSanitizeCmsPayload(req.body?.cms, {
      allowLocalDevUrls: !isProd,
    });
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      await saveCmsViaAdminSdk({ cms: validation.cms, mode: 'draft', actor: req.adminActor! });
      res.json({ ok: true, mode: 'draft', firestoreSynced: true });
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
        return;
      }
      sendSafeErrorResponse(res, {
        status: 500,
        code: 'CMS_DRAFT_SAVE_FAILED',
        message: 'Failed to save CMS draft.',
        context: 'cms-draft',
        error,
      });
    }
  });

  app.post(
    '/api/admin/cms/publish',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const validation = validateAndSanitizeCmsPayload(req.body?.cms, {
        allowLocalDevUrls: !isProd,
      });
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }
      const sanitizedCms = validation.cms;
      const samplePlaceholders = findSamplePlaceholderIdsInCms(sanitizedCms);
      if (samplePlaceholders.length > 0) {
        res.status(400).json({
          error: `Cannot publish placeholder/sample records (${samplePlaceholders.slice(0, 4).join(', ')}). Replace or remove demonstration items before publishing.`,
        });
        return;
      }

      try {
        await saveCmsViaAdminSdk({ cms: sanitizedCms, mode: 'publish', actor: req.adminActor! });
        res.json({ ok: true, mode: 'published', firestoreSynced: true });
      } catch (error) {
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'CMS_PUBLISH_FAILED',
          message: 'Failed to publish CMS changes.',
          context: 'cms-publish',
          error,
        });
      }
    }
  );

  app.put(
    '/api/admin/cms/entities/:entityType/:id',
    requireFirebaseAdmin,
    async (req: AuthenticatedRequest, res) => {
      const entityType = req.params.entityType;
      const id = req.params.id;
      if (entityType !== 'releases' && entityType !== 'artists' && entityType !== 'events') {
        res.status(400).json({ error: 'Invalid entity type. Expected releases, artists, or events.' });
        return;
      }
      if (!isValidDocId(id)) {
        res.status(400).json({ error: `Invalid ${entityType.slice(0, -1)} ID.` });
        return;
      }

      const mode = req.body?.mode;
      if (mode !== 'draft' && mode !== 'publish') {
        res.status(400).json({ error: 'Invalid save mode. Expected "draft" or "publish".' });
        return;
      }

      if (mode === 'publish' && req.adminActor!.role === 'editor') {
        res.status(403).json({
          error: 'Editors are not permitted to publish live CMS content.',
        });
        return;
      }

      const rawSortOrder = req.body?.sortOrder;
      if (
        rawSortOrder !== undefined &&
        (typeof rawSortOrder !== 'number' ||
          !Number.isFinite(rawSortOrder) ||
          rawSortOrder < 0 ||
          rawSortOrder > 10000)
      ) {
        res.status(400).json({ error: 'Invalid sortOrder value.' });
        return;
      }

      const validation = validateAndSanitizeCmsEntity(entityType, req.body?.entity, id, {
        allowLocalDevUrls: !isProd,
      });
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const sanitizedEntity = validation.entity;
      if (mode === 'publish') {
        const isSample =
          entityType === 'artists'
            ? isSampleArtist(sanitizedEntity as CmsArtist) ||
              isSampleImageReference(
                (sanitizedEntity as CmsArtist).portraitMediaId,
                (sanitizedEntity as CmsArtist).portraitImage
              )
            : entityType === 'releases'
              ? isSampleRelease(sanitizedEntity as CmsRelease) ||
                isSampleImageReference(
                  (sanitizedEntity as CmsRelease).coverMediaId,
                  (sanitizedEntity as CmsRelease).coverImage
                )
              : isSampleEvent(sanitizedEntity as CmsEvent) ||
                isSampleImageReference(
                  (sanitizedEntity as CmsEvent).posterMediaId,
                  (sanitizedEntity as CmsEvent).posterImage
                );

        if (isSample) {
          res.status(400).json({
            error:
              'Cannot publish placeholder or sample records. Replace sample details and artwork before publishing.',
          });
          return;
        }
      }

      try {
        const result = await saveCmsEntityAdminSdk({
          entityType,
          entity: sanitizedEntity,
          sortOrder: rawSortOrder,
          mode,
          actor: req.adminActor!,
        });
        res.json({
          ok: true,
          entityType,
          id,
          publishStatus: result.publishStatus,
          entity: result.entity,
          firestoreSynced: true,
        });
      } catch (error) {
        if (error instanceof MediaForbiddenError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(
            res,
            'Preview Admin SDK IAM pending; using preview client Firestore sync.'
          );
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'CMS_ENTITY_SAVE_FAILED',
          message: `Failed to save ${entityType.slice(0, -1)}.`,
          context: `cms-entity-${entityType}`,
          error,
        });
      }
    }
  );

  app.put('/api/admin/cms/show', requireFirebaseAdmin, async (req: AuthenticatedRequest, res) => {
    const mode = req.body?.mode;
    if (mode !== 'draft' && mode !== 'publish') {
      res.status(400).json({ error: 'Invalid save mode. Expected "draft" or "publish".' });
      return;
    }

    if (mode === 'publish' && req.adminActor!.role === 'editor') {
      res.status(403).json({
        error: 'Editors are not permitted to publish live show details.',
      });
      return;
    }

    const validation = validateAndSanitizeTicketedEvent(req.body?.ticketedEvent, {
      allowLocalDevUrls: !isProd,
    });
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const sanitizedShow = validation.ticketedEvent;
    if (mode === 'publish') {
      if (
        sanitizedShow.isSamplePlaceholder === true ||
        isSampleImageReference(sanitizedShow.posterMediaId, sanitizedShow.posterImage)
      ) {
        res.status(400).json({
          error:
            'Cannot publish placeholder or sample show details. Replace sample details and poster before publishing.',
        });
        return;
      }
    }

    try {
      const result = await saveTicketedShowAdminSdk({
        ticketedEvent: sanitizedShow,
        mode,
        actor: req.adminActor!,
      });
      res.json({
        ok: true,
        mode,
        publishStatus: result.publishStatus,
        ticketedEvent: result.ticketedEvent,
        firestoreSynced: true,
      });
    } catch (error) {
      if (error instanceof MediaForbiddenError) {
        res.status(error.status).json({ code: error.code, error: error.message });
        return;
      }
      if (isPermissionDeniedError(error)) {
        sendAdminSdkIamError(
          res,
          'Preview Admin SDK IAM pending; using preview client Firestore sync.'
        );
        return;
      }
      sendSafeErrorResponse(res, {
        status: 500,
        code: 'CMS_SHOW_SAVE_FAILED',
        message: 'Failed to save show details.',
        context: 'cms-show',
        error,
      });
    }
  });

  app.put(
    '/api/admin/cms/site-content',
    requireFirebaseAdmin,
    async (req: AuthenticatedRequest, res) => {
      const mode = req.body?.mode;
      if (mode !== 'draft' && mode !== 'publish') {
        res.status(400).json({ error: 'Invalid save mode. Expected "draft" or "publish".' });
        return;
      }

      if (mode === 'publish' && req.adminActor!.role === 'editor') {
        res.status(403).json({
          error: 'Editors are not permitted to publish live website content.',
        });
        return;
      }

      const validation = validateAndSanitizeSiteContentPatch(req.body?.patch, {
        allowLocalDevUrls: !isProd,
      });
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const patch = validation.patch;
      if (mode === 'publish') {
        const hasSampleHero =
          patch.homepageHero &&
          isSampleImageReference(patch.homepageHero.mediaId, patch.homepageHero.imageUrl);
        const hasSampleAbout =
          patch.aboutVisual &&
          isSampleImageReference(patch.aboutVisual.mediaId, patch.aboutVisual.imageUrl);
        const hasSamplePromo =
          patch.promotionalGraphics?.some((g) =>
            isSampleImageReference(g.mediaId, g.imageUrl)
          ) ?? false;
        if (hasSampleHero || hasSampleAbout || hasSamplePromo) {
          res.status(400).json({
            error:
              'Cannot publish placeholder or sample imagery. Replace sample assets before saving live website content.',
          });
          return;
        }
      }

      try {
        const result = await saveSiteContentAdminSdk({
          patch,
          mode,
          actor: req.adminActor!,
        });
        res.json({
          ok: true,
          mode,
          publishStatus: result.publishStatus,
          patch: result.patch,
          firestoreSynced: true,
        });
      } catch (error) {
        if (error instanceof MediaForbiddenError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(
            res,
            'Preview Admin SDK IAM pending; using preview client Firestore sync.'
          );
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'CMS_SITE_CONTENT_SAVE_FAILED',
          message: 'Failed to save website content.',
          context: 'cms-site-content',
          error,
        });
      }
    }
  );

  // --- Protected Demo Review, CMS Entity Deletion, Tickets, Payments & RBAC Endpoints ---

  for (const entityType of ['releases', 'artists', 'events'] as const) {
    app.delete(
      `/api/admin/${entityType}/:id`,
      requireFirebaseAdmin,
      requireRoles('super_admin', 'admin'),
      async (req: AuthenticatedRequest, res) => {
        const id = req.params.id;
        if (!isValidDocId(id)) {
          res.status(400).json({ error: `Invalid ${entityType.slice(0, -1)} ID.` });
          return;
        }
        try {
          await deleteCmsEntityAdminSdk({ entityType, id, actor: req.adminActor! });
          res.json({ ok: true, deletedId: id, firestoreSynced: true });
        } catch (error) {
          if (error instanceof Error && error.message === 'ENTITY_NOT_FOUND') {
            res.status(404).json({ error: 'Record not found.' });
            return;
          }
          if (isPermissionDeniedError(error)) {
            sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
            return;
          }
          sendSafeErrorResponse(res, {
            status: 500,
            code: 'ENTITY_DELETE_FAILED',
            message: 'Failed to delete record.',
            context: `delete-${entityType}`,
            error,
          });
        }
      }
    );
  }

  app.patch('/api/admin/demos/:id', requireFirebaseAdmin, async (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    if (!isValidDocId(id)) {
      res.status(400).json({ error: 'Invalid demo submission ID.' });
      return;
    }
    const reviewStatus = req.body?.reviewStatus as DemoReviewStatus;
    const reviewerNotes =
      typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes : undefined;

    if (!VALID_DEMO_STATUSES.has(reviewStatus)) {
      res.status(400).json({ error: 'Invalid demo review status.' });
      return;
    }

    try {
      await updateDemoSubmissionAdminSdk({
        id,
        reviewStatus,
        reviewerNotes,
        actor: req.adminActor!,
      });
      res.json({ ok: true, firestoreSynced: true });
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
        return;
      }
      sendSafeErrorResponse(res, {
        status: 500,
        code: 'DEMO_UPDATE_FAILED',
        message: 'Failed to update demo submission.',
        context: 'demo-patch',
        error,
      });
    }
  });

  app.patch(
    '/api/admin/tickets/:id',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const id = req.params.id;
      if (!isValidDocId(id)) {
        res.status(400).json({ error: 'Invalid ticket order ID.' });
        return;
      }
      const status = req.body?.status as TicketOrderStatus;
      const internalNotes =
        typeof req.body?.internalNotes === 'string' ? req.body.internalNotes : undefined;
      if (!VALID_TICKET_ORDER_STATUSES.has(status)) {
        res.status(400).json({ error: 'Invalid ticket order status.' });
        return;
      }
      if (internalNotes !== undefined && internalNotes.length > 1000) {
        res.status(400).json({ error: 'internalNotes must be 1000 characters or fewer.' });
        return;
      }

      try {
        await updateTicketOrderAdminSdk({
          id,
          status,
          internalNotes,
          actor: req.adminActor!,
        });
        res.json({ ok: true, firestoreSynced: true });
      } catch (error) {
        if (error instanceof Error && error.message === 'ORDER_NOT_FOUND') {
          res.status(404).json({ error: 'Ticket order not found.' });
          return;
        }
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'TICKET_UPDATE_FAILED',
          message: 'Failed to update ticket order.',
          context: 'ticket-patch',
          error,
        });
      }
    }
  );

  app.patch(
    '/api/admin/payments/:id',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const id = req.params.id;
      if (!isValidDocId(id)) {
        res.status(400).json({ error: 'Invalid payment transaction ID.' });
        return;
      }
      const reconciliationStatus = req.body?.reconciliationStatus as PaymentReconciliationStatus;
      if (!VALID_RECONCILIATION_STATUSES.has(reconciliationStatus)) {
        res.status(400).json({ error: 'Invalid payment reconciliation status.' });
        return;
      }
      const rawStatus = req.body?.status as
        | Extract<PaymentTransactionStatus, 'refund_requested' | 'refunded'>
        | undefined;
      if (rawStatus !== undefined && !VALID_PAYMENT_REFUND_STATUSES.has(rawStatus)) {
        res.status(400).json({
          error: 'Only refund_requested or refunded status transitions are permitted here.',
        });
        return;
      }
      const refundReferenceId =
        typeof req.body?.refundReferenceId === 'string' ? req.body.refundReferenceId : undefined;
      const refundReason =
        typeof req.body?.refundReason === 'string' ? req.body.refundReason : undefined;
      const refundNotes =
        typeof req.body?.refundNotes === 'string' ? req.body.refundNotes : undefined;

      if (
        (refundReferenceId !== undefined && refundReferenceId.length > 128) ||
        (refundReason !== undefined && refundReason.length > 300) ||
        (refundNotes !== undefined && refundNotes.length > 1000)
      ) {
        res.status(400).json({ error: 'Refund tracking fields exceed allowed character limits.' });
        return;
      }

      try {
        await updatePaymentTransactionAdminSdk({
          id,
          status: rawStatus,
          reconciliationStatus,
          refundReferenceId,
          refundReason,
          refundNotes,
          actor: req.adminActor!,
        });
        res.json({ ok: true, firestoreSynced: true });
      } catch (error) {
        if (error instanceof Error && error.message === 'PAYMENT_NOT_FOUND') {
          res.status(404).json({ error: 'Payment transaction not found.' });
          return;
        }
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'PAYMENT_UPDATE_FAILED',
          message: 'Failed to update payment record.',
          context: 'payment-patch',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/admins',
    requireFirebaseAdmin,
    requireRoles('super_admin'),
    async (req: AuthenticatedRequest, res) => {
      if (!req.adminActor?.isBootstrapped || !isPrimaryOwnerEmail(req.adminActor.email)) {
        res.status(403).json({
          code: 'SUPER_ADMIN_OWNERSHIP_REQUIRED',
          error: 'Only the designated primary owner account can manage administrator roles.',
        });
        return;
      }

      const { uid, email, displayName, role, active } = req.body as {
        uid?: string;
        email?: string;
        displayName?: string;
        role?: AdminRole;
        active?: boolean;
      };

      if (!uid || !/^[a-zA-Z0-9_-]{6,128}$/.test(uid)) {
        res.status(400).json({ error: 'Provide a valid Firebase user UID.' });
        return;
      }
      if (!email || !isValidEmailAddress(email)) {
        res.status(400).json({ error: 'Provide a valid administrator email.' });
        return;
      }
      if (!role || !VALID_ADMIN_ROLES.has(role)) {
        res.status(400).json({ error: 'Invalid administrator role.' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      if (!isPrimaryOwnerEmail(normalizedEmail) && role === 'super_admin') {
        res.status(400).json({
          code: 'SUPER_ADMIN_ROLE_RESTRICTED',
          error: 'Only the designated primary owner account may hold the super_admin role.',
        });
        return;
      }

      try {
        await upsertAdminAccountAdminSdk({
          uid,
          email: normalizedEmail,
          displayName: displayName || normalizedEmail.split('@')[0],
          role,
          active: active !== false,
          actor: req.adminActor!,
        });
        res.json({ ok: true, firestoreSynced: true });
      } catch (error) {
        if (error instanceof AdminValidationError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'ADMIN_SAVE_FAILED',
          message: 'Failed to save admin account.',
          context: 'admin-upsert',
          error,
        });
      }
    }
  );

  app.delete(
    '/api/admin/admins/:uid',
    requireFirebaseAdmin,
    requireRoles('super_admin'),
    async (req: AuthenticatedRequest, res) => {
      if (!req.adminActor?.isBootstrapped || !isPrimaryOwnerEmail(req.adminActor.email)) {
        res.status(403).json({
          code: 'SUPER_ADMIN_OWNERSHIP_REQUIRED',
          error: 'Only the designated primary owner account can remove administrator accounts.',
        });
        return;
      }

      const targetUid = req.params.uid;
      if (!isValidDocId(targetUid)) {
        res.status(400).json({ error: 'Invalid administrator UID.' });
        return;
      }
      try {
        await deleteAdminAccountAdminSdk(targetUid, req.adminActor!);
        res.json({ ok: true, firestoreSynced: true });
      } catch (error) {
        if (error instanceof AdminValidationError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(res, 'Preview Admin SDK IAM pending; using preview client Firestore sync.');
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'ADMIN_DELETE_FAILED',
          message: 'Failed to delete admin account.',
          context: 'admin-delete',
          error,
        });
      }
    }
  );

  // Ensure unknown /api/* routes return JSON 404 rather than falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', error: 'API endpoint not found.' });
  });

  // Final Express 4-argument JSON error middleware (handles malformed JSON, >2MB bodies, and unexpected throws without leaking internals)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;

    const errObj = err as { type?: string; status?: number; statusCode?: number };
    if (errObj?.type === 'entity.parse.failed' || (err instanceof SyntaxError && errObj?.status === 400)) {
      res.status(400).json({
        code: 'INVALID_JSON_PAYLOAD',
        error: 'Malformed JSON request body.',
      });
      return;
    }

    if (errObj?.type === 'entity.too.large' || errObj?.status === 413 || errObj?.statusCode === 413) {
      res.status(413).json({
        code: 'PAYLOAD_TOO_LARGE',
        error: 'Request payload exceeds the 2 MB limit.',
      });
      return;
    }

    logServerError(`express-unhandled:${req.method} ${req.path}`, err);
    res.status(500).json({
      code: 'INTERNAL_SERVER_ERROR',
      error: 'Unexpected server error.',
    });
  });

  // --- Vite Dev Middleware / Production Static Hosting ---

  if (process.env.DISABLE_VITE_MIDDLEWARE !== 'true') {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      const indexPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexPath)) {
        throw new Error(
          `Production startup failed: missing production build at "${indexPath}". Run "npm run build" before starting the production server.`
        );
      }
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(indexPath);
      });
    }
  }

  return app;
}

const PORT = process.env.NODE_ENV === 'production' ? Number(process.env.PORT) || 3000 : 3000;

if (process.env.SKIP_SERVER_AUTO_START !== 'true') {
  createAppServer()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(
          `CHENAB Media server listening on http://0.0.0.0:${PORT} (Firebase project: ${SERVER_FIREBASE_PROJECT_ID})`
        );
      });
    })
    .catch((error) => {
      console.error('Failed to start CHENAB Media server:', error);
      process.exit(1);
    });
}
