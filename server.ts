import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { isValidEmailAddress, validateDemoSubmission } from './src/lib/validation';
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
  archiveTicketedShowAdminSdk,
  deleteCmsEntityAdminSdk,
  deleteMediaRecordFromAdminSdk,
  deleteTicketedShowAdminSdk,
  inspectShowDependentRecordsAdminSdk,
  ShowHasDependentRecordsError,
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
  executeActiveEventsCleanup,
  planActiveEventsCleanup,
} from './src/server/activeEventsCleanup';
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
import {
  buildVerifiedPaymentSummary,
  createCashfreeTransport,
  getCashfreeConfig,
  getPublicCashfreeStatus,
  normalizeCashfreePhone,
  parseCashfreeWebhookEvent,
  verifyCashfreeWebhookSignature,
  type CashfreeApiTransport,
} from './src/server/cashfreeClient';
import {
  sendDemoReviewDecisionEmail,
  sendDemoSubmissionEmails,
  sendTicketConfirmationEmail,
} from './src/server/resendEmail';
import {
  checkInTicketById,
  listRecentCheckIns,
  lookupBookingsByPhone,
} from './src/server/gateVerification';
import {
  applyVerifiedRefundToOrder,
  finalizeVerifiedPaymentAndIssueTickets,
  generateOrderReferenceId,
  generateOrderStatusToken,
  generateQrPngBuffer,
  hashQrToken,
  releasePendingOrderInventory,
  RESERVATION_TTL_MS,
  verifyAndCheckInTicketByQr,
  verifyOrderStatusToken,
  type MinimalTicketingDb,
} from './src/server/ticketIssuance';
import {
  normalizeIdempotencyKey,
  PaymentPreparationError,
  prepareTicketOrderWithInventoryTransaction,
  type MinimalTicketingFirestore,
} from './src/server/ticketingPayments';
import type { TicketCategory } from './src/types/domain';
import type {
  AdminRole,
  AssociatedEntityType,
  CmsArtist,
  CmsEvent,
  CmsRelease,
  DemoReviewStatus,
  IssuedTicketRecord,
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

export interface AppServerOptions {
  ticketingDb?: MinimalTicketingDb;
  cashfreeTransport?: CashfreeApiTransport;
  env?: Record<string, string | undefined>;
  resendFetch?: typeof fetch;
  authVerifier?: typeof verifyFirebaseAdminToken;
}

const PUBLIC_TICKET_RATE_WINDOW_MS = 60_000;
const PUBLIC_TICKET_RATE_MAX = 25;

function createIpRateLimiter(windowMs: number, maxRequests: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 2000) {
      for (const [k, v] of hits.entries()) {
        if (v.resetAt <= now) hits.delete(k);
      }
    }
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 80);
    const entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (entry.count >= maxRequests) {
      res.status(429).json({
        code: 'RATE_LIMIT_EXCEEDED',
        error: 'Too many ticket requests. Please wait a minute and try again.',
      });
      return;
    }
    entry.count += 1;
    next();
  };
}

export async function createAppServer(options?: AppServerOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const serverEnv = options?.env ?? process.env;
  const isProd = serverEnv.NODE_ENV === 'production' || serverEnv.STRICT_ADMIN_SDK === 'true';
  const allowPreviewClientFallback = !isProd;
  const uploadLimiter = new UploadConcurrencyLimiter(MAX_CONCURRENT_UPLOADS);
  const publicTicketLimiter = createIpRateLimiter(
    PUBLIC_TICKET_RATE_WINDOW_MS,
    PUBLIC_TICKET_RATE_MAX
  );

  const ticketingDb: MinimalTicketingDb =
    options?.ticketingDb ?? (adminDb as unknown as MinimalTicketingDb);
  const verifyTokenFn = options?.authVerifier ?? verifyFirebaseAdminToken;
  const getCashfree = () => getCashfreeConfig(serverEnv);
  const getCashfreeApi = () =>
    options?.cashfreeTransport ?? createCashfreeTransport(getCashfree());

  const requireAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    const token = extractBearerToken(req);
    const verified = await verifyTokenFn(token);
    if (!verified.ok) {
      res.status(verified.status).json({
        code: verified.code,
        error: verified.error,
      });
      return;
    }
    req.adminActor = verified.actor;
    next();
  };

  async function findOrderByIdOrProviderOrderId(
    rawOrderId: string
  ): Promise<{ id: string; data: Record<string, unknown> } | null> {
    if (!rawOrderId || rawOrderId.length > 160) return null;
    if (isValidDocId(rawOrderId)) {
      const ref = ticketingDb.collection('ticketOrders').doc(rawOrderId);
      const directSnap = await ticketingDb.runTransaction((tx) => tx.get(ref));
      if (directSnap.exists) {
        return { id: directSnap.id, data: directSnap.data() ?? {} };
      }
    }
    const ordersCol = ticketingDb.collection('ticketOrders');
    if (ordersCol.where) {
      const q = ordersCol.where('providerOrderId', '==', rawOrderId);
      const snap = q.limit ? await q.limit(1).get() : await q.get();
      if (snap.docs.length > 0) {
        return { id: snap.docs[0].id, data: snap.docs[0].data() ?? {} };
      }
    }
    return null;
  }

  async function dispatchVerifiedTicketsEmail(
    issued: Awaited<ReturnType<typeof finalizeVerifiedPaymentAndIssueTickets>>
  ): Promise<'sent' | 'failed' | 'skipped'> {
    if (!issued.shouldSendEmail || issued.issuedWithTokens.length === 0) {
      return issued.alreadyProcessed ? 'skipped' : 'skipped';
    }
    try {
      const ticketsWithQr = await Promise.all(
        issued.issuedWithTokens.map(async (item) => ({
          ticketId: item.ticket.id,
          seatNumber: item.ticket.seatNumber,
          categoryName: item.ticket.categoryName,
          qrPngBuffer: await generateQrPngBuffer(item.rawQrToken),
        }))
      );
      const emailResult = await sendTicketConfirmationEmail(
        {
          toEmail: issued.attendeeEmail,
          attendeeName: issued.attendeeName,
          bookingReferenceId: issued.orderReferenceId,
          eventTitle: issued.eventTitle,
          eventDate: issued.eventDate,
          doorsOpen: issued.doorsOpen,
          venueName: issued.venueName,
          venueAddress: issued.venueAddress,
          posterImageUrl: issued.posterImage,
          totalAmountInr: issued.totalAmountInr,
          tickets: ticketsWithQr,
        },
        { env: serverEnv, fetchImpl: options?.resendFetch }
      );

      const nowIso = new Date().toISOString();
      const orderRef = ticketingDb.collection('ticketOrders').doc(issued.orderId);
      await ticketingDb.runTransaction(async (tx) => {
        tx.update(orderRef, {
          emailDeliveryStatus: emailResult.sent ? 'sent' : 'failed',
          ...(emailResult.sent
            ? { emailSentAt: nowIso }
            : { emailFailureReason: (emailResult.reason ?? 'Email delivery failed.').slice(0, 200) }),
          ...(emailResult.messageId ? { emailMessageId: emailResult.messageId } : {}),
          updatedAt: nowIso,
        });
      });
      return emailResult.sent ? 'sent' : 'failed';
    } catch (error) {
      logServerError('ticket-email-dispatch', error);
      return 'failed';
    }
  }

  async function sweepExpiredPendingOrders(): Promise<number> {
    const ordersCol = ticketingDb.collection('ticketOrders');
    if (!ordersCol.where) return 0;
    const nowMs = Date.now();
    const graceMs = 2 * 60 * 1000;
    let releasedCount = 0;

    try {
      const q = ordersCol.where('status', '==', 'pending');
      const snap = q.limit ? await q.limit(25).get() : await q.get();
      const cfg = getCashfree();
      const cashfreeApi = cfg.configured ? getCashfreeApi() : null;

      for (const docSnap of snap.docs) {
        const data = docSnap.data() ?? {};
        if (data.inventoryReleased === true) continue;
        const expiresAtRaw =
          typeof data.reservationExpiresAt === 'string' ? Date.parse(data.reservationExpiresAt) : Number.NaN;
        if (!Number.isFinite(expiresAtRaw) || nowMs < expiresAtRaw + graceMs) continue;

        const providerOrderId =
          typeof data.providerOrderId === 'string' && data.providerOrderId.trim()
            ? data.providerOrderId.trim()
            : docSnap.id;

        if (cashfreeApi) {
          try {
            const [cfOrder, cfPayments] = await Promise.all([
              cashfreeApi.getOrder(providerOrderId),
              cashfreeApi.getOrderPayments(providerOrderId),
            ]);
            const summary = buildVerifiedPaymentSummary(cfOrder, cfPayments);
            if (summary.status === 'SUCCESS') {
              const issued = await finalizeVerifiedPaymentAndIssueTickets(ticketingDb, {
                orderId: docSnap.id,
                provider: 'cashfree',
                cfPaymentId: summary.cfPaymentId,
                verifiedAmountInr: summary.amountInr,
                verifiedCurrency: summary.currency,
                verifiedStatus: 'SUCCESS',
                actorLabel: 'cashfree-expiry-reconcile',
              });
              await dispatchVerifiedTicketsEmail(issued);
              continue;
            }
          } catch {
            // If Cashfree lookup fails, still proceed to release only well-past-expiry unconfirmed reservations
          }
        }

        const releaseRes = await releasePendingOrderInventory(ticketingDb, {
          orderId: docSnap.id,
          reason: 'Booking reservation expired before payment completion.',
          actorLabel: 'reservation-expiry-sweep',
        });
        if (releaseRes.released) releasedCount += 1;
      }
    } catch (error) {
      logServerError('sweep-expired-orders', error);
    }

    return releasedCount;
  }

  // Enforce strict CORS origin allowlisting before body parsing so disallowed origins
  // cannot trigger JSON parsing or 2 MB payload buffering.
  app.use(
    '/api',
    createCorsMiddleware({
      isProd,
      extraOriginsEnv: serverEnv.CORS_ALLOWED_ORIGINS,
      serviceOriginEnv: serverEnv.RENDER_EXTERNAL_URL,
    })
  );

  // IMPORTANT: Cashfree webhook MUST be mounted BEFORE express.json() so the exact
  // raw request bytes are preserved for HMAC-SHA256 Base64 signature verification.
  app.post(
    '/api/payments/cashfree/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const cfg = getCashfree();
      if (!cfg.configured || !cfg.webhookSecret) {
        res.status(503).json({
          code: 'CASHFREE_WEBHOOK_NOT_CONFIGURED',
          error: 'Cashfree webhook verification secret is not configured.',
        });
        return;
      }

      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : typeof req.body === 'string'
          ? Buffer.from(req.body, 'utf8')
          : Buffer.alloc(0);

      if (rawBody.length === 0) {
        res.status(400).json({ code: 'EMPTY_WEBHOOK_BODY', error: 'Webhook body is empty.' });
        return;
      }

      const timestamp = req.header('x-webhook-timestamp');
      const signature = req.header('x-webhook-signature');

      const validSig = verifyCashfreeWebhookSignature({
        rawBody,
        timestamp,
        signature,
        secret: cfg.webhookSecret,
      });

      if (!validSig) {
        res.status(401).json({
          code: 'INVALID_WEBHOOK_SIGNATURE',
          error: 'Webhook signature verification failed.',
        });
        return;
      }

      try {
        const event = parseCashfreeWebhookEvent(rawBody);
        const orderMatch = await findOrderByIdOrProviderOrderId(event.orderId);
        if (!orderMatch) {
          res.status(200).json({ ok: true, ignored: true, reason: 'ORDER_NOT_FOUND' });
          return;
        }

        const providerOrderId =
          typeof orderMatch.data.providerOrderId === 'string' && orderMatch.data.providerOrderId
            ? orderMatch.data.providerOrderId
            : event.orderId;
        const cashfreeApi = getCashfreeApi();

        if (event.eventType === 'PAYMENT_SUCCESS_WEBHOOK') {
          const [cfOrder, cfPayments] = await Promise.all([
            cashfreeApi.getOrder(providerOrderId),
            cashfreeApi.getOrderPayments(providerOrderId),
          ]);
          const verified = buildVerifiedPaymentSummary(cfOrder, cfPayments);
          if (verified.status !== 'SUCCESS') {
            res.status(200).json({ ok: true, verifiedStatus: verified.status, issued: false });
            return;
          }

          const issued = await finalizeVerifiedPaymentAndIssueTickets(ticketingDb, {
            orderId: orderMatch.id,
            provider: 'cashfree',
            cfPaymentId: verified.cfPaymentId || event.cfPaymentId,
            verifiedAmountInr: verified.amountInr,
            verifiedCurrency: verified.currency,
            verifiedStatus: 'SUCCESS',
            actorLabel: 'cashfree-webhook',
          });
          await dispatchVerifiedTicketsEmail(issued);

          res.status(200).json({
            ok: true,
            duplicate: issued.alreadyProcessed,
            orderId: issued.orderId,
            ticketCount: issued.ticketIds.length,
          });
          return;
        }

        if (
          event.eventType === 'PAYMENT_FAILED_WEBHOOK' ||
          event.eventType === 'PAYMENT_USER_DROPPED_WEBHOOK'
        ) {
          const releaseRes = await releasePendingOrderInventory(ticketingDb, {
            orderId: orderMatch.id,
            reason: event.paymentMessage || event.eventType,
            cfPaymentId: event.cfPaymentId,
            actorLabel: 'cashfree-webhook',
          });
          res.status(200).json({
            ok: true,
            released: releaseRes.released,
            status: releaseRes.status,
          });
          return;
        }

        if (event.eventType === 'REFUND_STATUS_WEBHOOK' && event.refundId) {
          const cfRefund = await cashfreeApi.getRefund(providerOrderId, event.refundId);
          const txDocId = String(orderMatch.data.paymentTransactionId ?? `pay_${orderMatch.id.slice(4)}`);
          const refundRes = await applyVerifiedRefundToOrder(ticketingDb, {
            orderId: orderMatch.id,
            transactionId: txDocId,
            refundId: cfRefund.refund_id || event.refundId,
            refundStatus: cfRefund.refund_status,
            refundAmountInr: Number(cfRefund.refund_amount ?? event.refundAmountInr ?? 0),
            refundReason: cfRefund.refund_note,
            actorEmail: 'cashfree-webhook@chenabmedia.in',
            actorUid: 'system',
            actorRole: 'system',
          });
          res.status(200).json({
            ok: true,
            refundApplied: true,
            ...refundRes,
          });
          return;
        }

        res.status(200).json({ ok: true, ignored: true, eventType: event.eventType });
      } catch (error) {
        if (error instanceof PaymentPreparationError) {
          res.status(error.statusCode >= 500 ? 500 : 200).json({
            ok: false,
            code: error.code,
            error: error.message,
          });
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'CASHFREE_WEBHOOK_ERROR',
          message: 'Failed to process Cashfree webhook event.',
          context: 'cashfree-webhook',
          error,
        });
      }
    }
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

  // --- Public Cashfree Ticketing Checkout & Server-Side Verification Endpoints ---

  app.get('/api/tickets/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getPublicCashfreeStatus(serverEnv));
  });

  app.post('/api/tickets/create-order', publicTicketLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getCashfree();
    if (!cfg.enabled) {
      res.status(503).json({
        code: 'CHECKOUT_DISABLED',
        error:
          cfg.reason ||
          'Online ticket checkout is currently disabled pending Cashfree activation.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
    const categoryId = typeof body.categoryId === 'string' ? body.categoryId.trim() : '';
    const quantity = Number(body.quantity);
    const attendeeName = typeof body.attendeeName === 'string' ? body.attendeeName.trim() : '';
    const attendeeEmail = typeof body.attendeeEmail === 'string' ? body.attendeeEmail.trim().toLowerCase() : '';
    const attendeePhone = typeof body.attendeePhone === 'string' ? body.attendeePhone.trim() : '';
    const rawIdemKey =
      (typeof req.header('idempotency-key') === 'string' ? req.header('idempotency-key') : undefined) ||
      (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '');

    if (!isValidDocId(eventId) || !isValidDocId(categoryId)) {
      res.status(400).json({ code: 'INVALID_EVENT_OR_CATEGORY', error: 'Invalid event or ticket category.' });
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      res.status(400).json({ code: 'INVALID_TICKET_QUANTITY', error: 'Ticket quantity must be a whole number between 1 and 20.' });
      return;
    }
    if (attendeeName.length < 2 || attendeeName.length > 100 || !isValidEmailAddress(attendeeEmail)) {
      res.status(400).json({ code: 'INVALID_ATTENDEE_DETAILS', error: 'Provide a valid full name and email address.' });
      return;
    }

    let normalizedPhone: string;
    let idempotencyKey: string;
    try {
      normalizedPhone = normalizeCashfreePhone(attendeePhone);
      idempotencyKey = normalizeIdempotencyKey(rawIdemKey || '');
    } catch (error) {
      if (error instanceof PaymentPreparationError) {
        res.status(error.statusCode).json({ code: error.code, error: error.message });
        return;
      }
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Invalid phone number or idempotency key.' });
      return;
    }

    // Reclaim abandoned reservations before validating inventory
    await sweepExpiredPendingOrders();

    const orderReferenceId = generateOrderReferenceId();
    let prepared: Awaited<ReturnType<typeof prepareTicketOrderWithInventoryTransaction>>;
    try {
      prepared = await prepareTicketOrderWithInventoryTransaction(
        ticketingDb as unknown as MinimalTicketingFirestore,
        {
          orderId: orderReferenceId,
          orderReferenceId,
          transactionId: '',
          idempotencyKey,
          eventId,
          categoryId,
          quantity,
          attendeeName,
          attendeeEmail,
          attendeePhone: normalizedPhone,
          provider: 'cashfree',
        }
      );
    } catch (error) {
      if (error instanceof PaymentPreparationError) {
        res.status(error.statusCode).json({ code: error.code, error: error.message });
        return;
      }
      sendSafeErrorResponse(res, {
        status: 500,
        code: 'TICKET_ORDER_PREPARE_FAILED',
        message: 'Failed to reserve tickets for checkout.',
        context: 'tickets-create-order-prepare',
        error,
      });
      return;
    }

    const orderRef = ticketingDb.collection('ticketOrders').doc(prepared.orderId);
    const txRef = ticketingDb.collection('paymentTransactions').doc(prepared.transactionId);

    // Handle idempotent replay: return active session or already-confirmed status safely
    if (prepared.idempotentReplay) {
      const existingSnap = await ticketingDb.runTransaction((tx) => tx.get(orderRef));
      const existing = existingSnap.data() ?? {};
      const statusToken = generateOrderStatusToken();
      const accessTokenHash = hashQrToken(statusToken);
      const existingSession =
        typeof existing.paymentSessionId === 'string' ? existing.paymentSessionId : '';
      const existingExpires =
        typeof existing.reservationExpiresAt === 'string' ? existing.reservationExpiresAt : '';
      const isActivePending =
        existing.status === 'pending' &&
        Boolean(existingSession) &&
        (!existingExpires || Date.parse(existingExpires) > Date.now());

      if (isActivePending) {
        await ticketingDb.runTransaction(async (tx) => {
          tx.update(orderRef, { accessTokenHash, updatedAt: new Date().toISOString() });
        });
        res.status(200).json({
          ok: true,
          idempotentReplay: true,
          orderId: prepared.orderId,
          referenceId: String(existing.referenceId ?? prepared.orderId),
          paymentSessionId: existingSession,
          environment: cfg.environment,
          unitPriceInr: prepared.unitPriceInr,
          subtotalInr: prepared.subtotalInr,
          convenienceFeeEnabled: prepared.convenienceFeeEnabled,
          convenienceFeeType: prepared.convenienceFeeType,
          convenienceFeeApplication: prepared.convenienceFeeApplication,
          convenienceFeeValue: prepared.convenienceFeeValue,
          convenienceFeeInr: prepared.convenienceFeeInr,
          amountInr: prepared.totalAmountInr,
          amountPaise: prepared.amountSubunitsPaise,
          currency: 'INR',
          reservationExpiresAt: existingExpires || new Date(Date.now() + RESERVATION_TTL_MS).toISOString(),
          statusToken,
        });
        return;
      }

      if (existing.status === 'confirmed' || existing.status === 'checked_in') {
        res.status(409).json({
          code: 'ORDER_ALREADY_PAID',
          error: 'This booking has already been paid and confirmed.',
          orderId: prepared.orderId,
          referenceId: String(existing.referenceId ?? prepared.orderId),
        });
        return;
      }
    }

    const reservationExpiresAt = new Date(Date.now() + RESERVATION_TTL_MS).toISOString();
    const statusToken = generateOrderStatusToken();
    const accessTokenHash = hashQrToken(statusToken);
    const cfOrderId = prepared.idempotentReplay
      ? `${prepared.orderId}_r${Date.now().toString(36).slice(-4)}`
      : prepared.orderId;

    const notifyUrl = cfg.webhookUrlBase
      ? `${cfg.webhookUrlBase}/api/payments/cashfree/webhook`
      : undefined;
    const returnUrl = `${cfg.returnUrlBase}/ticket/status?order_id=${encodeURIComponent(prepared.orderId)}`;
    const customerId = `cust_${hashQrToken(attendeeEmail).slice(0, 20)}`;

    try {
      const cfOrder = await getCashfreeApi().createOrder({
        orderId: cfOrderId,
        amountInr: prepared.totalAmountInr,
        currency: 'INR',
        customerId,
        customerName: attendeeName,
        customerEmail: attendeeEmail,
        customerPhone: normalizedPhone,
        returnUrl,
        ...(notifyUrl ? { notifyUrl } : {}),
        orderExpiryTime: reservationExpiresAt,
        orderNote: `CHENAB Media ticket booking ${orderReferenceId}`,
      });

      if (!cfOrder.payment_session_id) {
        throw new PaymentPreparationError(
          'CASHFREE_SESSION_MISSING',
          'Cashfree did not return a payment session ID.',
          502
        );
      }

      const nowIso = new Date().toISOString();
      await ticketingDb.runTransaction(async (tx) => {
        tx.update(orderRef, {
          providerOrderId: cfOrder.order_id || cfOrderId,
          cfOrderId: cfOrder.cf_order_id !== undefined ? String(cfOrder.cf_order_id) : '',
          paymentSessionId: cfOrder.payment_session_id,
          reservationExpiresAt: cfOrder.order_expiry_time || reservationExpiresAt,
          accessTokenHash,
          inventoryReleased: false,
          retryCount: 0,
          updatedAt: nowIso,
        });
        tx.update(txRef, {
          provider: 'cashfree',
          providerOrderId: cfOrder.order_id || cfOrderId,
          cfOrderId: cfOrder.cf_order_id !== undefined ? String(cfOrder.cf_order_id) : '',
          updatedAt: nowIso,
        });
      });

      res.status(201).json({
        ok: true,
        idempotentReplay: false,
        orderId: prepared.orderId,
        referenceId: orderReferenceId,
        paymentSessionId: cfOrder.payment_session_id,
        environment: cfg.environment,
        unitPriceInr: prepared.unitPriceInr,
        subtotalInr: prepared.subtotalInr,
        convenienceFeeEnabled: prepared.convenienceFeeEnabled,
        convenienceFeeType: prepared.convenienceFeeType,
        convenienceFeeApplication: prepared.convenienceFeeApplication,
        convenienceFeeValue: prepared.convenienceFeeValue,
        convenienceFeeInr: prepared.convenienceFeeInr,
        amountInr: prepared.totalAmountInr,
        amountPaise: prepared.amountSubunitsPaise,
        currency: 'INR',
        reservationExpiresAt: cfOrder.order_expiry_time || reservationExpiresAt,
        statusToken,
      });
    } catch (error) {
      // Release reserved inventory if Cashfree order creation fails so seats are never stranded
      if (!prepared.idempotentReplay) {
        try {
          await releasePendingOrderInventory(ticketingDb, {
            orderId: prepared.orderId,
            reason: 'Cashfree order creation failed.',
            actorLabel: 'cashfree-create-order-rollback',
          });
        } catch (rollbackErr) {
          logServerError('tickets-create-order-rollback', rollbackErr);
        }
      }

      if (error instanceof PaymentPreparationError) {
        res.status(error.statusCode).json({ code: error.code, error: error.message });
        return;
      }
      sendSafeErrorResponse(res, {
        status: 502,
        code: 'CASHFREE_ORDER_FAILED',
        message: 'Unable to initialize Cashfree payment session.',
        context: 'tickets-create-order-cashfree',
        error,
      });
    }
  });

  app.post('/api/tickets/verify-order', publicTicketLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const statusToken = typeof req.body?.statusToken === 'string' ? req.body.statusToken.trim() : '';

    if (!isValidDocId(orderId)) {
      res.status(400).json({ code: 'INVALID_ORDER_ID', error: 'Invalid booking order ID.' });
      return;
    }

    try {
      const orderRef = ticketingDb.collection('ticketOrders').doc(orderId);
      const orderSnap = await ticketingDb.runTransaction((tx) => tx.get(orderRef));
      if (!orderSnap.exists) {
        res.status(404).json({ code: 'ORDER_NOT_FOUND', error: 'Booking order not found.' });
        return;
      }

      const orderData = orderSnap.data() ?? {};
      if (!verifyOrderStatusToken(statusToken, typeof orderData.accessTokenHash === 'string' ? orderData.accessTokenHash : undefined)) {
        res.status(403).json({
          code: 'UNAUTHORIZED_ORDER_ACCESS',
          error: 'Valid booking verification token is required to view this booking status.',
        });
        return;
      }

      const currentStatus = String(orderData.status ?? 'pending') as TicketOrderStatus;
      let emailDeliveryStatus =
        typeof orderData.emailDeliveryStatus === 'string' ? orderData.emailDeliveryStatus : undefined;
      let ticketIds = Array.isArray(orderData.ticketIds) ? (orderData.ticketIds as string[]) : [];
      let failureReason =
        typeof orderData.failureReason === 'string' ? orderData.failureReason : undefined;
      let finalStatus: TicketOrderStatus = currentStatus;

      const cfg = getCashfree();
      if (
        cfg.configured &&
        (currentStatus === 'pending' || currentStatus === 'cancelled')
      ) {
        const providerOrderId =
          typeof orderData.providerOrderId === 'string' && orderData.providerOrderId.trim()
            ? orderData.providerOrderId.trim()
            : orderId;

        const cashfreeApi = getCashfreeApi();
        const [cfOrder, cfPayments] = await Promise.all([
          cashfreeApi.getOrder(providerOrderId),
          cashfreeApi.getOrderPayments(providerOrderId),
        ]);
        const verified = buildVerifiedPaymentSummary(cfOrder, cfPayments);

        if (verified.status === 'SUCCESS') {
          const issued = await finalizeVerifiedPaymentAndIssueTickets(ticketingDb, {
            orderId,
            provider: 'cashfree',
            cfPaymentId: verified.cfPaymentId,
            verifiedAmountInr: verified.amountInr,
            verifiedCurrency: verified.currency,
            verifiedStatus: 'SUCCESS',
            actorLabel: 'cashfree-verify-order',
          });
          const mailState = await dispatchVerifiedTicketsEmail(issued);
          finalStatus = 'confirmed';
          ticketIds = issued.ticketIds;
          failureReason = undefined;
          if (mailState === 'sent' || mailState === 'failed') {
            emailDeliveryStatus = mailState;
          }
        } else if (verified.status === 'FAILED' && currentStatus === 'pending') {
          const releaseRes = await releasePendingOrderInventory(ticketingDb, {
            orderId,
            reason: verified.message || 'Payment failed or was abandoned.',
            cfPaymentId: verified.cfPaymentId,
            actorLabel: 'cashfree-verify-order',
          });
          finalStatus = releaseRes.status;
          failureReason = verified.message || 'Payment failed or was abandoned.';
        }
      }

      const canRetry =
        cfg.enabled &&
        (finalStatus === 'pending' || finalStatus === 'cancelled');

      res.json({
        ok: true,
        orderId,
        referenceId: String(orderData.referenceId ?? orderId),
        status: finalStatus,
        paymentStatus:
          finalStatus === 'confirmed' || finalStatus === 'checked_in'
            ? 'captured'
            : finalStatus === 'refunded'
              ? 'refunded'
              : finalStatus === 'cancelled'
                ? 'failed'
                : 'pending',
        eventTitle: String(orderData.eventTitle ?? ''),
        categoryName: String(orderData.categoryName ?? ''),
        quantity: Number(orderData.quantity ?? 1),
        unitPriceInr: Number(orderData.unitPriceInr ?? 0),
        subtotalInr:
          typeof orderData.subtotalInr === 'number'
            ? orderData.subtotalInr
            : Number(orderData.totalAmountInr ?? 0),
        convenienceFeeEnabled: Boolean(orderData.convenienceFeeEnabled ?? false),
        convenienceFeeType:
          orderData.convenienceFeeType === 'percentage' ? 'percentage' : 'fixed',
        convenienceFeeApplication:
          orderData.convenienceFeeApplication === 'per_booking' ? 'per_booking' : 'per_ticket',
        convenienceFeeValue: Number(orderData.convenienceFeeValue ?? 0),
        convenienceFeeInr: Number(orderData.convenienceFeeInr ?? 0),
        totalAmountInr: Number(orderData.totalAmountInr ?? 0),
        totalAmountPaise:
          typeof orderData.totalAmountPaise === 'number'
            ? orderData.totalAmountPaise
            : Math.round(Number(orderData.totalAmountInr ?? 0) * 100),
        currency: 'INR',
        attendeeName: String(orderData.attendeeName ?? ''),
        attendeeEmail: String(orderData.attendeeEmail ?? ''),
        ticketIds: finalStatus === 'confirmed' || finalStatus === 'checked_in' ? ticketIds : [],
        emailDeliveryStatus,
        failureReason,
        reservationExpiresAt:
          typeof orderData.reservationExpiresAt === 'string'
            ? orderData.reservationExpiresAt
            : undefined,
        environment: cfg.environment,
        canRetry,
      });
    } catch (error) {
      if (error instanceof PaymentPreparationError) {
        res.status(error.statusCode).json({ code: error.code, error: error.message });
        return;
      }
      sendSafeErrorResponse(res, {
        status: 502,
        code: 'TICKET_VERIFY_FAILED',
        message: 'Unable to verify payment status with Cashfree right now.',
        context: 'tickets-verify-order',
        error,
      });
    }
  });

  app.post('/api/tickets/retry-order', publicTicketLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getCashfree();
    if (!cfg.enabled) {
      res.status(503).json({
        code: 'CHECKOUT_DISABLED',
        error: 'Online ticket checkout is currently disabled.',
      });
      return;
    }

    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const statusToken = typeof req.body?.statusToken === 'string' ? req.body.statusToken.trim() : '';

    if (!isValidDocId(orderId)) {
      res.status(400).json({ code: 'INVALID_ORDER_ID', error: 'Invalid booking order ID.' });
      return;
    }

    try {
      const orderRef = ticketingDb.collection('ticketOrders').doc(orderId);
      const orderSnap = await ticketingDb.runTransaction((tx) => tx.get(orderRef));
      if (!orderSnap.exists) {
        res.status(404).json({ code: 'ORDER_NOT_FOUND', error: 'Booking order not found.' });
        return;
      }

      const orderData = orderSnap.data() ?? {};
      if (!verifyOrderStatusToken(statusToken, typeof orderData.accessTokenHash === 'string' ? orderData.accessTokenHash : undefined)) {
        res.status(403).json({
          code: 'UNAUTHORIZED_ORDER_ACCESS',
          error: 'Valid booking verification token is required to retry payment.',
        });
        return;
      }

      const currentStatus = String(orderData.status ?? 'pending') as TicketOrderStatus;
      if (currentStatus === 'refunded') {
        res.status(409).json({ code: 'ORDER_REFUNDED', error: 'This booking has been refunded.' });
        return;
      }
      if (currentStatus === 'confirmed' || currentStatus === 'checked_in') {
        res.status(409).json({
          code: 'ORDER_ALREADY_PAID',
          error: 'This booking is already confirmed. Check your booking status or email.',
        });
        return;
      }

      const existingProviderOrderId =
        typeof orderData.providerOrderId === 'string' && orderData.providerOrderId.trim()
          ? orderData.providerOrderId.trim()
          : orderId;
      const cashfreeApi = getCashfreeApi();

      // Safety check: NEVER create a retry session if the previous Cashfree order already succeeded!
      try {
        const [cfOrder, cfPayments] = await Promise.all([
          cashfreeApi.getOrder(existingProviderOrderId),
          cashfreeApi.getOrderPayments(existingProviderOrderId),
        ]);
        const verified = buildVerifiedPaymentSummary(cfOrder, cfPayments);
        if (verified.status === 'SUCCESS') {
          const issued = await finalizeVerifiedPaymentAndIssueTickets(ticketingDb, {
            orderId,
            provider: 'cashfree',
            cfPaymentId: verified.cfPaymentId,
            verifiedAmountInr: verified.amountInr,
            verifiedCurrency: verified.currency,
            verifiedStatus: 'SUCCESS',
            actorLabel: 'cashfree-retry-guard',
          });
          await dispatchVerifiedTicketsEmail(issued);
          res.status(409).json({
            code: 'ORDER_ALREADY_PAID',
            error: 'Your previous payment succeeded and your tickets have been issued.',
            orderId,
            ticketIds: issued.ticketIds,
          });
          return;
        }
        // If existing session is still active/unexpired, reuse it without creating a duplicate session
        if (
          currentStatus === 'pending' &&
          cfOrder.order_status?.toUpperCase() === 'ACTIVE' &&
          typeof orderData.paymentSessionId === 'string' &&
          orderData.paymentSessionId &&
          typeof orderData.reservationExpiresAt === 'string' &&
          Date.parse(orderData.reservationExpiresAt) > Date.now()
        ) {
          res.json({
            ok: true,
            reusedSession: true,
            orderId,
            referenceId: String(orderData.referenceId ?? orderId),
            paymentSessionId: orderData.paymentSessionId,
            environment: cfg.environment,
            amountInr: Number(orderData.totalAmountInr ?? 0),
            currency: 'INR',
            reservationExpiresAt: orderData.reservationExpiresAt,
          });
          return;
        }
      } catch {
        // Proceed to create a new Cashfree attempt for the SAME booking record
      }

      const nextRetryCount = Number(orderData.retryCount ?? 0) + 1;
      const quantity = Math.max(1, Math.floor(Number(orderData.quantity ?? 1)));
      const categoryId = String(orderData.categoryId ?? '');
      const eventId = String(orderData.eventId ?? '');
      const nowIso = new Date().toISOString();
      const txDocId = String(orderData.paymentTransactionId ?? `pay_${orderId.slice(4)}`);
      const txRef = ticketingDb.collection('paymentTransactions').doc(txDocId);

      // Re-reserve inventory atomically if it was released when the prior attempt failed/expired
      let reReserved = false;
      await ticketingDb.runTransaction(async (tx) => {
        const freshOrderSnap = await tx.get(orderRef);
        const freshOrder = freshOrderSnap.data() ?? {};
        if (freshOrder.inventoryReleased === true) {
          const siteRef = ticketingDb.collection('sitePages').doc('published');
          const siteSnap = await tx.get(siteRef);
          const siteData = siteSnap.exists ? (siteSnap.data() ?? {}) : {};
          const ticketedEvent = (siteData.ticketedEvent ?? undefined) as
            | { id?: string; categories?: TicketCategory[] }
            | undefined;
          if (!ticketedEvent || ticketedEvent.id !== eventId || !Array.isArray(ticketedEvent.categories)) {
            throw new PaymentPreparationError('TICKETED_EVENT_NOT_FOUND', 'This event is no longer available.', 404);
          }
          const targetCat = ticketedEvent.categories.find((c) => c.id === categoryId);
          if (!targetCat || targetCat.availableQuantity < quantity) {
            throw new PaymentPreparationError(
              'INSUFFICIENT_TICKET_INVENTORY',
              'Sorry, these tickets are no longer available for retry.',
              409
            );
          }
          tx.update(siteRef, {
            ticketedEvent: {
              ...ticketedEvent,
              categories: ticketedEvent.categories.map((c) =>
                c.id === categoryId
                  ? { ...c, availableQuantity: c.availableQuantity - quantity }
                  : c
              ),
            },
            updatedAt: nowIso,
          });
          reReserved = true;
        }
      });

      const retryCfOrderId = `${orderId}_r${nextRetryCount}`;
      const reservationExpiresAt = new Date(Date.now() + RESERVATION_TTL_MS).toISOString();
      const notifyUrl = cfg.webhookUrlBase
        ? `${cfg.webhookUrlBase}/api/payments/cashfree/webhook`
        : undefined;
      const returnUrl = `${cfg.returnUrlBase}/ticket/status?order_id=${encodeURIComponent(orderId)}`;
      const attendeeEmail = String(orderData.attendeeEmail ?? '');
      const attendeeName = String(orderData.attendeeName ?? '');
      const attendeePhone = String(orderData.attendeePhone ?? '');
      const totalAmountInr = Number(orderData.totalAmountInr ?? 0);

      try {
        const cfOrder = await cashfreeApi.createOrder({
          orderId: retryCfOrderId,
          amountInr: totalAmountInr,
          currency: 'INR',
          customerId: `cust_${hashQrToken(attendeeEmail).slice(0, 20)}`,
          customerName: attendeeName,
          customerEmail: attendeeEmail,
          customerPhone: attendeePhone,
          returnUrl,
          ...(notifyUrl ? { notifyUrl } : {}),
          orderExpiryTime: reservationExpiresAt,
          orderNote: `CHENAB Media retry #${nextRetryCount} for ${String(orderData.referenceId ?? orderId)}`,
        });

        if (!cfOrder.payment_session_id) {
          throw new PaymentPreparationError(
            'CASHFREE_SESSION_MISSING',
            'Cashfree did not return a payment session ID for retry.',
            502
          );
        }

        await ticketingDb.runTransaction(async (tx) => {
          tx.update(orderRef, {
            status: 'pending' satisfies TicketOrderStatus,
            paymentStatus: 'pending' satisfies PaymentTransactionStatus,
            providerOrderId: cfOrder.order_id || retryCfOrderId,
            cfOrderId: cfOrder.cf_order_id !== undefined ? String(cfOrder.cf_order_id) : '',
            paymentSessionId: cfOrder.payment_session_id,
            reservationExpiresAt: cfOrder.order_expiry_time || reservationExpiresAt,
            inventoryReleased: false,
            retryCount: nextRetryCount,
            failureReason: '',
            updatedAt: nowIso,
          });
          tx.update(txRef, {
            provider: 'cashfree',
            providerOrderId: cfOrder.order_id || retryCfOrderId,
            status: 'pending' satisfies PaymentTransactionStatus,
            reconciliationStatus: 'unreconciled',
            failureReason: '',
            updatedAt: nowIso,
          });
        });

        res.json({
          ok: true,
          reusedSession: false,
          orderId,
          referenceId: String(orderData.referenceId ?? orderId),
          paymentSessionId: cfOrder.payment_session_id,
          environment: cfg.environment,
          amountInr: totalAmountInr,
          currency: 'INR',
          reservationExpiresAt: cfOrder.order_expiry_time || reservationExpiresAt,
        });
      } catch (cfError) {
        if (reReserved) {
          await releasePendingOrderInventory(ticketingDb, {
            orderId,
            reason: 'Cashfree retry session creation failed.',
            actorLabel: 'cashfree-retry-rollback',
          });
        }
        throw cfError;
      }
    } catch (error) {
      if (error instanceof PaymentPreparationError) {
        res.status(error.statusCode).json({ code: error.code, error: error.message });
        return;
      }
      sendSafeErrorResponse(res, {
        status: 502,
        code: 'TICKET_RETRY_FAILED',
        message: 'Unable to start a payment retry right now.',
        context: 'tickets-retry-order',
        error,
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

  app.get(
    '/api/admin/cms/show/dependencies',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const showId = typeof req.query.showId === 'string' ? req.query.showId.trim() : '';
      if (showId && !isValidDocId(showId)) {
        res.status(400).json({ error: 'Invalid show ID.' });
        return;
      }
      try {
        const dependencies = await inspectShowDependentRecordsAdminSdk({ showId });
        res.json({ ok: true, showId, dependencies });
      } catch (error) {
        if (isPermissionDeniedError(error)) {
          sendAdminSdkIamError(
            res,
            'Preview Admin SDK IAM pending; using preview client Firestore sync.'
          );
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'CMS_SHOW_DEPENDENCY_CHECK_FAILED',
          message: 'Failed to inspect show ticket and payment dependencies.',
          context: 'cms-show-dependencies',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/cms/show/archive',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await archiveTicketedShowAdminSdk({
          actor: req.adminActor!,
        });
        res.json({
          ok: true,
          archived: true,
          ticketedEvent: result.ticketedEvent,
          previousTitle: result.previousTitle,
          firestoreSynced: true,
        });
      } catch (error) {
        if (error instanceof MediaForbiddenError) {
          res.status(error.status).json({ code: error.code, error: error.message });
          return;
        }
        if (error instanceof Error && error.message === 'SHOW_NOT_FOUND') {
          res.status(404).json({ error: 'No active show found to archive.' });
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
          code: 'CMS_SHOW_ARCHIVE_FAILED',
          message: 'Failed to archive show.',
          context: 'cms-show-archive',
          error,
        });
      }
    }
  );

  app.delete('/api/admin/cms/show', requireFirebaseAdmin, async (req: AuthenticatedRequest, res) => {
    if (req.adminActor!.role === 'editor') {
      res.status(403).json({
        error: 'Editors are not permitted to delete live show details.',
      });
      return;
    }

    try {
      const result = await deleteTicketedShowAdminSdk({
        actor: req.adminActor!,
      });
      res.json({
        ok: true,
        deleted: true,
        ticketedEvent: result.ticketedEvent,
        previousTitle: result.previousTitle,
        firestoreSynced: true,
      });
    } catch (error) {
      if (error instanceof ShowHasDependentRecordsError) {
        res.status(error.status).json({
          ok: false,
          code: error.code,
          error: error.message,
          dependencies: error.dependencies,
        });
        return;
      }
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
        code: 'CMS_SHOW_DELETE_FAILED',
        message: 'Failed to delete live show details.',
        context: 'cms-show-delete',
        error,
      });
    }
  });

  app.post(
    '/api/admin/cms/events/cleanup/preview',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const includeDrafts = req.body?.includeDrafts === true;
      try {
        const plan = await planActiveEventsCleanup({ includeDrafts });
        res.json({
          ok: true,
          projectId: SERVER_FIREBASE_PROJECT_ID,
          databaseId: SERVER_FIRESTORE_DATABASE_ID,
          plan,
        });
      } catch (error) {
        if (isPermissionDeniedError(error)) {
          res.status(503).json({
            ok: false,
            code: 'ADMIN_SDK_IAM_REQUIRED',
            error: `Server-side Firebase Admin SDK does not have Firestore IAM access on ${SERVER_FIREBASE_PROJECT_ID} to preview active events cleanup.`,
          });
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'EVENTS_CLEANUP_PREVIEW_FAILED',
          message: 'Failed to preview active events and shows cleanup.',
          context: 'events-cleanup-preview',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/cms/events/cleanup/apply',
    requireFirebaseAdmin,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      if (req.body?.confirmed !== true) {
        res.status(400).json({
          ok: false,
          code: 'CLEANUP_CONFIRMATION_REQUIRED',
          error: 'Explicit confirmation is required before running active events & shows cleanup.',
        });
        return;
      }

      const requestedProjectId =
        typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
      if (!requestedProjectId || requestedProjectId !== SERVER_FIREBASE_PROJECT_ID) {
        res.status(400).json({
          ok: false,
          code: 'CLEANUP_PROJECT_MISMATCH',
          error: `Cleanup target must explicitly match Firebase project "${SERVER_FIREBASE_PROJECT_ID}".`,
        });
        return;
      }

      const includeDrafts = req.body?.includeDrafts === true;
      try {
        // Recompute the plan server-side so stale/modified client payloads can never delete protected records.
        const freshPlan = await planActiveEventsCleanup({ includeDrafts });
        const result = await executeActiveEventsCleanup({
          plan: freshPlan,
          actor: req.adminActor!,
          apply: true,
          expectedProjectId: SERVER_FIREBASE_PROJECT_ID,
        });
        res.json({
          ok: true,
          ...result,
        });
      } catch (error) {
        if (error instanceof AdminValidationError || error instanceof MediaForbiddenError) {
          res.status(error.status).json({
            ok: false,
            code: error.code,
            error: error.message,
          });
          return;
        }
        if (isPermissionDeniedError(error)) {
          res.status(503).json({
            ok: false,
            code: 'ADMIN_SDK_IAM_REQUIRED',
            error: `Server-side Firebase Admin SDK does not have Firestore IAM access on ${SERVER_FIREBASE_PROJECT_ID} to execute active events cleanup.`,
          });
          return;
        }
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'EVENTS_CLEANUP_APPLY_FAILED',
          message: 'Failed to execute active events and shows cleanup.',
          context: 'events-cleanup-apply',
          error,
        });
      }
    }
  );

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
          if (error instanceof ShowHasDependentRecordsError) {
            res.status(error.status).json({
              ok: false,
              code: error.code,
              error: error.message,
              dependencies: error.dependencies,
            });
            return;
          }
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

  const demoSubmitTimestamps = new Map<string, number[]>();
  const DEMO_SUBMIT_WINDOW_MS = 15 * 60 * 1000;
  const DEMO_SUBMIT_MAX_PER_WINDOW = 8;

  app.post('/api/demos/submit', async (req, res) => {
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 80);
    const now = Date.now();
    const recent = (demoSubmitTimestamps.get(ip) ?? []).filter(
      (ts) => now - ts < DEMO_SUBMIT_WINDOW_MS
    );
    if (recent.length >= DEMO_SUBMIT_MAX_PER_WINDOW) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Too many demo submissions from this connection. Please wait a few minutes and try again.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = {
      artistName: typeof body.artistName === 'string' ? body.artistName.trim() : '',
      email: typeof body.email === 'string' ? body.email.trim() : '',
      location: typeof body.location === 'string' ? body.location.trim() : '',
      projectTitle: typeof body.projectTitle === 'string' ? body.projectTitle.trim() : '',
      streamingLink: typeof body.streamingLink === 'string' ? body.streamingLink.trim() : '',
      genreOrStyle: typeof body.genreOrStyle === 'string' ? body.genreOrStyle.trim() : '',
      notes: typeof body.notes === 'string' ? body.notes.trim() : '',
      rightsConfirmed: body.rightsConfirmed === true,
    };

    const validationErrors = validateDemoSubmission(input);
    if (Object.keys(validationErrors).length > 0) {
      res.status(400).json({
        ok: false,
        code: 'VALIDATION_FAILED',
        error: Object.values(validationErrors)[0] || 'Invalid demo submission.',
        errors: validationErrors,
      });
      return;
    }

    const rawRef =
      typeof body.referenceId === 'string' && /^CHN-DEMO-[A-Z0-9-]+$/i.test(body.referenceId.trim())
        ? body.referenceId.trim().toUpperCase().slice(0, 48)
        : `CHN-DEMO-${now.toString(36).toUpperCase().slice(-5)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const submittedAt =
      typeof body.submittedAt === 'string' && body.submittedAt.trim()
        ? body.submittedAt.trim().slice(0, 40)
        : new Date().toLocaleDateString('en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });
    const docId = `demo-${now}-${crypto.randomBytes(3).toString('hex')}`;

    try {
      let persistedViaServer = false;
      if (body.alreadySaved !== true) {
        try {
          await adminDb.collection('demoSubmissions').doc(docId).set({
            referenceId: rawRef,
            artistName: input.artistName,
            email: input.email,
            location: input.location,
            projectTitle: input.projectTitle,
            streamingLink: input.streamingLink,
            genreOrStyle: input.genreOrStyle,
            notes: input.notes,
            rightsConfirmed: true,
            reviewStatus: 'new',
            submittedAt,
            createdAt: new Date(now).toISOString(),
          });
          persistedViaServer = true;
        } catch (dbError) {
          if (!isPermissionDeniedError(dbError)) {
            throw dbError;
          }
        }
      }

      recent.push(now);
      demoSubmitTimestamps.set(ip, recent);

      const emailResults = await sendDemoSubmissionEmails(
        {
          referenceId: rawRef,
          artistName: input.artistName,
          email: input.email,
          location: input.location,
          projectTitle: input.projectTitle,
          streamingLink: input.streamingLink,
          genreOrStyle: input.genreOrStyle,
          notes: input.notes,
          submittedAt,
        },
        { env: serverEnv, fetchImpl: options?.resendFetch }
      );

      res.json({
        ok: true,
        id: docId,
        referenceId: rawRef,
        firestoreSynced: persistedViaServer || body.alreadySaved === true,
        internalEmailSent: emailResults.internal.sent,
        acknowledgementEmailSent: emailResults.acknowledgement.sent,
      });
    } catch (error) {
      sendSafeErrorResponse(res, {
        status: 500,
        code: 'DEMO_SUBMIT_FAILED',
        message: 'Could not process demo submission right now.',
        context: 'demo-submit',
        error,
      });
    }
  });

  app.patch('/api/admin/demos/:id', requireFirebaseAdmin, async (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    if (!isValidDocId(id)) {
      res.status(400).json({ error: 'Invalid demo submission ID.' });
      return;
    }
    const reviewStatus = req.body?.reviewStatus as DemoReviewStatus;
    const reviewerNotes =
      typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes : undefined;
    const sendEmail = req.body?.sendEmail === true;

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

      let emailSent = false;
      let emailReason: string | undefined;
      if (sendEmail && (reviewStatus === 'shortlisted' || reviewStatus === 'archived')) {
        const snap = await adminDb.collection('demoSubmissions').doc(id).get();
        if (snap.exists) {
          const data = (snap.data() ?? {}) as Record<string, unknown>;
          const toEmail = typeof data.email === 'string' ? data.email.trim() : '';
          if (toEmail && isValidEmailAddress(toEmail)) {
            const emailRes = await sendDemoReviewDecisionEmail(
              {
                referenceId: String(data.referenceId ?? id),
                artistName: String(data.artistName ?? 'Artist'),
                email: toEmail,
                projectTitle: String(data.projectTitle ?? 'Demo Submission'),
                decision: reviewStatus,
                reviewerNotes,
              },
              { env: serverEnv, fetchImpl: options?.resendFetch }
            );
            emailSent = emailRes.sent;
            emailReason = emailRes.reason;
          }
        }
      }

      res.json({ ok: true, firestoreSynced: true, emailSent, ...(emailReason ? { emailReason } : {}) });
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

      const parseOptionalFee = (value: unknown): number | undefined | null => {
        if (value === undefined || value === null || value === '') return undefined;
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) return null;
        return Math.round(parsed * 100) / 100;
      };
      const cashfreeProcessingFeeInr = parseOptionalFee(req.body?.cashfreeProcessingFeeInr);
      const netSettlementInr = parseOptionalFee(req.body?.netSettlementInr);
      if (cashfreeProcessingFeeInr === null || netSettlementInr === null) {
        res.status(400).json({
          error: 'Cashfree processing fee and net settlement must be valid amounts between 0 and 1,000,000 INR.',
        });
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
          cashfreeProcessingFeeInr,
          netSettlementInr,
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

  // --- Cashfree Admin Refunds, Issued Tickets & QR Check-In Endpoints ---

  app.post(
    '/api/admin/payments/:id/refund',
    requireAuth,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const txId = req.params.id;
      if (!isValidDocId(txId)) {
        res.status(400).json({ error: 'Invalid payment transaction ID.' });
        return;
      }
      const cfg = getCashfree();
      if (!cfg.configured) {
        res.status(503).json({
          code: 'CASHFREE_NOT_CONFIGURED',
          error: 'Cashfree server credentials are required to initiate refunds.',
        });
        return;
      }

      const refundReason =
        typeof req.body?.refundReason === 'string' ? req.body.refundReason.trim().slice(0, 250) : '';
      const requestedAmountRaw =
        req.body?.refundAmountInr !== undefined && req.body?.refundAmountInr !== ''
          ? Number(req.body.refundAmountInr)
          : undefined;

      try {
        const txRef = ticketingDb.collection('paymentTransactions').doc(txId);
        const txSnap = await ticketingDb.runTransaction((tx) => tx.get(txRef));
        if (!txSnap.exists) {
          res.status(404).json({ error: 'Payment transaction not found.' });
          return;
        }
        const txData = txSnap.data() ?? {};
        if (txData.provider !== 'cashfree') {
          res.status(400).json({ error: 'Only Cashfree transactions support automated gateway refunds.' });
          return;
        }
        if (txData.status !== 'captured') {
          res.status(409).json({ error: `Cannot refund a payment with status "${String(txData.status)}".` });
          return;
        }

        const capturedPaise =
          typeof txData.amountPaise === 'number' && Number.isInteger(txData.amountPaise)
            ? txData.amountPaise
            : Math.round(Number(txData.amountInr ?? 0) * 100);
        const capturedAmount = capturedPaise / 100;
        const refundAmountPaise =
          requestedAmountRaw !== undefined ? Math.round(requestedAmountRaw * 100) : capturedPaise;
        const refundAmountInr = refundAmountPaise / 100;
        if (!Number.isFinite(refundAmountInr) || refundAmountPaise <= 0 || refundAmountPaise > capturedPaise) {
          res.status(400).json({ error: `Refund amount must be between INR 0.01 and INR ${capturedAmount.toFixed(2)}.` });
          return;
        }

        const orderId = String(txData.orderId ?? '');
        const providerOrderId = String(txData.providerOrderId ?? orderId);
        if (!orderId || !providerOrderId) {
          res.status(400).json({ error: 'Payment transaction is missing linked order ID.' });
          return;
        }

        const refundId =
          typeof txData.refundReferenceId === 'string' && txData.refundReferenceId.trim()
            ? txData.refundReferenceId.trim()
            : `ref_${txId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`;

        const cashfreeApi = getCashfreeApi();
        const createdRefund = await cashfreeApi.createRefund({
          orderId: providerOrderId,
          refundId,
          refundAmountInr,
          refundNote: refundReason || `Admin refund by ${req.adminActor!.email}`,
        });

        let verifiedRefund = createdRefund;
        try {
          verifiedRefund = await cashfreeApi.getRefund(providerOrderId, createdRefund.refund_id || refundId);
        } catch {
          // Use createRefund response if immediate poll is unavailable
        }

        const applied = await applyVerifiedRefundToOrder(ticketingDb, {
          orderId,
          transactionId: txId,
          refundId: verifiedRefund.refund_id || refundId,
          refundStatus: verifiedRefund.refund_status,
          refundAmountInr: Number(verifiedRefund.refund_amount ?? refundAmountInr),
          refundReason,
          actorEmail: req.adminActor!.email,
          actorUid: req.adminActor!.uid,
          actorRole: req.adminActor!.role,
        });

        res.json({
          ok: true,
          refundId: verifiedRefund.refund_id || refundId,
          refundStatus: verifiedRefund.refund_status,
          ...applied,
        });
      } catch (error) {
        if (error instanceof PaymentPreparationError) {
          res.status(error.statusCode).json({ code: error.code, error: error.message });
          return;
        }
        sendSafeErrorResponse(res, {
          status: 502,
          code: 'CASHFREE_REFUND_FAILED',
          message: 'Failed to initiate or verify Cashfree refund.',
          context: 'admin-cashfree-refund',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/payments/:id/sync-refund',
    requireAuth,
    requireRoles('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const txId = req.params.id;
      if (!isValidDocId(txId)) {
        res.status(400).json({ error: 'Invalid payment transaction ID.' });
        return;
      }
      const cfg = getCashfree();
      if (!cfg.configured) {
        res.status(503).json({
          code: 'CASHFREE_NOT_CONFIGURED',
          error: 'Cashfree server credentials are required to verify refunds.',
        });
        return;
      }
      try {
        const txRef = ticketingDb.collection('paymentTransactions').doc(txId);
        const txSnap = await ticketingDb.runTransaction((tx) => tx.get(txRef));
        if (!txSnap.exists) {
          res.status(404).json({ error: 'Payment transaction not found.' });
          return;
        }
        const txData = txSnap.data() ?? {};
        const orderId = String(txData.orderId ?? '');
        const providerOrderId = String(txData.providerOrderId ?? orderId);
        const refundId = typeof txData.refundReferenceId === 'string' ? txData.refundReferenceId.trim() : '';
        if (!refundId || !orderId) {
          res.status(400).json({ error: 'No Cashfree refund ID is linked to this payment.' });
          return;
        }

        const verifiedRefund = await getCashfreeApi().getRefund(providerOrderId, refundId);
        const applied = await applyVerifiedRefundToOrder(ticketingDb, {
          orderId,
          transactionId: txId,
          refundId: verifiedRefund.refund_id || refundId,
          refundStatus: verifiedRefund.refund_status,
          refundAmountInr: Number(verifiedRefund.refund_amount ?? txData.refundAmountInr ?? txData.amountInr ?? 0),
          refundReason: typeof txData.refundReason === 'string' ? txData.refundReason : undefined,
          actorEmail: req.adminActor!.email,
          actorUid: req.adminActor!.uid,
          actorRole: req.adminActor!.role,
        });

        res.json({
          ok: true,
          refundId: verifiedRefund.refund_id || refundId,
          refundStatus: verifiedRefund.refund_status,
          ...applied,
        });
      } catch (error) {
        if (error instanceof PaymentPreparationError) {
          res.status(error.statusCode).json({ code: error.code, error: error.message });
          return;
        }
        sendSafeErrorResponse(res, {
          status: 502,
          code: 'CASHFREE_REFUND_SYNC_FAILED',
          message: 'Failed to verify refund status with Cashfree.',
          context: 'admin-cashfree-refund-sync',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/tickets/verify-qr',
    requireAuth,
    requireRoles('super_admin', 'admin', 'editor'),
    async (req: AuthenticatedRequest, res) => {
      const qrToken = typeof req.body?.qrToken === 'string' ? req.body.qrToken : '';
      const checkIn = req.body?.checkIn !== false;
      try {
        const result = await verifyAndCheckInTicketByQr(ticketingDb, {
          qrToken,
          checkIn,
          actorEmail: req.adminActor!.email,
          actorUid: req.adminActor!.uid,
          actorRole: req.adminActor!.role,
        });
        if (!result.ok) {
          res.status(result.status).json(result);
          return;
        }
        res.json(result);
      } catch (error) {
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'TICKET_QR_VERIFY_FAILED',
          message: 'Unable to verify QR ticket right now.',
          context: 'admin-ticket-verify-qr',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/tickets/lookup-phone',
    requireAuth,
    requireRoles('super_admin', 'admin', 'editor'),
    async (req: AuthenticatedRequest, res) => {
      const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
      try {
        const result = await lookupBookingsByPhone(ticketingDb, phone);
        if (!result.ok) {
          res.status(result.status).json(result);
          return;
        }
        res.json(result);
      } catch (error) {
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'TICKET_PHONE_LOOKUP_FAILED',
          message: 'Unable to look up bookings by mobile number right now.',
          context: 'admin-ticket-lookup-phone',
          error,
        });
      }
    }
  );

  app.post(
    '/api/admin/tickets/check-in',
    requireAuth,
    requireRoles('super_admin', 'admin', 'editor'),
    async (req: AuthenticatedRequest, res) => {
      const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId : '';
      try {
        const result = await checkInTicketById(ticketingDb, {
          ticketId,
          actorEmail: req.adminActor!.email,
          actorUid: req.adminActor!.uid,
          actorRole: req.adminActor!.role,
        });
        if (!result.ok) {
          res.status(result.status).json(result);
          return;
        }
        res.json(result);
      } catch (error) {
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'TICKET_CHECKIN_FAILED',
          message: 'Unable to check in this ticket right now.',
          context: 'admin-ticket-check-in',
          error,
        });
      }
    }
  );

  app.get(
    '/api/admin/tickets/checkins',
    requireAuth,
    requireRoles('super_admin', 'admin', 'editor'),
    async (_req: AuthenticatedRequest, res) => {
      try {
        const tickets = await listRecentCheckIns(ticketingDb, 50);
        res.json({ ok: true, tickets });
      } catch (error) {
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'TICKET_CHECKINS_HISTORY_FAILED',
          message: 'Unable to load check-in history right now.',
          context: 'admin-ticket-checkins',
          error,
        });
      }
    }
  );

  app.get(
    '/api/admin/tickets/:orderId/issued',
    requireAuth,
    requireRoles('super_admin', 'admin', 'editor'),
    async (req: AuthenticatedRequest, res) => {
      const orderId = req.params.orderId;
      if (!isValidDocId(orderId)) {
        res.status(400).json({ error: 'Invalid order ID.' });
        return;
      }
      try {
        const col = ticketingDb.collection('issuedTickets');
        if (!col.where) {
          res.json({ tickets: [] });
          return;
        }
        const snap = await col.where('orderId', '==', orderId).get();
        const tickets: IssuedTicketRecord[] = snap.docs
          .map((d) => {
            const raw = d.data() ?? {};
            const { qrTokenHash: _omit, ...rest } = raw;
            void _omit;
            return { ...(rest as unknown as IssuedTicketRecord), id: d.id };
          })
          .sort((a, b) => a.seatNumber - b.seatNumber);
        res.json({ tickets });
      } catch (error) {
        sendSafeErrorResponse(res, {
          status: 500,
          code: 'ISSUED_TICKETS_LOAD_FAILED',
          message: 'Failed to load issued tickets for this booking.',
          context: 'admin-issued-tickets',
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

  if (serverEnv.DISABLE_VITE_MIDDLEWARE !== 'true') {
    if (serverEnv.NODE_ENV !== 'production') {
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
