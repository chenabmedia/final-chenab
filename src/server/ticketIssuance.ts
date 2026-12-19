import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type { TicketCategory } from '../types/domain';
import type {
  IssuedTicketRecord,
  IssuedTicketStatus,
  PaymentTransactionStatus,
  TicketOrderStatus,
} from '../types/media';
import { PaymentPreparationError } from './ticketingPayments';

export const RESERVATION_TTL_MS = 15 * 60 * 1000;

export function generateSecureQrToken(): string {
  return `chn_tkt_${crypto.randomBytes(32).toString('base64url')}`;
}

export function hashQrToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

export function generateOrderStatusToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function verifyOrderStatusToken(provided: string | undefined, storedHash: string | undefined): boolean {
  const token = (provided ?? '').trim();
  const expected = (storedHash ?? '').trim().toLowerCase();
  if (!token || !/^[0-9a-f]{64}$/.test(expected)) return false;
  const computed = hashQrToken(token);
  return crypto.timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(expected, 'hex'));
}

export function generateDeterministicTicketId(orderReferenceId: string, seatNumber: number): string {
  const cleanRef = orderReferenceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const padded = String(seatNumber).padStart(2, '0');
  return `${cleanRef}-T${padded}`;
}

export function generateOrderReferenceId(): string {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `CHN-TKT-${stamp}${rand}`;
}

export async function generateQrPngBuffer(qrToken: string): Promise<Buffer> {
  return QRCode.toBuffer(qrToken, {
    type: 'png',
    width: 320,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0A0A0A',
      light: '#FFFFFF',
    },
  });
}

export async function generateQrDataUrl(qrToken: string): Promise<string> {
  return QRCode.toDataURL(qrToken, {
    width: 280,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0A0A0A',
      light: '#FFFFFF',
    },
  });
}

export interface IssuedTicketWithRawToken {
  ticket: IssuedTicketRecord;
  rawQrToken: string;
}

export interface MinimalTicketingDbDocSnap {
  exists: boolean;
  id: string;
  data(): Record<string, unknown> | undefined;
}

export interface MinimalTicketingDbDocRef {
  readonly id: string;
  readonly path: string;
}

export interface MinimalTicketingDbTx {
  get(ref: MinimalTicketingDbDocRef): Promise<MinimalTicketingDbDocSnap>;
  set(ref: MinimalTicketingDbDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }): void;
  update(ref: MinimalTicketingDbDocRef, data: Record<string, unknown>): void;
}

export interface MinimalTicketingDb {
  collection(name: string): {
    doc(id: string): MinimalTicketingDbDocRef;
    where?(field: string, op: '==', value: unknown): {
      limit?(n: number): {
        get(): Promise<{ docs: MinimalTicketingDbDocSnap[] }>;
      };
      get(): Promise<{ docs: MinimalTicketingDbDocSnap[] }>;
    };
  };
  runTransaction<T>(fn: (tx: MinimalTicketingDbTx) => Promise<T>): Promise<T>;
}

/**
 * Atomically verifies authoritative server amount/currency/status, marks the payment captured,
 * confirms the order, and issues ONE individual ticket per seat with SHA-256 hashed QR tokens.
 * Raw QR tokens are returned ONLY in memory for immediate Resend email dispatch — NEVER stored in Firestore.
 */
export async function finalizeVerifiedPaymentAndIssueTickets(
  db: MinimalTicketingDb,
  input: {
    orderId: string;
    provider: string;
    cfPaymentId: string;
    verifiedAmountInr: number;
    verifiedCurrency: string;
    verifiedStatus: 'SUCCESS';
    actorLabel?: string;
  }
): Promise<{
  alreadyProcessed: boolean;
  orderId: string;
  orderReferenceId: string;
  transactionId: string;
  attendeeName: string;
  attendeeEmail: string;
  eventTitle: string;
  eventDate?: string;
  doorsOpen?: string;
  venueName?: string;
  venueAddress?: string;
  posterImage?: string;
  totalAmountInr: number;
  ticketIds: string[];
  issuedWithTokens: IssuedTicketWithRawToken[];
  shouldSendEmail: boolean;
}> {
  if (input.verifiedStatus !== 'SUCCESS') {
    throw new PaymentPreparationError(
      'PAYMENT_NOT_VERIFIED',
      'Cannot issue tickets for unverified or non-successful payments.',
      400
    );
  }
  if (input.verifiedCurrency.toUpperCase() !== 'INR') {
    throw new PaymentPreparationError(
      'CURRENCY_MISMATCH',
      'Verified payment currency does not match INR.',
      409
    );
  }

  return db.runTransaction(async (tx) => {
    const orderRef = db.collection('ticketOrders').doc(input.orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new PaymentPreparationError('ORDER_NOT_FOUND', 'Ticket order not found.', 404);
    }

    const orderData = orderSnap.data() ?? {};
    const txDocId = String(orderData.paymentTransactionId ?? `pay_${input.orderId.slice(4)}`);
    const txRef = db.collection('paymentTransactions').doc(txDocId);
    const siteRef = db.collection('sitePages').doc('published');

    const [txSnap, siteSnap] = await Promise.all([tx.get(txRef), tx.get(siteRef)]);
    if (!txSnap.exists) {
      throw new PaymentPreparationError(
        'TRANSACTION_NOT_FOUND',
        'Matching payment transaction record not found.',
        404
      );
    }
    const txData = txSnap.data() ?? {};
    const expectedAmountPaise =
      typeof orderData.totalAmountPaise === 'number' && Number.isInteger(orderData.totalAmountPaise)
        ? orderData.totalAmountPaise
        : typeof txData.amountPaise === 'number' && Number.isInteger(txData.amountPaise)
          ? txData.amountPaise
          : Math.round(Number(orderData.totalAmountInr ?? txData.amountInr ?? 0) * 100);
    const expectedAmountInr = expectedAmountPaise / 100;
    if (Math.round(input.verifiedAmountInr * 100) !== expectedAmountPaise) {
      throw new PaymentPreparationError(
        'PAYMENT_AMOUNT_MISMATCH',
        'Verified Cashfree payment amount does not match server booking total.',
        409
      );
    }

    const existingOrderStatus = String(orderData.status ?? 'pending') as TicketOrderStatus;
    const existingTicketIds = Array.isArray(orderData.ticketIds)
      ? (orderData.ticketIds as string[])
      : [];
    const siteData = siteSnap.exists ? (siteSnap.data() ?? {}) : {};
    const ticketedEvent = (siteData.ticketedEvent ?? {}) as Record<string, unknown>;

    // Idempotent replay: order already confirmed/checked_in/refunded with issued tickets
    if (
      (existingOrderStatus === 'confirmed' || existingOrderStatus === 'checked_in') &&
      existingTicketIds.length > 0
    ) {
      return {
        alreadyProcessed: true,
        orderId: input.orderId,
        orderReferenceId: String(orderData.referenceId ?? input.orderId),
        transactionId: txDocId,
        attendeeName: String(orderData.attendeeName ?? ''),
        attendeeEmail: String(orderData.attendeeEmail ?? ''),
        eventTitle: String(orderData.eventTitle ?? ticketedEvent.title ?? ''),
        eventDate: typeof ticketedEvent.date === 'string' ? ticketedEvent.date : undefined,
        doorsOpen: typeof ticketedEvent.doorsOpen === 'string' ? ticketedEvent.doorsOpen : undefined,
        venueName: typeof ticketedEvent.venueName === 'string' ? ticketedEvent.venueName : undefined,
        venueAddress:
          typeof ticketedEvent.venueAddress === 'string' ? ticketedEvent.venueAddress : undefined,
        posterImage:
          typeof ticketedEvent.posterImage === 'string' ? ticketedEvent.posterImage : undefined,
        totalAmountInr: expectedAmountInr,
        ticketIds: existingTicketIds,
        issuedWithTokens: [],
        shouldSendEmail: false,
      };
    }

    if (existingOrderStatus === 'refunded' || String(txData.status ?? '') === 'refunded') {
      throw new PaymentPreparationError(
        'ORDER_ALREADY_REFUNDED',
        'Cannot issue tickets for a refunded order.',
        409
      );
    }

    const quantity = Math.max(1, Math.floor(Number(orderData.quantity ?? 1)));
    const orderReferenceId = String(orderData.referenceId ?? input.orderId);
    const nowIso = new Date().toISOString();

    // If inventory was previously released (e.g., late payment after expiry/failure), re-reserve atomically
    if (orderData.inventoryReleased === true && Array.isArray(ticketedEvent.categories)) {
      const categories = ticketedEvent.categories as TicketCategory[];
      const categoryId = String(orderData.categoryId ?? '');
      const targetCat = categories.find((c) => c.id === categoryId);
      if (targetCat && targetCat.availableQuantity >= quantity) {
        tx.update(siteRef, {
          ticketedEvent: {
            ...ticketedEvent,
            categories: categories.map((c) =>
              c.id === categoryId
                ? { ...c, availableQuantity: c.availableQuantity - quantity }
                : c
            ),
          },
          updatedAt: nowIso,
        });
      }
    }

    const issuedWithTokens: IssuedTicketWithRawToken[] = [];
    const ticketIds: string[] = [];

    for (let seat = 1; seat <= quantity; seat += 1) {
      const ticketId = generateDeterministicTicketId(orderReferenceId, seat);
      const ticketRef = db.collection('issuedTickets').doc(ticketId);
      const existingTicketSnap = await tx.get(ticketRef);
      if (existingTicketSnap.exists) {
        ticketIds.push(ticketId);
        continue;
      }

      const rawQrToken = generateSecureQrToken();
      const qrTokenHash = hashQrToken(rawQrToken);

      const ticketRecord: IssuedTicketRecord = {
        id: ticketId,
        orderId: input.orderId,
        orderReferenceId,
        paymentTransactionId: txDocId,
        eventId: String(orderData.eventId ?? ''),
        eventTitle: String(orderData.eventTitle ?? ticketedEvent.title ?? ''),
        ...(typeof ticketedEvent.date === 'string' ? { eventDate: ticketedEvent.date } : {}),
        ...(typeof ticketedEvent.venueName === 'string' ? { venueName: ticketedEvent.venueName } : {}),
        categoryId: String(orderData.categoryId ?? ''),
        categoryName: String(orderData.categoryName ?? ''),
        seatNumber: seat,
        attendeeName: String(orderData.attendeeName ?? ''),
        attendeeEmail: String(orderData.attendeeEmail ?? ''),
        status: 'valid',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Store ONLY the SHA-256 hash — NEVER the raw QR token!
      tx.set(ticketRef, {
        ...ticketRecord,
        qrTokenHash,
      });

      ticketIds.push(ticketId);
      issuedWithTokens.push({ ticket: ticketRecord, rawQrToken });
    }

    const actor = input.actorLabel ?? 'cashfree-verified';

    tx.update(txRef, {
      provider: input.provider,
      providerPaymentId: input.cfPaymentId || String(txData.providerPaymentId ?? ''),
      status: 'captured' satisfies PaymentTransactionStatus,
      reconciliationStatus: 'matched',
      lastVerifiedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: actor,
    });

    tx.update(orderRef, {
      status: 'confirmed' satisfies TicketOrderStatus,
      paymentStatus: 'captured' satisfies PaymentTransactionStatus,
      providerPaymentId: input.cfPaymentId || String(orderData.providerPaymentId ?? ''),
      inventoryReleased: false,
      ticketIds,
      emailDeliveryStatus: orderData.emailSentAt ? 'sent' : 'pending',
      updatedAt: nowIso,
      updatedBy: actor,
    });

    const auditRef = db.collection('auditLogs').doc(`audit_cf_paid_${input.orderId}_${Date.now()}`);
    tx.set(auditRef, {
      action: 'ticket.payment_verified_and_issued',
      resourceType: 'ticketOrders',
      resourceId: input.orderId,
      actorUid: 'system',
      actorEmail: 'system@chenabmedia.in',
      actorRole: 'system',
      summary: `Verified Cashfree payment (${input.cfPaymentId || 'paid'}) and issued ${ticketIds.length} ticket(s) for ${orderReferenceId}`,
      createdAt: nowIso,
    });

    return {
      alreadyProcessed: false,
      orderId: input.orderId,
      orderReferenceId,
      transactionId: txDocId,
      attendeeName: String(orderData.attendeeName ?? ''),
      attendeeEmail: String(orderData.attendeeEmail ?? ''),
      eventTitle: String(orderData.eventTitle ?? ticketedEvent.title ?? ''),
      eventDate: typeof ticketedEvent.date === 'string' ? ticketedEvent.date : undefined,
      doorsOpen: typeof ticketedEvent.doorsOpen === 'string' ? ticketedEvent.doorsOpen : undefined,
      venueName: typeof ticketedEvent.venueName === 'string' ? ticketedEvent.venueName : undefined,
      venueAddress:
        typeof ticketedEvent.venueAddress === 'string' ? ticketedEvent.venueAddress : undefined,
      posterImage:
        typeof ticketedEvent.posterImage === 'string' ? ticketedEvent.posterImage : undefined,
      totalAmountInr: expectedAmountInr,
      ticketIds,
      issuedWithTokens,
      shouldSendEmail: !orderData.emailSentAt && issuedWithTokens.length > 0,
    };
  });
}

/**
 * Releases reserved ticket inventory ONCE for failed/expired/abandoned pending bookings.
 * Never releases inventory for confirmed, checked-in, or refunded bookings.
 */
export async function releasePendingOrderInventory(
  db: MinimalTicketingDb,
  input: {
    orderId: string;
    reason: string;
    cfPaymentId?: string;
    actorLabel?: string;
  }
): Promise<{ released: boolean; status: TicketOrderStatus }> {
  return db.runTransaction(async (tx) => {
    const orderRef = db.collection('ticketOrders').doc(input.orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new PaymentPreparationError('ORDER_NOT_FOUND', 'Ticket order not found.', 404);
    }
    const orderData = orderSnap.data() ?? {};
    const currentStatus = String(orderData.status ?? 'pending') as TicketOrderStatus;

    if (
      currentStatus === 'confirmed' ||
      currentStatus === 'checked_in' ||
      currentStatus === 'refunded'
    ) {
      return { released: false, status: currentStatus };
    }

    const txDocId = String(orderData.paymentTransactionId ?? `pay_${input.orderId.slice(4)}`);
    const txRef = db.collection('paymentTransactions').doc(txDocId);
    const siteRef = db.collection('sitePages').doc('published');
    const [txSnap, siteSnap] = await Promise.all([tx.get(txRef), tx.get(siteRef)]);

    const nowIso = new Date().toISOString();
    const shouldRelease = orderData.inventoryReleased !== true;

    if (shouldRelease && siteSnap.exists) {
      const siteData = siteSnap.data() ?? {};
      const ticketedEvent = (siteData.ticketedEvent ?? undefined) as
        | { id?: string; categories?: TicketCategory[] }
        | undefined;
      const quantity = Number(orderData.quantity ?? 0);
      const categoryId = String(orderData.categoryId ?? '');

      if (
        ticketedEvent &&
        ticketedEvent.id === orderData.eventId &&
        Array.isArray(ticketedEvent.categories) &&
        quantity > 0
      ) {
        tx.update(siteRef, {
          ticketedEvent: {
            ...ticketedEvent,
            categories: ticketedEvent.categories.map((cat) =>
              cat.id === categoryId
                ? { ...cat, availableQuantity: cat.availableQuantity + quantity }
                : cat
            ),
          },
          updatedAt: nowIso,
        });
      }
    }

    const actor = input.actorLabel ?? 'cashfree-webhook';
    if (txSnap.exists) {
      const txStatus = String(txSnap.data()?.status ?? 'pending');
      if (txStatus !== 'captured' && txStatus !== 'refunded') {
        tx.update(txRef, {
          status: 'failed' satisfies PaymentTransactionStatus,
          reconciliationStatus: 'resolved',
          failureReason: input.reason.slice(0, 240),
          ...(input.cfPaymentId ? { providerPaymentId: input.cfPaymentId } : {}),
          lastVerifiedAt: nowIso,
          updatedAt: nowIso,
          updatedBy: actor,
        });
      }
    }

    tx.update(orderRef, {
      status: 'cancelled' satisfies TicketOrderStatus,
      paymentStatus: 'failed' satisfies PaymentTransactionStatus,
      inventoryReleased: true,
      failureReason: input.reason.slice(0, 240),
      updatedAt: nowIso,
      updatedBy: actor,
    });

    return { released: shouldRelease, status: 'cancelled' };
  });
}

/**
 * Verifies a scanned/entered raw QR token against stored SHA-256 hash and optionally checks in.
 * Rejects invalid, already checked-in, cancelled, and refunded tickets atomically.
 */
export async function verifyAndCheckInTicketByQr(
  db: MinimalTicketingDb,
  input: {
    qrToken: string;
    checkIn: boolean;
    actorEmail: string;
    actorUid: string;
    actorRole: string;
  }
): Promise<
  | { ok: true; action: 'verified' | 'checked_in'; ticket: IssuedTicketRecord }
  | { ok: false; status: number; code: string; error: string; ticket?: IssuedTicketRecord }
> {
  const rawToken = input.qrToken.trim();
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_QR_TOKEN',
      error: 'Invalid QR ticket token format.',
    };
  }

  const tokenHash = hashQrToken(rawToken);
  const ticketsCol = db.collection('issuedTickets');
  if (!ticketsCol.where) {
    throw new Error('Firestore collection query helper is required for QR verification.');
  }

  const whereQuery = ticketsCol.where('qrTokenHash', '==', tokenHash);
  const snap = whereQuery.limit ? await whereQuery.limit(2).get() : await whereQuery.get();
  if (snap.docs.length !== 1) {
    return {
      ok: false,
      status: 404,
      code: 'TICKET_NOT_FOUND',
      error: 'No valid ticket matches this QR code.',
    };
  }

  const ticketId = snap.docs[0].id;
  return db.runTransaction(async (tx) => {
    const ticketRef = db.collection('issuedTickets').doc(ticketId);
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists) {
      return {
        ok: false as const,
        status: 404,
        code: 'TICKET_NOT_FOUND',
        error: 'Ticket record not found.',
      };
    }

    const raw = ticketSnap.data() ?? {};
    const { qrTokenHash: _omitHash, ...publicFields } = raw;
    void _omitHash;
    const ticket = { ...(publicFields as unknown as IssuedTicketRecord), id: ticketId };

    if (ticket.status === 'refunded') {
      return {
        ok: false as const,
        status: 409,
        code: 'TICKET_REFUNDED',
        error: 'This ticket has been refunded and cannot be used for entry.',
        ticket,
      };
    }

    if (ticket.status === 'cancelled') {
      return {
        ok: false as const,
        status: 409,
        code: 'TICKET_CANCELLED',
        error: 'This ticket has been cancelled and cannot be used for entry.',
        ticket,
      };
    }

    if (ticket.status === 'checked_in') {
      return {
        ok: false as const,
        status: 409,
        code: 'TICKET_ALREADY_CHECKED_IN',
        error: `Ticket already checked in${ticket.checkedInAt ? ` at ${ticket.checkedInAt}` : ''}.`,
        ticket,
      };
    }

    if (!input.checkIn) {
      return { ok: true as const, action: 'verified' as const, ticket };
    }

    const nowIso = new Date().toISOString();
    tx.update(ticketRef, {
      status: 'checked_in' satisfies IssuedTicketStatus,
      checkedInAt: nowIso,
      checkedInBy: input.actorEmail,
      updatedAt: nowIso,
    });

    const auditRef = db.collection('auditLogs').doc(`audit_checkin_${ticketId}_${Date.now()}`);
    tx.set(auditRef, {
      action: 'ticket.check_in',
      resourceType: 'issuedTickets',
      resourceId: ticketId,
      actorUid: input.actorUid,
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      summary: `Checked in ticket ${ticketId} for ${ticket.attendeeName}`,
      createdAt: nowIso,
    });

    return {
      ok: true as const,
      action: 'checked_in' as const,
      ticket: {
        ...ticket,
        status: 'checked_in',
        checkedInAt: nowIso,
        checkedInBy: input.actorEmail,
        updatedAt: nowIso,
      },
    };
  });
}

/**
 * Applies a Cashfree-verified refund atomically:
 * - If refundStatus === 'SUCCESS': marks transaction & order refunded and invalidates ALL issued tickets.
 * - Otherwise ('PENDING' / 'ONHOLD'): marks transaction refund_requested without invalidating tickets yet.
 */
export async function applyVerifiedRefundToOrder(
  db: MinimalTicketingDb,
  input: {
    orderId: string;
    transactionId: string;
    refundId: string;
    refundStatus: string;
    refundAmountInr: number;
    refundReason?: string;
    actorEmail: string;
    actorUid: string;
    actorRole: string;
  }
): Promise<{
  paymentStatus: PaymentTransactionStatus;
  orderStatus: TicketOrderStatus;
  invalidatedTicketCount: number;
}> {
  const normalizedStatus = input.refundStatus.trim().toUpperCase();
  const isFinalSuccess = normalizedStatus === 'SUCCESS';

  return db.runTransaction(async (tx) => {
    const orderRef = db.collection('ticketOrders').doc(input.orderId);
    const txRef = db.collection('paymentTransactions').doc(input.transactionId);
    const [orderSnap, txSnap] = await Promise.all([tx.get(orderRef), tx.get(txRef)]);

    if (!orderSnap.exists || !txSnap.exists) {
      throw new PaymentPreparationError(
        'ORDER_OR_TX_NOT_FOUND',
        'Order or payment transaction not found for refund update.',
        404
      );
    }

    const orderData = orderSnap.data() ?? {};
    const ticketIds = Array.isArray(orderData.ticketIds) ? (orderData.ticketIds as string[]) : [];
    const nowIso = new Date().toISOString();

    const nextPaymentStatus: PaymentTransactionStatus = isFinalSuccess
      ? 'refunded'
      : 'refund_requested';
    const nextOrderStatus: TicketOrderStatus = isFinalSuccess
      ? 'refunded'
      : ((orderData.status as TicketOrderStatus) ?? 'confirmed');

    let invalidatedTicketCount = 0;
    if (isFinalSuccess) {
      for (const ticketId of ticketIds) {
        const ticketRef = db.collection('issuedTickets').doc(ticketId);
        const ticketSnap = await tx.get(ticketRef);
        if (ticketSnap.exists) {
          tx.update(ticketRef, {
            status: 'refunded' satisfies IssuedTicketStatus,
            refundedAt: nowIso,
            updatedAt: nowIso,
          });
          invalidatedTicketCount += 1;
        }
      }
    }

    tx.update(txRef, {
      status: nextPaymentStatus,
      reconciliationStatus: isFinalSuccess ? 'resolved' : 'matched',
      refundReferenceId: input.refundId,
      refundStatus: normalizedStatus,
      refundAmountInr: input.refundAmountInr,
      ...(input.refundReason ? { refundReason: input.refundReason.slice(0, 300) } : {}),
      lastVerifiedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: input.actorEmail,
    });

    tx.update(orderRef, {
      status: nextOrderStatus,
      paymentStatus: nextPaymentStatus,
      updatedAt: nowIso,
      updatedBy: input.actorEmail,
    });

    const auditRef = db.collection('auditLogs').doc(`audit_refund_${input.orderId}_${Date.now()}`);
    tx.set(auditRef, {
      action: isFinalSuccess ? 'payment.refund_verified' : 'payment.refund_initiated',
      resourceType: 'paymentTransactions',
      resourceId: input.transactionId,
      actorUid: input.actorUid,
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      summary: `Cashfree refund ${input.refundId} status=${normalizedStatus} (INR ${input.refundAmountInr})${isFinalSuccess ? `, invalidated ${invalidatedTicketCount} ticket(s)` : ''}`,
      createdAt: nowIso,
    });

    return {
      paymentStatus: nextPaymentStatus,
      orderStatus: nextOrderStatus,
      invalidatedTicketCount,
    };
  });
}
