import crypto from 'node:crypto';
import type { ConvenienceFeeConfig, TicketCategory } from '../types/domain';
import {
  calculateTicketPricingPaise,
  normalizeConvenienceFeeConfig,
  type ConvenienceFeeApplication,
  type ConvenienceFeeType,
} from '../lib/ticketPricing';
import type {
  PaymentTransactionStatus,
  TicketOrderStatus,
} from '../types/media';

/**
 * Server-Side Ticketing & Provider-Independent Payment Preparation Module
 *
 * Prepared for future payment gateway integration WITHOUT activating live public
 * checkout routes or payment capture. Any future provider adapter (Razorpay, Cashfree,
 * Stripe India, PayU, etc.) must implement `PaymentServerAdapter`.
 */

export interface PaymentServerOrderRequest {
  orderId: string;
  orderReferenceId: string;
  amountSubunitsPaise: number;
  currency: 'INR';
  idempotencyKey: string;
  customerEmail: string;
}

export interface PaymentServerOrderResponse {
  provider: string;
  providerOrderId: string;
  checkoutPayload?: Record<string, unknown>;
}

export interface PaymentWebhookPayload {
  provider: string;
  eventType: string;
  providerOrderId: string;
  providerPaymentId: string;
  orderId: string;
  amountSubunitsPaise: number;
  currency: 'INR';
  status: 'captured' | 'failed';
}

export interface PaymentServerAdapter {
  readonly providerId: string;
  createOrder(input: PaymentServerOrderRequest): Promise<PaymentServerOrderResponse>;
  verifyWebhookSignature(rawBody: string | Buffer, signatureHeader: string): boolean;
  parseWebhookPayload(rawBody: string | Buffer): PaymentWebhookPayload;
}

export class PaymentPreparationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'PaymentPreparationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function isLiveCheckoutEnabled(
  env: Record<string, string | undefined> = process.env,
  registeredAdapter: PaymentServerAdapter | null = null
): boolean {
  const flagEnabled = (env.PAYMENT_CHECKOUT_ENABLED ?? '').trim().toLowerCase() === 'true';
  const configuredProvider = (env.PAYMENT_GATEWAY_PROVIDER ?? '').trim();
  return Boolean(flagEnabled && configuredProvider.length > 0 && registeredAdapter);
}

export function normalizeIdempotencyKey(raw: string): string {
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_.:-]{8,128}$/.test(trimmed)) {
    throw new PaymentPreparationError(
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency key must be 8-128 characters using letters, numbers, dots, underscores, colons, or hyphens.',
      400
    );
  }
  return trimmed;
}

export interface AuthoritativeTicketTotal {
  category: TicketCategory;
  unitPriceInr: number;
  unitPricePaise: number;
  quantity: number;
  subtotalInr: number;
  subtotalPaise: number;
  convenienceFeeEnabled: boolean;
  convenienceFeeType: ConvenienceFeeType;
  convenienceFeeApplication: ConvenienceFeeApplication;
  convenienceFeeValue: number;
  convenienceFeeInr: number;
  convenienceFeePaise: number;
  totalAmountInr: number;
  totalAmountPaise: number;
  amountSubunitsPaise: number;
}

export function computeAuthoritativeTicketTotal(
  categories: TicketCategory[],
  categoryId: string,
  quantity: number,
  feeConfig?: ConvenienceFeeConfig | null
): AuthoritativeTicketTotal {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new PaymentPreparationError(
      'INVALID_TICKET_QUANTITY',
      'Ticket quantity must be a whole number of at least 1.',
      400
    );
  }

  const category = categories.find((item) => item.id === categoryId);
  if (!category) {
    throw new PaymentPreparationError(
      'TICKET_CATEGORY_NOT_FOUND',
      'Requested ticket category does not exist for this event.',
      404
    );
  }

  if (quantity > category.maxPerOrder) {
    throw new PaymentPreparationError(
      'TICKET_LIMIT_EXCEEDED',
      `Maximum ${category.maxPerOrder} tickets permitted per order for ${category.name}.`,
      400
    );
  }

  if (quantity > category.availableQuantity) {
    throw new PaymentPreparationError(
      'INSUFFICIENT_TICKET_INVENTORY',
      `Only ${category.availableQuantity} tickets remain for ${category.name}.`,
      409
    );
  }

  const rawUnitPrice = Number(category.priceInr);
  if (!Number.isFinite(rawUnitPrice) || rawUnitPrice <= 0) {
    throw new PaymentPreparationError(
      'INVALID_TICKET_PRICE',
      'Server ticket pricing configuration is invalid.',
      500
    );
  }

  const breakdown = calculateTicketPricingPaise({
    unitPriceInr: rawUnitPrice,
    quantity,
    feeConfig,
  });

  if (breakdown.totalAmountPaise <= 0) {
    throw new PaymentPreparationError(
      'INVALID_TICKET_PRICE',
      'Calculated ticket total must be greater than zero.',
      500
    );
  }

  return {
    category,
    unitPriceInr: breakdown.unitPriceInr,
    unitPricePaise: breakdown.unitPricePaise,
    quantity: breakdown.quantity,
    subtotalInr: breakdown.subtotalInr,
    subtotalPaise: breakdown.subtotalPaise,
    convenienceFeeEnabled: breakdown.convenienceFeeEnabled,
    convenienceFeeType: breakdown.convenienceFeeType,
    convenienceFeeApplication: breakdown.convenienceFeeApplication,
    convenienceFeeValue: breakdown.convenienceFeeValue,
    convenienceFeeInr: breakdown.convenienceFeeInr,
    convenienceFeePaise: breakdown.convenienceFeePaise,
    totalAmountInr: breakdown.totalAmountInr,
    totalAmountPaise: breakdown.totalAmountPaise,
    amountSubunitsPaise: breakdown.totalAmountPaise,
  };
}

export function verifyHmacSha256Signature(input: {
  payload: string | Buffer;
  signature: string;
  secret: string;
}): boolean {
  const secret = input.secret.trim();
  const signature = input.signature.trim().toLowerCase();

  if (!secret || !/^[0-9a-f]{64}$/.test(signature)) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(input.payload)
    .digest('hex')
    .toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(signature, 'hex');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

const ALLOWED_PAYMENT_TRANSITIONS: Record<PaymentTransactionStatus, PaymentTransactionStatus[]> = {
  pending: ['authorized', 'captured', 'failed'],
  authorized: ['captured', 'failed'],
  captured: ['refund_requested'],
  failed: [],
  refund_requested: ['refunded'],
  refunded: [],
};

export function transitionPaymentStatus(
  current: PaymentTransactionStatus,
  next: PaymentTransactionStatus
): { allowed: true; status: PaymentTransactionStatus } | { allowed: false; reason: string } {
  if (current === next && current === 'captured') {
    return { allowed: false, reason: 'Duplicate payment capture transition rejected.' };
  }
  const allowedTargets = ALLOWED_PAYMENT_TRANSITIONS[current] ?? [];
  if (!allowedTargets.includes(next)) {
    return {
      allowed: false,
      reason: `Cannot transition payment status from "${current}" to "${next}".`,
    };
  }
  return { allowed: true, status: next };
}

export interface MinimalDocSnapshot {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface MinimalDocRef {
  readonly id: string;
  readonly path: string;
}

export interface MinimalTransaction {
  get(ref: MinimalDocRef): Promise<MinimalDocSnapshot>;
  set(ref: MinimalDocRef, data: Record<string, unknown>): void;
  update(ref: MinimalDocRef, data: Record<string, unknown>): void;
}

export interface MinimalFirestoreCollection {
  doc(id?: string): MinimalDocRef;
}

export interface MinimalTicketingFirestore {
  collection(name: string): MinimalFirestoreCollection;
  runTransaction<T>(fn: (tx: MinimalTransaction) => Promise<T>): Promise<T>;
}

export interface PrepareTicketOrderInput {
  orderId: string;
  orderReferenceId: string;
  transactionId: string;
  idempotencyKey: string;
  eventId: string;
  categoryId: string;
  quantity: number;
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
  provider?: string;
}

export interface PreparedTicketOrderResult {
  idempotentReplay: boolean;
  orderId: string;
  transactionId: string;
  unitPriceInr: number;
  subtotalInr: number;
  convenienceFeeEnabled: boolean;
  convenienceFeeType: ConvenienceFeeType;
  convenienceFeeApplication: ConvenienceFeeApplication;
  convenienceFeeValue: number;
  convenienceFeeInr: number;
  totalAmountInr: number;
  amountSubunitsPaise: number;
  orderStatus: TicketOrderStatus;
  paymentStatus: PaymentTransactionStatus;
}

function deterministicOrderIdFromIdempotency(idempotencyKey: string): string {
  return `ord_${crypto.createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 24)}`;
}

export async function prepareTicketOrderWithInventoryTransaction(
  db: MinimalTicketingFirestore,
  input: PrepareTicketOrderInput
): Promise<PreparedTicketOrderResult> {
  const normalizedKey = normalizeIdempotencyKey(input.idempotencyKey);
  const attendeeName = input.attendeeName.trim();
  const attendeeEmail = input.attendeeEmail.trim().toLowerCase();
  const attendeePhone = input.attendeePhone.trim();

  if (attendeeName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(attendeeEmail)) {
    throw new PaymentPreparationError(
      'INVALID_ATTENDEE_DETAILS',
      'Valid attendee name and email address are required.',
      400
    );
  }

  const orderDocId = deterministicOrderIdFromIdempotency(normalizedKey);
  const txDocId = `pay_${orderDocId.slice(4)}`;
  const provider = (input.provider ?? 'unassigned').trim() || 'unassigned';

  return db.runTransaction(async (tx) => {
    const orderRef = db.collection('ticketOrders').doc(orderDocId);
    const existingOrderSnap = await tx.get(orderRef);

    if (existingOrderSnap.exists) {
      const existingData = existingOrderSnap.data() ?? {};
      const existingTotalPaise =
        typeof existingData.totalAmountPaise === 'number' && Number.isInteger(existingData.totalAmountPaise)
          ? existingData.totalAmountPaise
          : Math.round(Number(existingData.totalAmountInr ?? 0) * 100);
      const existingTotal = existingTotalPaise / 100;
      return {
        idempotentReplay: true,
        orderId: orderDocId,
        transactionId: String(existingData.paymentTransactionId ?? txDocId),
        unitPriceInr: Number(existingData.unitPriceInr ?? 0),
        subtotalInr: Number(existingData.subtotalInr ?? existingTotal),
        convenienceFeeEnabled: Boolean(existingData.convenienceFeeEnabled ?? false),
        convenienceFeeType:
          existingData.convenienceFeeType === 'percentage' ? 'percentage' : 'fixed',
        convenienceFeeApplication:
          existingData.convenienceFeeApplication === 'per_booking' ? 'per_booking' : 'per_ticket',
        convenienceFeeValue: Number(existingData.convenienceFeeValue ?? 0),
        convenienceFeeInr: Number(existingData.convenienceFeeInr ?? 0),
        totalAmountInr: existingTotal,
        amountSubunitsPaise: existingTotalPaise,
        orderStatus: (existingData.status as TicketOrderStatus) ?? 'pending',
        paymentStatus: (existingData.paymentStatus as PaymentTransactionStatus) ?? 'pending',
      };
    }

    const sitePublishedRef = db.collection('sitePages').doc('published');
    const siteSnap = await tx.get(sitePublishedRef);
    const siteData = siteSnap.exists ? siteSnap.data() : undefined;
    const ticketedEvent = (siteData?.ticketedEvent ?? undefined) as
      | {
          id?: string;
          title?: string;
          showStatus?: string;
          categories?: TicketCategory[];
          convenienceFee?: ConvenienceFeeConfig;
        }
      | undefined;

    if (!ticketedEvent || ticketedEvent.id !== input.eventId || !Array.isArray(ticketedEvent.categories)) {
      throw new PaymentPreparationError(
        'TICKETED_EVENT_NOT_FOUND',
        'No active published ticketed event matches the requested event ID.',
        404
      );
    }

    if (ticketedEvent.showStatus === 'Archive') {
      throw new PaymentPreparationError(
        'TICKETED_EVENT_ARCHIVED',
        'This show has been archived and is no longer accepting ticket bookings.',
        409
      );
    }

    const normalizedFeeConfig = normalizeConvenienceFeeConfig(ticketedEvent.convenienceFee);
    const authoritative = computeAuthoritativeTicketTotal(
      ticketedEvent.categories,
      input.categoryId,
      input.quantity,
      normalizedFeeConfig
    );

    const updatedCategories = ticketedEvent.categories.map((cat) =>
      cat.id === input.categoryId
        ? { ...cat, availableQuantity: cat.availableQuantity - authoritative.quantity }
        : cat
    );

    const nowIso = new Date().toISOString();
    const txRef = db.collection('paymentTransactions').doc(txDocId);
    const auditRef = db.collection('auditLogs').doc(`audit_${orderDocId}_${Date.now()}`);

    tx.update(sitePublishedRef, {
      ticketedEvent: {
        ...ticketedEvent,
        categories: updatedCategories,
      },
      updatedAt: nowIso,
    });

    tx.set(orderRef, {
      id: orderDocId,
      referenceId: input.orderReferenceId,
      idempotencyKey: normalizedKey,
      eventId: input.eventId,
      eventTitle: ticketedEvent.title ?? input.eventId,
      categoryId: authoritative.category.id,
      categoryName: authoritative.category.name,
      quantity: authoritative.quantity,
      unitPriceInr: authoritative.unitPriceInr,
      unitPricePaise: authoritative.unitPricePaise,
      subtotalInr: authoritative.subtotalInr,
      subtotalPaise: authoritative.subtotalPaise,
      convenienceFeeEnabled: authoritative.convenienceFeeEnabled,
      convenienceFeeType: authoritative.convenienceFeeType,
      convenienceFeeApplication: authoritative.convenienceFeeApplication,
      convenienceFeeValue: authoritative.convenienceFeeValue,
      convenienceFeeInr: authoritative.convenienceFeeInr,
      convenienceFeePaise: authoritative.convenienceFeePaise,
      totalAmountInr: authoritative.totalAmountInr,
      totalAmountPaise: authoritative.totalAmountPaise,
      currency: 'INR',
      attendeeName,
      attendeeEmail,
      attendeePhone,
      status: 'pending',
      paymentStatus: 'pending',
      paymentTransactionId: txDocId,
      createdAt: nowIso,
      updatedAt: nowIso,
      updatedBy: 'ticketing-system',
    });

    tx.set(txRef, {
      id: txDocId,
      orderId: orderDocId,
      orderReferenceId: input.orderReferenceId,
      provider,
      providerOrderId: '',
      providerPaymentId: '',
      ticketSubtotalInr: authoritative.subtotalInr,
      ticketSubtotalPaise: authoritative.subtotalPaise,
      convenienceFeeInr: authoritative.convenienceFeeInr,
      convenienceFeePaise: authoritative.convenienceFeePaise,
      amountInr: authoritative.totalAmountInr,
      amountPaise: authoritative.totalAmountPaise,
      currency: 'INR',
      status: 'pending',
      reconciliationStatus: 'unreconciled',
      customerEmail: attendeeEmail,
      createdAt: nowIso,
      updatedAt: nowIso,
      updatedBy: 'ticketing-system',
    });

    tx.set(auditRef, {
      action: 'ticket.order_prepared',
      resourceType: 'ticketOrders',
      resourceId: orderDocId,
      actorUid: 'system',
      actorEmail: 'system@chenabmedia.in',
      actorRole: 'system',
      summary: `Prepared order ${input.orderReferenceId} (${authoritative.quantity}x ${authoritative.category.name}, subtotal INR ${authoritative.subtotalInr}, fee INR ${authoritative.convenienceFeeInr}, total INR ${authoritative.totalAmountInr})`,
      createdAt: nowIso,
    });

    return {
      idempotentReplay: false,
      orderId: orderDocId,
      transactionId: txDocId,
      unitPriceInr: authoritative.unitPriceInr,
      subtotalInr: authoritative.subtotalInr,
      convenienceFeeEnabled: authoritative.convenienceFeeEnabled,
      convenienceFeeType: authoritative.convenienceFeeType,
      convenienceFeeApplication: authoritative.convenienceFeeApplication,
      convenienceFeeValue: authoritative.convenienceFeeValue,
      convenienceFeeInr: authoritative.convenienceFeeInr,
      totalAmountInr: authoritative.totalAmountInr,
      amountSubunitsPaise: authoritative.amountSubunitsPaise,
      orderStatus: 'pending',
      paymentStatus: 'pending',
    };
  });
}

export interface ReconcileWebhookInput {
  orderId: string;
  transactionId: string;
  provider: string;
  providerOrderId: string;
  providerPaymentId: string;
  outcome: 'captured' | 'failed';
  expectedAmountSubunitsPaise: number;
}

export async function reconcileVerifiedWebhookTransaction(
  db: MinimalTicketingFirestore,
  input: ReconcileWebhookInput
): Promise<{
  applied: boolean;
  paymentStatus: PaymentTransactionStatus;
  orderStatus: TicketOrderStatus;
}> {
  return db.runTransaction(async (tx) => {
    const orderRef = db.collection('ticketOrders').doc(input.orderId);
    const txRef = db.collection('paymentTransactions').doc(input.transactionId);

    const [orderSnap, txSnap] = await Promise.all([tx.get(orderRef), tx.get(txRef)]);
    if (!orderSnap.exists || !txSnap.exists) {
      throw new PaymentPreparationError(
        'TICKET_TRANSACTION_NOT_FOUND',
        'Matching ticket order or payment transaction record was not found.',
        404
      );
    }

    const orderData = orderSnap.data() ?? {};
    const txData = txSnap.data() ?? {};

    const expectedAmountPaise =
      typeof txData.amountPaise === 'number' && Number.isInteger(txData.amountPaise)
        ? txData.amountPaise
        : Math.round(Number(txData.amountInr ?? 0) * 100);
    if (expectedAmountPaise !== Math.round(input.expectedAmountSubunitsPaise)) {
      throw new PaymentPreparationError(
        'WEBHOOK_AMOUNT_MISMATCH',
        'Webhook payment amount does not match authoritative server order total.',
        409
      );
    }

    const currentStatus = (txData.status as PaymentTransactionStatus) ?? 'pending';
    const transition = transitionPaymentStatus(currentStatus, input.outcome);
    if (!transition.allowed) {
      throw new PaymentPreparationError('DUPLICATE_OR_INVALID_WEBHOOK', transition.reason, 409);
    }

    const nowIso = new Date().toISOString();
    const nextOrderStatus: TicketOrderStatus =
      input.outcome === 'captured' ? 'confirmed' : 'cancelled';

    if (input.outcome === 'failed') {
      const sitePublishedRef = db.collection('sitePages').doc('published');
      const siteSnap = await tx.get(sitePublishedRef);
      const siteData = siteSnap.exists ? siteSnap.data() : undefined;
      const ticketedEvent = (siteData?.ticketedEvent ?? undefined) as
        | { id?: string; categories?: TicketCategory[] }
        | undefined;
      const quantity = Number(orderData.quantity ?? 0);
      const categoryId = String(orderData.categoryId ?? '');

      if (ticketedEvent && ticketedEvent.id === orderData.eventId && Array.isArray(ticketedEvent.categories)) {
        tx.update(sitePublishedRef, {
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

    tx.update(txRef, {
      provider: input.provider,
      providerOrderId: input.providerOrderId,
      providerPaymentId: input.providerPaymentId,
      status: transition.status,
      reconciliationStatus: input.outcome === 'captured' ? 'matched' : 'resolved',
      updatedAt: nowIso,
      updatedBy: 'payment-webhook',
    });

    tx.update(orderRef, {
      status: nextOrderStatus,
      paymentStatus: transition.status,
      updatedAt: nowIso,
      updatedBy: 'payment-webhook',
    });

    return {
      applied: true,
      paymentStatus: transition.status,
      orderStatus: nextOrderStatus,
    };
  });
}
