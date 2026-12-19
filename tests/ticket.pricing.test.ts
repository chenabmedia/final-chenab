import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  buildDefaultTicketCategories,
  calculateTicketPricingPaise,
  DEFAULT_CONVENIENCE_FEE_CONFIG,
  FEE_DISABLED_CONFIG,
  normalizeConvenienceFeeConfig,
} from '../src/lib/ticketPricing';
import { validateAndSanitizeTicketedEvent } from '../src/server/payloadValidation';
import type {
  CashfreeApiTransport,
  CashfreeOrderApiResponse,
  CashfreePaymentAttempt,
  CashfreeRefundApiResponse,
} from '../src/server/cashfreeClient';
import type {
  MinimalTicketingDb,
  MinimalTicketingDbDocRef,
  MinimalTicketingDbDocSnap,
} from '../src/server/ticketIssuance';
import { calculateTicketOrder } from '../src/lib/validation';

function createInMemoryDb(seed: Record<string, Record<string, unknown>>) {
  const docs = new Map<string, Record<string, unknown>>();
  for (const [k, v] of Object.entries(seed)) {
    docs.set(k, structuredClone(v));
  }

  const makeSnap = (path: string, id: string): MinimalTicketingDbDocSnap => {
    const val = docs.get(path);
    return {
      exists: val !== undefined,
      id,
      data: () => (val ? structuredClone(val) : undefined),
    };
  };

  const makeRef = (collection: string, id: string): MinimalTicketingDbDocRef => ({
    id,
    path: `${collection}/${id}`,
  });

  const db: MinimalTicketingDb = {
    collection(name: string) {
      return {
        doc(id: string) {
          return makeRef(name, id);
        },
        where(field: string, _op: '==', value: unknown) {
          const execute = async (max?: number) => {
            const prefix = `${name}/`;
            const matches: MinimalTicketingDbDocSnap[] = [];
            for (const [path, data] of docs.entries()) {
              if (!path.startsWith(prefix)) continue;
              if (data[field] === value) {
                matches.push(makeSnap(path, path.slice(prefix.length)));
                if (max !== undefined && matches.length >= max) break;
              }
            }
            return { docs: matches };
          };
          return {
            limit(n: number) {
              return { get: () => execute(n) };
            },
            get: () => execute(),
          };
        },
      };
    },
    async runTransaction(fn) {
      const writes: Array<() => void> = [];
      const tx = {
        async get(ref: MinimalTicketingDbDocRef) {
          return makeSnap(ref.path, ref.id);
        },
        set(ref: MinimalTicketingDbDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          writes.push(() => {
            if (opts?.merge && docs.has(ref.path)) {
              docs.set(ref.path, { ...docs.get(ref.path), ...structuredClone(data) });
            } else {
              docs.set(ref.path, structuredClone(data));
            }
          });
        },
        update(ref: MinimalTicketingDbDocRef, data: Record<string, unknown>) {
          writes.push(() => {
            const current = docs.get(ref.path) ?? {};
            docs.set(ref.path, { ...current, ...structuredClone(data) });
          });
        },
      };
      const result = await fn(tx);
      for (const apply of writes) apply();
      return result;
    },
  };

  return { db, docs };
}

function createFakeEnv() {
  return {
    NODE_ENV: 'test',
    DISABLE_VITE_MIDDLEWARE: 'true',
    PAYMENT_GATEWAY_PROVIDER: 'cashfree',
    PAYMENT_CHECKOUT_ENABLED: 'true',
    CASHFREE_ENV: 'sandbox',
    CASHFREE_CLIENT_ID: 'TEST_CF_CLIENT_ID',
    CASHFREE_CLIENT_SECRET: 'TEST_CF_CLIENT_SECRET',
    CASHFREE_WEBHOOK_SECRET: 'TEST_CF_WEBHOOK_SECRET',
    CASHFREE_API_VERSION: '2025-01-01',
    CASHFREE_RETURN_URL_BASE: 'https://chenabmedia.in',
    CASHFREE_WEBHOOK_URL_BASE: 'https://chenab.onrender.com',
    RESEND_API_KEY: 're_test_key_123',
    RESEND_FROM_EMAIL: 'CHENAB Media <tickets@chenabmedia.in>',
  };
}

function signWebhook(rawBody: string, timestamp: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`)
    .digest('base64');
}

interface CfState {
  orders: Map<string, CashfreeOrderApiResponse>;
  payments: Map<string, CashfreePaymentAttempt[]>;
  refunds: Map<string, CashfreeRefundApiResponse>;
  lastOrderAmount?: number;
  lastRefundAmount?: number;
}

function createCfTransport(state: CfState): CashfreeApiTransport {
  return {
    async createOrder(input) {
      state.lastOrderAmount = input.amountInr;
      const order: CashfreeOrderApiResponse = {
        cf_order_id: `cf_${state.orders.size + 1}`,
        order_id: input.orderId,
        order_amount: input.amountInr,
        order_currency: 'INR',
        order_status: 'ACTIVE',
        payment_session_id: `sess_${input.orderId}`,
        order_expiry_time: input.orderExpiryTime,
      };
      state.orders.set(input.orderId, order);
      state.payments.set(input.orderId, []);
      return order;
    },
    async getOrder(orderId) {
      const order = state.orders.get(orderId);
      if (!order) throw new Error(`Missing order ${orderId}`);
      return order;
    },
    async getOrderPayments(orderId) {
      return state.payments.get(orderId) ?? [];
    },
    async createRefund(input) {
      state.lastRefundAmount = input.refundAmountInr;
      const refund: CashfreeRefundApiResponse = {
        cf_refund_id: `cfref_${state.refunds.size + 1}`,
        order_id: input.orderId,
        refund_id: input.refundId,
        refund_amount: input.refundAmountInr,
        refund_currency: 'INR',
        refund_status: 'SUCCESS',
        refund_note: input.refundNote,
      };
      state.refunds.set(`${input.orderId}:${input.refundId}`, refund);
      return refund;
    },
    async getRefund(orderId, refundId) {
      const refund = state.refunds.get(`${orderId}:${refundId}`);
      if (!refund) throw new Error(`Missing refund ${refundId}`);
      return refund;
    },
  };
}

async function withServer(
  db: MinimalTicketingDb,
  cfState: CfState,
  sentEmails: Array<Record<string, unknown>>,
  run: (baseUrl: string) => Promise<void>
) {
  process.env.SKIP_SERVER_AUTO_START = 'true';
  process.env.DISABLE_VITE_MIDDLEWARE = 'true';
  const { createAppServer } = await import('../server');
  const app = await createAppServer({
    ticketingDb: db,
    cashfreeTransport: createCfTransport(cfState),
    env: createFakeEnv(),
    authVerifier: async (token) => {
      if (token === 'admin-token') {
        return {
          ok: true as const,
          actor: {
            uid: 'admin_1',
            email: 'admin@chenabmedia.in',
            displayName: 'Admin',
            role: 'super_admin' as const,
            isBootstrapped: true,
          },
          decoded: {
            uid: 'admin_1',
            email: 'admin@chenabmedia.in',
            email_verified: true,
          } as DecodedIdToken,
        };
      }
      return { ok: false as const, status: 401 as const, code: 'UNAUTHORIZED', error: 'Unauthorized' };
    },
    resendFetch: async (_url, init) => {
      sentEmails.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: `em_${sentEmails.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeDefaultShowSeed() {
  return {
    'sitePages/published': {
      ticketedEvent: {
        id: 'evt_pricing_2027',
        title: 'CHENAB Showcase 2027',
        date: '2027-03-10',
        venueName: 'Jammu Auditorium',
        categories: buildDefaultTicketCategories(),
        // Intentionally omit convenienceFee on seed to also verify safe default ₹10/ticket!
      },
    },
  };
}

test('Scenarios 1, 2, 3: Default ticket tiers with default ₹10 fixed per-ticket convenience fee', () => {
  const categories = buildDefaultTicketCategories();
  assert.equal(DEFAULT_CONVENIENCE_FEE_CONFIG.enabled, true);
  assert.equal(DEFAULT_CONVENIENCE_FEE_CONFIG.type, 'fixed');
  assert.equal(DEFAULT_CONVENIENCE_FEE_CONFIG.value, 10);
  assert.equal(DEFAULT_CONVENIENCE_FEE_CONFIG.application, 'per_ticket');

  // 1. Standard: ₹149 + ₹10 = ₹159
  const std = calculateTicketOrder(categories, 'standard', 1, normalizeConvenienceFeeConfig(undefined));
  assert.ok(std);
  assert.equal(std.unitPriceInr, 149);
  assert.equal(std.subtotalInr, 149);
  assert.equal(std.convenienceFeeInr, 10);
  assert.equal(std.totalAmountInr, 159);
  assert.equal(std.totalAmountPaise, 15900);

  // 2. Premium: ₹249 + ₹10 = ₹259
  const prem = calculateTicketOrder(categories, 'premium', 1, DEFAULT_CONVENIENCE_FEE_CONFIG);
  assert.ok(prem);
  assert.equal(prem.unitPriceInr, 249);
  assert.equal(prem.subtotalInr, 249);
  assert.equal(prem.convenienceFeeInr, 10);
  assert.equal(prem.totalAmountInr, 259);
  assert.equal(prem.totalAmountPaise, 25900);

  // 3. VIP: ₹329 + ₹10 = ₹339
  const vip = calculateTicketOrder(categories, 'vip', 1, DEFAULT_CONVENIENCE_FEE_CONFIG);
  assert.ok(vip);
  assert.equal(vip.unitPriceInr, 329);
  assert.equal(vip.subtotalInr, 329);
  assert.equal(vip.convenienceFeeInr, 10);
  assert.equal(vip.totalAmountInr, 339);
  assert.equal(vip.totalAmountPaise, 33900);
});

test('Scenarios 4, 5, 6: Multiple tickets, per-ticket vs per-booking, percentage fee in integer paise, and disabled fee', () => {
  // 4. Multiple tickets with per-ticket fixed fee: 3 * ₹149 + 3 * ₹10 = ₹477
  const multiPerTicket = calculateTicketPricingPaise({
    unitPriceInr: 149,
    quantity: 3,
    feeConfig: { enabled: true, type: 'fixed', value: 10, application: 'per_ticket' },
  });
  assert.equal(multiPerTicket.subtotalPaise, 44700);
  assert.equal(multiPerTicket.convenienceFeePaise, 3000);
  assert.equal(multiPerTicket.totalAmountPaise, 47700);
  assert.equal(multiPerTicket.totalAmountInr, 477);

  // Contrast: per-booking fixed fee: 3 * ₹149 + ₹10 = ₹457
  const multiPerBooking = calculateTicketPricingPaise({
    unitPriceInr: 149,
    quantity: 3,
    feeConfig: { enabled: true, type: 'fixed', value: 10, application: 'per_booking' },
  });
  assert.equal(multiPerBooking.subtotalPaise, 44700);
  assert.equal(multiPerBooking.convenienceFeePaise, 1000);
  assert.equal(multiPerBooking.totalAmountPaise, 45700);
  assert.equal(multiPerBooking.totalAmountInr, 457);

  // 5. Percentage fee in integer paise (2.5% per ticket on ₹149 = 373 paise/ticket -> 746 paise for 2)
  const pctPerTicket = calculateTicketPricingPaise({
    unitPriceInr: 149,
    quantity: 2,
    feeConfig: { enabled: true, type: 'percentage', value: 2.5, application: 'per_ticket' },
  });
  assert.equal(pctPerTicket.subtotalPaise, 29800);
  assert.equal(pctPerTicket.convenienceFeePerUnitPaise, 373);
  assert.equal(pctPerTicket.convenienceFeePaise, 746);
  assert.equal(pctPerTicket.convenienceFeeInr, 7.46);
  assert.equal(pctPerTicket.totalAmountPaise, 30546);
  assert.equal(pctPerTicket.totalAmountInr, 305.46);

  // Percentage per booking (2.5% of ₹298 = 745 paise = ₹7.45)
  const pctPerBooking = calculateTicketPricingPaise({
    unitPriceInr: 149,
    quantity: 2,
    feeConfig: { enabled: true, type: 'percentage', value: 2.5, application: 'per_booking' },
  });
  assert.equal(pctPerBooking.convenienceFeePaise, 745);
  assert.equal(pctPerBooking.convenienceFeeInr, 7.45);
  assert.equal(pctPerBooking.totalAmountPaise, 30545);
  assert.equal(pctPerBooking.totalAmountInr, 305.45);

  // 6. Disabled convenience fee
  const disabled = calculateTicketPricingPaise({
    unitPriceInr: 249,
    quantity: 2,
    feeConfig: FEE_DISABLED_CONFIG,
  });
  assert.equal(disabled.subtotalPaise, 49800);
  assert.equal(disabled.convenienceFeePaise, 0);
  assert.equal(disabled.totalAmountPaise, 49800);
  assert.equal(disabled.totalAmountInr, 498);
});

test('Payload validation accepts valid convenienceFee and rejects out-of-range/unknown fields', () => {
  const valid = validateAndSanitizeTicketedEvent(
    {
      id: 'evt_1',
      title: 'Show',
      categories: buildDefaultTicketCategories(),
      convenienceFee: { enabled: true, type: 'percentage', value: 2.5, application: 'per_ticket' },
    },
    { allowLocalDevUrls: true }
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.ticketedEvent.convenienceFee, {
      enabled: true,
      type: 'percentage',
      value: 2.5,
      application: 'per_ticket',
    });
  }

  const overPercent = validateAndSanitizeTicketedEvent(
    {
      id: 'evt_1',
      title: 'Show',
      categories: buildDefaultTicketCategories(),
      convenienceFee: { enabled: true, type: 'percentage', value: 150, application: 'per_ticket' },
    },
    { allowLocalDevUrls: true }
  );
  assert.equal(overPercent.ok, false);

  const extraField = validateAndSanitizeTicketedEvent(
    {
      id: 'evt_1',
      title: 'Show',
      categories: buildDefaultTicketCategories(),
      convenienceFee: {
        enabled: true,
        type: 'fixed',
        value: 10,
        application: 'per_ticket',
        hack: true,
      },
    },
    { allowLocalDevUrls: true }
  );
  assert.equal(extraField.ok, false);
});

test('Scenarios 7, 8, 9, 10, 11, 12: End-to-end tampering rejection, price history, decimal pct fee verification, duplicate webhooks, failed/cancelled, and refund invalidation', async () => {
  const { db, docs } = createInMemoryDb(makeDefaultShowSeed());
  const cfState: CfState = {
    orders: new Map(),
    payments: new Map(),
    refunds: new Map(),
  };
  const sentEmails: Array<Record<string, unknown>> = [];
  const secret = createFakeEnv().CASHFREE_WEBHOOK_SECRET;

  await withServer(db, cfState, sentEmails, async (baseUrl) => {
    // 8. Client attempts to manipulate unit price, convenience fee, and total amount
    const createRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_pricing_tamper_001',
      },
      body: JSON.stringify({
        eventId: 'evt_pricing_2027',
        categoryId: 'standard',
        quantity: 2,
        unitPriceInr: 1,
        convenienceFeeInr: 0,
        convenienceFeeEnabled: false,
        totalAmountInr: 2,
        amountInr: 2,
        attendeeName: 'Aarav Mir',
        attendeeEmail: 'aarav@example.com',
        attendeePhone: '+91 9876543210',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      orderId: string;
      statusToken: string;
      unitPriceInr: number;
      subtotalInr: number;
      convenienceFeeInr: number;
      amountInr: number;
      amountPaise: number;
    };
    // Server must enforce 2 * ₹149 + 2 * ₹10 = ₹318
    assert.equal(created.unitPriceInr, 149);
    assert.equal(created.subtotalInr, 298);
    assert.equal(created.convenienceFeeInr, 20);
    assert.equal(created.amountInr, 318);
    assert.equal(created.amountPaise, 31800);
    assert.equal(cfState.lastOrderAmount, 318);

    // Check pricing snapshot persisted on ticketOrders & paymentTransactions
    const savedOrder = docs.get(`ticketOrders/${created.orderId}`)!;
    assert.equal(savedOrder.unitPricePaise, 14900);
    assert.equal(savedOrder.subtotalPaise, 29800);
    assert.equal(savedOrder.convenienceFeeEnabled, true);
    assert.equal(savedOrder.convenienceFeeType, 'fixed');
    assert.equal(savedOrder.convenienceFeeApplication, 'per_ticket');
    assert.equal(savedOrder.convenienceFeeValue, 10);
    assert.equal(savedOrder.convenienceFeePaise, 2000);
    assert.equal(savedOrder.totalAmountPaise, 31800);

    const savedTx = docs.get(`paymentTransactions/${String(savedOrder.paymentTransactionId)}`)!;
    assert.equal(savedTx.ticketSubtotalInr, 298);
    assert.equal(savedTx.convenienceFeeInr, 20);
    assert.equal(savedTx.amountInr, 318);
    assert.equal(savedTx.amountPaise, 31800);

    // 10 & 11. Successful Cashfree payment + duplicate webhook idempotency + unique tickets
    cfState.orders.set(created.orderId, {
      ...cfState.orders.get(created.orderId)!,
      order_status: 'PAID',
    });
    cfState.payments.set(created.orderId, [
      {
        cf_payment_id: 'cf_pay_pricing_1',
        order_id: created.orderId,
        payment_amount: 318,
        payment_currency: 'INR',
        payment_status: 'SUCCESS',
      },
    ]);

    const successBody = JSON.stringify({
      type: 'PAYMENT_SUCCESS_WEBHOOK',
      data: {
        order: { order_id: created.orderId, order_amount: 318, order_currency: 'INR' },
        payment: {
          cf_payment_id: 'cf_pay_pricing_1',
          payment_amount: 318,
          payment_currency: 'INR',
          payment_status: 'SUCCESS',
        },
      },
    });
    const ts = String(Date.now());
    const sig = signWebhook(successBody, ts, secret);

    const hook1 = await fetch(`${baseUrl}/api/payments/cashfree/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-timestamp': ts,
        'x-webhook-signature': sig,
      },
      body: successBody,
    });
    assert.equal(hook1.status, 200);
    const hook1Json = (await hook1.json()) as { ok: boolean; duplicate: boolean; ticketCount: number };
    assert.equal(hook1Json.ok, true);
    assert.equal(hook1Json.duplicate, false);
    assert.equal(hook1Json.ticketCount, 2);

    // Duplicate webhook delivers no duplicate tickets or emails
    const hook2 = await fetch(`${baseUrl}/api/payments/cashfree/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-timestamp': ts,
        'x-webhook-signature': sig,
      },
      body: successBody,
    });
    assert.equal(hook2.status, 200);
    const hook2Json = (await hook2.json()) as { duplicate: boolean; ticketCount: number };
    assert.equal(hook2Json.duplicate, true);
    assert.equal(hook2Json.ticketCount, 2);
    assert.equal(sentEmails.length, 1);

    // 7. Admin changes ticket price & switches to percentage convenience fee (2.5% per booking)
    const currentSite = docs.get('sitePages/published')!;
    const currentShow = currentSite.ticketedEvent as Record<string, unknown>;
    docs.set('sitePages/published', {
      ...currentSite,
      ticketedEvent: {
        ...currentShow,
        categories: (currentShow.categories as Array<Record<string, unknown>>).map((c) =>
          c.id === 'standard' ? { ...c, priceInr: 199 } : c
        ),
        convenienceFee: {
          enabled: true,
          type: 'percentage',
          value: 2.5,
          application: 'per_booking',
        },
      },
    });

    // Historical order MUST preserve ₹149 + ₹10 = ₹318 snapshot!
    const histVerify = await fetch(`${baseUrl}/api/tickets/verify-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: created.orderId, statusToken: created.statusToken }),
    });
    const histJson = (await histVerify.json()) as {
      unitPriceInr: number;
      subtotalInr: number;
      convenienceFeeInr: number;
      totalAmountInr: number;
      ticketIds: string[];
    };
    assert.equal(histJson.unitPriceInr, 149);
    assert.equal(histJson.subtotalInr, 298);
    assert.equal(histJson.convenienceFeeInr, 20);
    assert.equal(histJson.totalAmountInr, 318);
    assert.equal(histJson.ticketIds.length, 2);

    // New booking uses updated ₹199 + 2.5% per booking (₹4.98) = ₹203.98 (exact paise!)
    const pctRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_pct_decimal_002',
      },
      body: JSON.stringify({
        eventId: 'evt_pricing_2027',
        categoryId: 'standard',
        quantity: 1,
        attendeeName: 'Zoya Khan',
        attendeeEmail: 'zoya@example.com',
        attendeePhone: '9876543211',
      }),
    });
    assert.equal(pctRes.status, 201);
    const pctOrder = (await pctRes.json()) as {
      orderId: string;
      statusToken: string;
      subtotalInr: number;
      convenienceFeeInr: number;
      amountInr: number;
      amountPaise: number;
    };
    assert.equal(pctOrder.subtotalInr, 199);
    assert.equal(pctOrder.convenienceFeeInr, 4.98);
    assert.equal(pctOrder.amountInr, 203.98);
    assert.equal(pctOrder.amountPaise, 20398);

    // Verify decimal paise payment succeeds (regression guard against Math.round dropping .98!)
    cfState.orders.set(pctOrder.orderId, {
      ...cfState.orders.get(pctOrder.orderId)!,
      order_status: 'PAID',
    });
    cfState.payments.set(pctOrder.orderId, [
      {
        cf_payment_id: 'cf_pay_pct_98',
        order_id: pctOrder.orderId,
        payment_amount: 203.98,
        payment_currency: 'INR',
        payment_status: 'SUCCESS',
      },
    ]);
    const pctVerifyRes = await fetch(`${baseUrl}/api/tickets/verify-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: pctOrder.orderId, statusToken: pctOrder.statusToken }),
    });
    assert.equal(pctVerifyRes.status, 200);
    const pctVerify = (await pctVerifyRes.json()) as { status: string; totalAmountInr: number; ticketIds: string[] };
    assert.equal(pctVerify.status, 'confirmed');
    assert.equal(pctVerify.totalAmountInr, 203.98);
    assert.equal(pctVerify.ticketIds.length, 1);

    // 12. Refund uses exact recorded transaction amount (203.98) and invalidates issued ticket
    const pctTxId = String(docs.get(`ticketOrders/${pctOrder.orderId}`)?.paymentTransactionId);
    const refundRes = await fetch(`${baseUrl}/api/admin/payments/${pctTxId}/refund`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
      },
      body: JSON.stringify({ refundReason: 'Event change' }),
    });
    assert.equal(refundRes.status, 200);
    const refundJson = (await refundRes.json()) as {
      paymentStatus: string;
      orderStatus: string;
      invalidatedTicketCount: number;
    };
    assert.equal(cfState.lastRefundAmount, 203.98);
    assert.equal(refundJson.paymentStatus, 'refunded');
    assert.equal(refundJson.orderStatus, 'refunded');
    assert.equal(refundJson.invalidatedTicketCount, 1);
    assert.equal(docs.get(`issuedTickets/${pctVerify.ticketIds[0]}`)?.status, 'refunded');

    // 9. Failed / cancelled payment releases inventory cleanly
    const availBeforeFail = (
      (docs.get('sitePages/published')?.ticketedEvent as {
        categories: Array<{ id: string; availableQuantity: number }>;
      }).categories.find((c) => c.id === 'standard')!
    ).availableQuantity;

    const failOrderRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_fail_cancel_003',
      },
      body: JSON.stringify({
        eventId: 'evt_pricing_2027',
        categoryId: 'standard',
        quantity: 2,
        attendeeName: 'Kabir Dar',
        attendeeEmail: 'kabir@example.com',
        attendeePhone: '9876543212',
      }),
    });
    assert.equal(failOrderRes.status, 201);
    const failOrder = (await failOrderRes.json()) as { orderId: string };
    const failBody = JSON.stringify({
      type: 'PAYMENT_FAILED_WEBHOOK',
      data: {
        order: { order_id: failOrder.orderId, order_amount: 402.98, order_currency: 'INR' },
        payment: { cf_payment_id: 'cf_fail_3', payment_status: 'FAILED', payment_message: 'Cancelled' },
      },
    });
    const ts2 = String(Date.now());
    const failHook = await fetch(`${baseUrl}/api/payments/cashfree/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-timestamp': ts2,
        'x-webhook-signature': signWebhook(failBody, ts2, secret),
      },
      body: failBody,
    });
    assert.equal(failHook.status, 200);
    assert.equal(docs.get(`ticketOrders/${failOrder.orderId}`)?.status, 'cancelled');
    const availAfterFail = (
      (docs.get('sitePages/published')?.ticketedEvent as {
        categories: Array<{ id: string; availableQuantity: number }>;
      }).categories.find((c) => c.id === 'standard')!
    ).availableQuantity;
    assert.equal(availAfterFail, availBeforeFail);
  });
});
