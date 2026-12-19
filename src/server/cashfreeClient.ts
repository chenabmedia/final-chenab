import crypto from 'node:crypto';
import { PaymentPreparationError } from './ticketingPayments';

export type CashfreeEnvironment = 'sandbox' | 'production';

export const DEFAULT_CASHFREE_API_VERSION = '2025-01-01';
const CASHFREE_REQUEST_TIMEOUT_MS = 12_000;

export interface CashfreeConfig {
  enabled: boolean;
  provider: string;
  environment: CashfreeEnvironment;
  apiVersion: string;
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  returnUrlBase: string;
  webhookUrlBase: string;
  configured: boolean;
  reason?: string;
}

export interface PublicPaymentConfig {
  provider: 'cashfree' | null;
  environment: CashfreeEnvironment;
  configured: boolean;
  checkoutEnabled: boolean;
  mode: 'approval-pending' | 'configured';
  message: string;
}

export function getCashfreeConfig(
  env: Record<string, string | undefined> = process.env
): CashfreeConfig {
  const provider = (env.PAYMENT_GATEWAY_PROVIDER ?? '').trim().toLowerCase();
  const flagEnabled = (env.PAYMENT_CHECKOUT_ENABLED ?? '').trim().toLowerCase() === 'true';
  const rawEnv = (env.CASHFREE_ENV ?? 'sandbox').trim().toLowerCase();
  const environment: CashfreeEnvironment = rawEnv === 'production' ? 'production' : 'sandbox';
  const apiVersion = (env.CASHFREE_API_VERSION ?? DEFAULT_CASHFREE_API_VERSION).trim() || DEFAULT_CASHFREE_API_VERSION;
  const baseUrl =
    environment === 'production'
      ? 'https://api.cashfree.com/pg'
      : 'https://sandbox.cashfree.com/pg';

  const clientId = (env.CASHFREE_CLIENT_ID ?? '').trim();
  const clientSecret = (env.CASHFREE_CLIENT_SECRET ?? '').trim();
  const webhookSecret = (env.CASHFREE_WEBHOOK_SECRET ?? '').trim() || clientSecret;
  const returnUrlBase = (env.CASHFREE_RETURN_URL_BASE ?? 'https://chenabmedia.in')
    .trim()
    .replace(/\/+$/, '');
  const webhookUrlBase = (env.CASHFREE_WEBHOOK_URL_BASE ?? '').trim().replace(/\/+$/, '');

  let reason: string | undefined;
  if (provider !== 'cashfree') {
    reason = 'PAYMENT_GATEWAY_PROVIDER is not set to "cashfree".';
  } else if (!clientId || !clientSecret) {
    reason = 'Missing CASHFREE_CLIENT_ID or CASHFREE_CLIENT_SECRET.';
  } else if (rawEnv !== 'sandbox' && rawEnv !== 'production') {
    reason = 'CASHFREE_ENV must be either "sandbox" or "production".';
  }

  const configured = Boolean(provider === 'cashfree' && clientId && clientSecret && !reason);
  const enabled = Boolean(flagEnabled && configured);

  return {
    enabled,
    provider,
    environment,
    apiVersion,
    baseUrl,
    clientId,
    clientSecret,
    webhookSecret,
    returnUrlBase,
    webhookUrlBase,
    configured,
    ...(reason ? { reason } : {}),
  };
}

export function getPublicCashfreeStatus(
  env: Record<string, string | undefined> = process.env
): PublicPaymentConfig {
  const cfg = getCashfreeConfig(env);
  if (cfg.enabled) {
    return {
      provider: 'cashfree',
      environment: cfg.environment,
      configured: true,
      checkoutEnabled: true,
      mode: 'configured',
      message:
        cfg.environment === 'sandbox'
          ? 'Cashfree Payments (Sandbox Mode) is active for test ticket bookings. No real money is charged.'
          : 'Secure online checkout powered by Cashfree Payments.',
    };
  }

  if (cfg.provider === 'cashfree' && cfg.configured) {
    return {
      provider: 'cashfree',
      environment: cfg.environment,
      configured: true,
      checkoutEnabled: false,
      mode: 'configured',
      message: `Cashfree Payments (${cfg.environment}) credentials are configured, but online checkout is currently paused.`,
    };
  }

  return {
    provider: null,
    environment: cfg.environment,
    configured: false,
    checkoutEnabled: false,
    mode: 'approval-pending',
    message:
      'Online ticketing checkout is disabled until Cashfree credentials and checkout activation are enabled. No payment is processed or stored here.',
  };
}

export function normalizeCashfreePhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length >= 10 && digits.length <= 15) return digits;
  throw new PaymentPreparationError(
    'INVALID_PHONE',
    'Enter a valid 10-digit mobile number for Cashfree checkout.',
    400
  );
}

export interface CashfreeOrderApiResponse {
  cf_order_id?: string | number;
  order_id: string;
  order_amount: number;
  order_currency: string;
  order_status: string;
  payment_session_id?: string;
  order_expiry_time?: string;
}

export interface CashfreePaymentAttempt {
  cf_payment_id?: string | number;
  order_id?: string;
  payment_amount?: number;
  payment_currency?: string;
  payment_status?: string;
  payment_message?: string;
  payment_group?: string;
  payment_completion_time?: string;
}

export interface CashfreeRefundApiResponse {
  cf_refund_id?: string | number;
  cf_payment_id?: string | number;
  order_id?: string;
  refund_id: string;
  refund_amount: number;
  refund_currency?: string;
  refund_status: string;
  refund_note?: string;
  status_description?: string;
}

export interface CashfreeApiTransport {
  createOrder(input: {
    orderId: string;
    amountInr: number;
    currency: 'INR';
    customerId: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    returnUrl: string;
    notifyUrl?: string;
    orderExpiryTime?: string;
    orderNote?: string;
  }): Promise<CashfreeOrderApiResponse>;
  getOrder(orderId: string): Promise<CashfreeOrderApiResponse>;
  getOrderPayments(orderId: string): Promise<CashfreePaymentAttempt[]>;
  createRefund(input: {
    orderId: string;
    refundId: string;
    refundAmountInr: number;
    refundNote?: string;
  }): Promise<CashfreeRefundApiResponse>;
  getRefund(orderId: string, refundId: string): Promise<CashfreeRefundApiResponse>;
}

async function callCashfreeJson<T>(
  cfg: CashfreeConfig,
  method: 'GET' | 'POST',
  endpointPath: string,
  body?: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  if (!cfg.configured) {
    throw new PaymentPreparationError(
      'CASHFREE_NOT_CONFIGURED',
      'Cashfree payment gateway credentials are not configured on the server.',
      503
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CASHFREE_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(`${cfg.baseUrl}${endpointPath}`, {
      method,
      headers: {
        'x-client-id': cfg.clientId,
        'x-client-secret': cfg.clientSecret,
        'x-api-version': cfg.apiVersion,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed: Record<string, unknown> | unknown[] | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown> | unknown[]) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const apiMsg =
        parsed && !Array.isArray(parsed) && typeof parsed.message === 'string'
          ? parsed.message.slice(0, 200)
          : `Cashfree API request failed (${response.status}).`;
      const apiCode =
        parsed && !Array.isArray(parsed) && typeof parsed.code === 'string'
          ? parsed.code
          : 'CASHFREE_API_ERROR';
      throw new PaymentPreparationError(
        apiCode,
        apiMsg,
        response.status >= 400 && response.status < 500 ? 400 : 502
      );
    }

    if (parsed === null) {
      throw new PaymentPreparationError(
        'CASHFREE_INVALID_RESPONSE',
        'Cashfree returned an empty or malformed response.',
        502
      );
    }

    return parsed as T;
  } catch (error) {
    if (error instanceof PaymentPreparationError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new PaymentPreparationError(
        'CASHFREE_TIMEOUT',
        'Cashfree payment service timed out. Please retry verification shortly.',
        504
      );
    }
    throw new PaymentPreparationError(
      'CASHFREE_NETWORK_ERROR',
      'Unable to reach Cashfree payment service.',
      502
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function createCashfreeTransport(
  cfg: CashfreeConfig = getCashfreeConfig(),
  fetchImpl: typeof fetch = fetch
): CashfreeApiTransport {
  return {
    async createOrder(input) {
      const payload: Record<string, unknown> = {
        order_id: input.orderId,
        order_amount: Number(input.amountInr.toFixed(2)),
        order_currency: 'INR',
        customer_details: {
          customer_id: input.customerId.slice(0, 50),
          customer_name: input.customerName.slice(0, 100),
          customer_email: input.customerEmail.slice(0, 120),
          customer_phone: normalizeCashfreePhone(input.customerPhone),
        },
        order_meta: {
          return_url: input.returnUrl,
          ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}),
        },
        ...(input.orderExpiryTime ? { order_expiry_time: input.orderExpiryTime } : {}),
        ...(input.orderNote ? { order_note: input.orderNote.slice(0, 200) } : {}),
      };
      return callCashfreeJson<CashfreeOrderApiResponse>(cfg, 'POST', '/orders', payload, fetchImpl);
    },

    async getOrder(orderId) {
      return callCashfreeJson<CashfreeOrderApiResponse>(
        cfg,
        'GET',
        `/orders/${encodeURIComponent(orderId)}`,
        undefined,
        fetchImpl
      );
    },

    async getOrderPayments(orderId) {
      const data = await callCashfreeJson<CashfreePaymentAttempt[]>(
        cfg,
        'GET',
        `/orders/${encodeURIComponent(orderId)}/payments`,
        undefined,
        fetchImpl
      );
      return Array.isArray(data) ? data : [];
    },

    async createRefund(input) {
      return callCashfreeJson<CashfreeRefundApiResponse>(
        cfg,
        'POST',
        `/orders/${encodeURIComponent(input.orderId)}/refunds`,
        {
          refund_id: input.refundId,
          refund_amount: Number(input.refundAmountInr.toFixed(2)),
          ...(input.refundNote ? { refund_note: input.refundNote.slice(0, 250) } : {}),
        },
        fetchImpl
      );
    },

    async getRefund(orderId, refundId) {
      return callCashfreeJson<CashfreeRefundApiResponse>(
        cfg,
        'GET',
        `/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundId)}`,
        undefined,
        fetchImpl
      );
    },
  };
}

/**
 * Verifies Cashfree webhook HMAC-SHA256 Base64 signature over exact raw body:
 * Base64(HMAC-SHA256(secret, timestamp + rawBody))
 * Uses crypto.timingSafeEqual to prevent timing side-channels.
 */
export function verifyCashfreeWebhookSignature(input: {
  rawBody: Buffer | string;
  timestamp: string | undefined;
  signature: string | undefined;
  secret: string | undefined;
}): boolean {
  const secret = (input.secret ?? '').trim();
  const timestamp = (input.timestamp ?? '').trim();
  const receivedSignature = (input.signature ?? '').trim();

  if (!secret || !timestamp || !receivedSignature) {
    return false;
  }

  const rawBodyBuf = Buffer.isBuffer(input.rawBody)
    ? input.rawBody
    : Buffer.from(input.rawBody, 'utf8');

  const signedPayload = Buffer.concat([Buffer.from(timestamp, 'utf8'), rawBodyBuf]);
  const expectedBase64 = crypto
    .createHmac('sha256', secret)
    .update(signedPayload)
    .digest('base64');

  const expectedBuf = Buffer.from(expectedBase64, 'utf8');
  const receivedBuf = Buffer.from(receivedSignature, 'utf8');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export interface ParsedCashfreeWebhookEvent {
  eventType: string;
  orderId: string;
  cfPaymentId: string;
  paymentAmountInr: number;
  paymentCurrency: string;
  paymentStatus: string;
  paymentMessage?: string;
  refundId?: string;
  refundStatus?: string;
  refundAmountInr?: number;
}

export function parseCashfreeWebhookEvent(
  rawBody: Buffer | string
): ParsedCashfreeWebhookEvent {
  const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new PaymentPreparationError('INVALID_WEBHOOK_JSON', 'Webhook body is not valid JSON.', 400);
  }

  const eventType = typeof parsed.type === 'string' ? parsed.type.trim().toUpperCase() : '';
  const data = (parsed.data && typeof parsed.data === 'object' ? parsed.data : {}) as Record<
    string,
    unknown
  >;
  const order = (data.order && typeof data.order === 'object' ? data.order : {}) as Record<
    string,
    unknown
  >;
  const payment = (data.payment && typeof data.payment === 'object'
    ? data.payment
    : {}) as Record<string, unknown>;
  const refund = (data.refund && typeof data.refund === 'object' ? data.refund : {}) as Record<
    string,
    unknown
  >;

  const orderId =
    typeof order.order_id === 'string'
      ? order.order_id.trim()
      : typeof refund.order_id === 'string'
        ? refund.order_id.trim()
        : '';

  if (!eventType || !orderId) {
    throw new PaymentPreparationError(
      'INVALID_WEBHOOK_PAYLOAD',
      'Webhook payload is missing event type or order_id.',
      400
    );
  }

  const cfPaymentId =
    payment.cf_payment_id !== undefined && payment.cf_payment_id !== null
      ? String(payment.cf_payment_id)
      : '';
  const paymentAmountRaw = Number(payment.payment_amount ?? order.order_amount ?? 0);
  const paymentCurrency =
    typeof payment.payment_currency === 'string'
      ? payment.payment_currency.trim().toUpperCase()
      : typeof order.order_currency === 'string'
        ? order.order_currency.trim().toUpperCase()
        : '';
  const paymentStatus =
    typeof payment.payment_status === 'string' ? payment.payment_status.trim().toUpperCase() : '';
  const paymentMessage =
    typeof payment.payment_message === 'string' ? payment.payment_message.slice(0, 240) : undefined;

  const refundId =
    typeof refund.refund_id === 'string' ? refund.refund_id.trim() : undefined;
  const refundStatus =
    typeof refund.refund_status === 'string' ? refund.refund_status.trim().toUpperCase() : undefined;
  const refundAmountInr =
    refund.refund_amount !== undefined ? Number(refund.refund_amount) : undefined;

  return {
    eventType,
    orderId,
    cfPaymentId,
    paymentAmountInr: Number.isFinite(paymentAmountRaw) ? paymentAmountRaw : 0,
    paymentCurrency,
    paymentStatus,
    ...(paymentMessage ? { paymentMessage } : {}),
    ...(refundId ? { refundId } : {}),
    ...(refundStatus ? { refundStatus } : {}),
    ...(refundAmountInr !== undefined && Number.isFinite(refundAmountInr)
      ? { refundAmountInr }
      : {}),
  };
}

export function buildVerifiedPaymentSummary(
  order: CashfreeOrderApiResponse,
  payments: CashfreePaymentAttempt[]
): {
  status: 'SUCCESS' | 'FAILED' | 'PENDING';
  cfPaymentId: string;
  amountInr: number;
  currency: string;
  message?: string;
} {
  const orderStatus = String(order.order_status ?? '').toUpperCase();
  const orderCurrency = String(order.order_currency ?? '').toUpperCase();
  const orderAmount = Number(order.order_amount ?? 0);

  const successPayment = payments.find(
    (p) => String(p.payment_status ?? '').toUpperCase() === 'SUCCESS'
  );
  if (orderStatus === 'PAID' || successPayment) {
    return {
      status: 'SUCCESS',
      cfPaymentId:
        successPayment?.cf_payment_id !== undefined ? String(successPayment.cf_payment_id) : '',
      amountInr:
        successPayment?.payment_amount !== undefined
          ? Number(successPayment.payment_amount)
          : orderAmount,
      currency: String(successPayment?.payment_currency ?? orderCurrency).toUpperCase(),
      message: successPayment?.payment_message,
    };
  }

  const latestPayment = payments[0];
  const latestStatus = String(latestPayment?.payment_status ?? '').toUpperCase();
  if (
    orderStatus === 'EXPIRED' ||
    orderStatus === 'TERMINATED' ||
    latestStatus === 'FAILED' ||
    latestStatus === 'USER_DROPPED' ||
    latestStatus === 'CANCELLED' ||
    latestStatus === 'VOID'
  ) {
    return {
      status: 'FAILED',
      cfPaymentId:
        latestPayment?.cf_payment_id !== undefined ? String(latestPayment.cf_payment_id) : '',
      amountInr: orderAmount,
      currency: orderCurrency,
      message: latestPayment?.payment_message || `Cashfree order status: ${orderStatus || latestStatus}`,
    };
  }

  return {
    status: 'PENDING',
    cfPaymentId:
      latestPayment?.cf_payment_id !== undefined ? String(latestPayment.cf_payment_id) : '',
    amountInr: orderAmount,
    currency: orderCurrency,
    message: latestPayment?.payment_message,
  };
}
