import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type {
  CashfreeApiTransport,
  CashfreeOrderApiResponse,
  CashfreePaymentAttempt,
  CashfreeRefundApiResponse,
} from '../src/server/cashfreeClient';
import {
  verifyCashfreeWebhookSignature,
} from '../src/server/cashfreeClient';
import {
  finalizeVerifiedPaymentAndIssueTickets,
  hashQrToken,
  releasePendingOrderInventory,
  type MinimalTicketingDb,
  type MinimalTicketingDbDocRef,
  type MinimalTicketingDbDocSnap,
} from '../src/server/ticketIssuance';

interface InMemoryStore {
  db: MinimalTicketingDb;
  docs: Map<string, Record<string, unknown>>;
}

function createInMemoryTicketingDb(
  seed?: Record<string, Record<string, unknown>>
): InMemoryStore {
  const docs = new Map<string, Record<string, unknown>>();
  if (seed) {
    for (const [k, v] of Object.entries(seed)) {
      docs.set(k, structuredClone(v));
    }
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

function makeSeedDocs(availableQuantity = 10) {
  return {
    'sitePages/published': {
      ticketedEvent: {
        id: 'evt_chenab_live_2027',
        title: 'CHENAB Valley Live Night',
        date: '2027-02-14',
        doorsOpen: 'Doors 18:30 IST',
        venueName: 'Bhaderwah Courtyard',
        venueAddress: 'Jammu & Kashmir',
        posterImage: 'https://ik.imagekit.io/chenab/poster.jpg',
        categories: [
          {
            id: 'cat_ga',
            name: 'General Admission',
            description: 'Standing floor',
            priceInr: 799,
            availableQuantity,
            maxPerOrder: 6,
          },
        ],
        convenienceFee: {
          enabled: false,
          type: 'fixed',
          value: 0,
          application: 'per_ticket',
        },
      },
    },
  };
}

function createFakeCashfreeEnv() {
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

function signCashfreeWebhook(rawBody: string, timestamp: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`)
    .digest('base64');
}

interface FakeCashfreeState {
  orders: Map<string, CashfreeOrderApiResponse>;
  payments: Map<string, CashfreePaymentAttempt[]>;
  refunds: Map<string, CashfreeRefundApiResponse>;
  createOrderCalls: number;
  createRefundCalls: number;
}

function createFakeCashfreeTransport(state: FakeCashfreeState): CashfreeApiTransport {
  return {
    async createOrder(input) {
      state.createOrderCalls += 1;
      const order: CashfreeOrderApiResponse = {
        cf_order_id: `cf_${state.createOrderCalls}`,
        order_id: input.orderId,
        order_amount: input.amountInr,
        order_currency: 'INR',
        order_status: 'ACTIVE',
        payment_session_id: `session_${input.orderId}_${state.createOrderCalls}`,
        order_expiry_time: input.orderExpiryTime,
      };
      state.orders.set(input.orderId, order);
      state.payments.set(input.orderId, []);
      return order;
    },
    async getOrder(orderId) {
      const order = state.orders.get(orderId);
      if (!order) throw new Error(`Missing fake order ${orderId}`);
      return order;
    },
    async getOrderPayments(orderId) {
      return state.payments.get(orderId) ?? [];
    },
    async createRefund(input) {
      state.createRefundCalls += 1;
      const refund: CashfreeRefundApiResponse = {
        cf_refund_id: `cfref_${state.createRefundCalls}`,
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
      if (!refund) throw new Error(`Missing fake refund ${refundId}`);
      return refund;
    },
  };
}

function extractRawQrTokensFromResendPayload(payload: Record<string, unknown>): string[] {
  // We capture the QR token directly via our test helper or assert PNG attachments exist.
  const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
  return attachments.map((a) => String((a as { filename?: string }).filename ?? ''));
}

async function withTestServer(
  opts: {
    store: InMemoryStore;
    cfState: FakeCashfreeState;
    sentEmails: Array<Record<string, unknown>>;
    env?: Record<string, string | undefined>;
  },
  run: (baseUrl: string) => Promise<void>
) {
  process.env.SKIP_SERVER_AUTO_START = 'true';
  process.env.DISABLE_VITE_MIDDLEWARE = 'true';
  const { createAppServer } = await import('../server');
  const app = await createAppServer({
    ticketingDb: opts.store.db,
    cashfreeTransport: createFakeCashfreeTransport(opts.cfState),
    env: opts.env ?? createFakeCashfreeEnv(),
    authVerifier: async (token) => {
      if (token === 'admin-token') {
        return {
          ok: true as const,
          actor: {
            uid: 'admin_uid_1',
            email: 'admin@chenabmedia.in',
            displayName: 'Admin',
            role: 'super_admin' as const,
            isBootstrapped: true,
          },
          decoded: {
            uid: 'admin_uid_1',
            email: 'admin@chenabmedia.in',
            email_verified: true,
          } as DecodedIdToken,
        };
      }
      return { ok: false as const, status: 401 as const, code: 'UNAUTHORIZED', error: 'Unauthorized' };
    },
    resendFetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      opts.sentEmails.push(body);
      return new Response(JSON.stringify({ id: `email_${opts.sentEmails.length}` }), {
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

test('Scenario 1, 5, 6, 7, 8 & 12: end-to-end sandbox checkout, tamper rejection, webhook HMAC, multi-ticket issuance & dedup', async () => {
  const store = createInMemoryTicketingDb(makeSeedDocs(10));
  const cfState: FakeCashfreeState = {
    orders: new Map(),
    payments: new Map(),
    refunds: new Map(),
    createOrderCalls: 0,
    createRefundCalls: 0,
  };
  const sentEmails: Array<Record<string, unknown>> = [];
  const env = createFakeCashfreeEnv();

  await withTestServer({ store, cfState, sentEmails, env }, async (baseUrl) => {
    // Config endpoint exposes zero secrets
    const cfgRes = await fetch(`${baseUrl}/api/tickets/config`);
    const cfgJson = (await cfgRes.json()) as Record<string, unknown>;
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgJson.provider, 'cashfree');
    assert.equal(cfgJson.environment, 'sandbox');
    assert.equal(cfgJson.checkoutEnabled, true);
    assert.equal('clientSecret' in cfgJson, false);

    // Client attempts to spoof amount: 1 INR instead of 3 * 799 = 2397 INR
    const createRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_multi_ticket_001',
      },
      body: JSON.stringify({
        eventId: 'evt_chenab_live_2027',
        categoryId: 'cat_ga',
        quantity: 3,
        amountInr: 1,
        attendeeName: 'Aarav Sharma',
        attendeeEmail: 'aarav@example.com',
        attendeePhone: '+91 9876543210',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      orderId: string;
      referenceId: string;
      paymentSessionId: string;
      amountInr: number;
      statusToken: string;
    };
    assert.equal(created.amountInr, 2397);
    assert.equal(cfState.orders.get(created.orderId)?.order_amount, 2397);

    // Inventory decremented 10 -> 7
    const siteEvent = store.docs.get('sitePages/published')?.ticketedEvent as {
      categories: Array<{ availableQuantity: number }>;
    };
    assert.equal(siteEvent.categories[0].availableQuantity, 7);

    // Scenario 12: Bad token cannot read order; unverified pending order issues ZERO tickets
    const badVerify = await fetch(`${baseUrl}/api/tickets/verify-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: created.orderId, statusToken: 'wrong-token-value-123456' }),
    });
    assert.equal(badVerify.status, 403);

    const pendingVerify = await fetch(`${baseUrl}/api/tickets/verify-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: created.orderId, statusToken: created.statusToken }),
    });
    const pendingData = (await pendingVerify.json()) as { status: string; ticketIds: string[] };
    assert.equal(pendingData.status, 'pending');
    assert.equal(pendingData.ticketIds.length, 0);

    // Scenario 6: Invalid webhook signature rejected with 401 before processing
    const webhookBody = JSON.stringify({
      type: 'PAYMENT_SUCCESS_WEBHOOK',
      data: {
        order: { order_id: created.orderId, order_amount: 2397, order_currency: 'INR' },
        payment: {
          cf_payment_id: 'cf_pay_999',
          payment_amount: 2397,
          payment_currency: 'INR',
          payment_status: 'SUCCESS',
        },
      },
    });
    const ts = String(Date.now());
    const badSigRes = await fetch(`${baseUrl}/api/payments/cashfree/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-timestamp': ts,
        'x-webhook-signature': 'invalid-base64-sig==',
      },
      body: webhookBody,
    });
    assert.equal(badSigRes.status, 401);

    // Mark Cashfree order as PAID (authoritative server lookup)
    cfState.orders.set(created.orderId, {
      ...cfState.orders.get(created.orderId)!,
      order_status: 'PAID',
    });
    cfState.payments.set(created.orderId, [
      {
        cf_payment_id: 'cf_pay_999',
        order_id: created.orderId,
        payment_amount: 2397,
        payment_currency: 'INR',
        payment_status: 'SUCCESS',
      },
    ]);

    // Send valid HMAC-SHA256 Base64 signed webhook
    const validSig = signCashfreeWebhook(webhookBody, ts, env.CASHFREE_WEBHOOK_SECRET);
    const okHook = await fetch(`${baseUrl}/api/payments/cashfree/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-timestamp': ts,
        'x-webhook-signature': validSig,
      },
      body: webhookBody,
    });
    assert.equal(okHook.status, 200);
    const okHookJson = (await okHook.json()) as { ok: boolean; duplicate: boolean; ticketCount: number };
    assert.equal(okHookJson.ok, true);
    assert.equal(okHookJson.duplicate, false);
    assert.equal(okHookJson.ticketCount, 3);

    // Scenario 7: Exactly 3 issued tickets stored, ONLY qrTokenHash persisted (no raw QR token!)
    const issuedDocs = [...store.docs.entries()].filter(([k]) => k.startsWith('issuedTickets/'));
    assert.equal(issuedDocs.length, 3);
    for (const [, doc] of issuedDocs) {
      assert.equal(typeof doc.qrTokenHash, 'string');
      assert.match(String(doc.qrTokenHash), /^[0-9a-f]{64}$/);
      assert.equal('qrToken' in doc, false);
      assert.equal('rawQrToken' in doc, false);
    }

    // Resend email dispatched ONCE with 3 inline PNG QR attachments
    assert.equal(sentEmails.length, 1);
    assert.equal(extractRawQrTokensFromResendPayload(sentEmails[0]).length, 3);

    // Scenario 5 & 8: Duplicate webhook delivery is idempotent — no duplicate tickets or emails
    const dupHook = await fetch(`${baseUrl}/api/payments/cashfree/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-timestamp': ts,
        'x-webhook-signature': validSig,
      },
      body: webhookBody,
    });
    assert.equal(dupHook.status, 200);
    const dupJson = (await dupHook.json()) as { duplicate: boolean; ticketCount: number };
    assert.equal(dupJson.duplicate, true);
    assert.equal(dupJson.ticketCount, 3);
    assert.equal([...store.docs.keys()].filter((k) => k.startsWith('issuedTickets/')).length, 3);
    assert.equal(sentEmails.length, 1);

    // Verify order API returns confirmed status and issued ticket IDs
    const confirmedVerify = await fetch(`${baseUrl}/api/tickets/verify-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: created.orderId, statusToken: created.statusToken }),
    });
    const confirmedData = (await confirmedVerify.json()) as {
      status: string;
      ticketIds: string[];
      emailDeliveryStatus: string;
    };
    assert.equal(confirmedData.status, 'confirmed');
    assert.equal(confirmedData.ticketIds.length, 3);
    assert.equal(confirmedData.emailDeliveryStatus, 'sent');
  });
});

test('Scenario 2, 3, 4 & 9: failed payment, abandoned expiry release, and retry without duplicate bookings', async () => {
  const store = createInMemoryTicketingDb(makeSeedDocs(5));
  const cfState: FakeCashfreeState = {
    orders: new Map(),
    payments: new Map(),
    refunds: new Map(),
    createOrderCalls: 0,
    createRefundCalls: 0,
  };
  const sentEmails: Array<Record<string, unknown>> = [];
  const env = createFakeCashfreeEnv();

  await withTestServer({ store, cfState, sentEmails, env }, async (baseUrl) => {
    const createRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_retry_flow_001',
      },
      body: JSON.stringify({
        eventId: 'evt_chenab_live_2027',
        categoryId: 'cat_ga',
        quantity: 2,
        attendeeName: 'Zoya Khan',
        attendeeEmail: 'zoya@example.com',
        attendeePhone: '9876543211',
      }),
    });
    const created = (await createRes.json()) as { orderId: string; statusToken: string };
    assert.equal(createRes.status, 201);

    const getAvail = () =>
      (store.docs.get('sitePages/published')?.ticketedEvent as {
        categories: Array<{ availableQuantity: number }>;
      }).categories[0].availableQuantity;
    assert.equal(getAvail(), 3);

    // Scenario 2: Cashfree failed webhook releases inventory back to 5
    const failedBody = JSON.stringify({
      type: 'PAYMENT_FAILED_WEBHOOK',
      data: {
        order: { order_id: created.orderId, order_amount: 1598, order_currency: 'INR' },
        payment: { cf_payment_id: 'cf_fail_1', payment_status: 'FAILED', payment_message: 'UPI declined' },
      },
    });
    const ts = String(Date.now());
    const failRes = await fetch(`${baseUrl}/api/payments/cashfree/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-timestamp': ts,
        'x-webhook-signature': signCashfreeWebhook(failedBody, ts, env.CASHFREE_WEBHOOK_SECRET),
      },
      body: failedBody,
    });
    assert.equal(failRes.status, 200);
    assert.equal(getAvail(), 5);
    assert.equal(store.docs.get(`ticketOrders/${created.orderId}`)?.status, 'cancelled');

    // Duplicate release does not double-increment inventory
    await releasePendingOrderInventory(store.db, { orderId: created.orderId, reason: 'double release' });
    assert.equal(getAvail(), 5);

    // Scenario 9: Retry re-reserves 2 seats and uses the SAME booking document (no duplicate order!)
    const retryRes = await fetch(`${baseUrl}/api/tickets/retry-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: created.orderId, statusToken: created.statusToken }),
    });
    assert.equal(retryRes.status, 200);
    const retryData = (await retryRes.json()) as { orderId: string; paymentSessionId: string };
    assert.equal(retryData.orderId, created.orderId);
    assert.equal(getAvail(), 3);
    assert.equal([...store.docs.keys()].filter((k) => k.startsWith('ticketOrders/')).length, 1);

    // Retry succeeds via Cashfree using suffixed providerOrderId `${orderId}_r1`
    const retryProviderId = `${created.orderId}_r1`;
    cfState.orders.set(retryProviderId, {
      ...cfState.orders.get(retryProviderId)!,
      order_status: 'PAID',
    });
    cfState.payments.set(retryProviderId, [
      {
        cf_payment_id: 'cf_retry_paid_1',
        order_id: retryProviderId,
        payment_amount: 1598,
        payment_currency: 'INR',
        payment_status: 'SUCCESS',
      },
    ]);

    const paidVerify = await fetch(`${baseUrl}/api/tickets/verify-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: created.orderId, statusToken: created.statusToken }),
    });
    const paidData = (await paidVerify.json()) as { status: string; ticketIds: string[] };
    assert.equal(paidData.status, 'confirmed');
    assert.equal(paidData.ticketIds.length, 2);

    // Attempting another retry after paid is blocked
    const blockedRetry = await fetch(`${baseUrl}/api/tickets/retry-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: created.orderId, statusToken: created.statusToken }),
    });
    assert.equal(blockedRetry.status, 409);

    // Scenario 4: Expired pending order sweep reclaims abandoned reservation
    const expRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_abandoned_001',
      },
      body: JSON.stringify({
        eventId: 'evt_chenab_live_2027',
        categoryId: 'cat_ga',
        quantity: 1,
        attendeeName: 'Kabir Mir',
        attendeeEmail: 'kabir@example.com',
        attendeePhone: '9876543212',
      }),
    });
    const expOrder = (await expRes.json()) as { orderId: string };
    assert.equal(getAvail(), 2);
    // Force expiration into past (>15 min + 2 min grace)
    const expDoc = store.docs.get(`ticketOrders/${expOrder.orderId}`)!;
    store.docs.set(`ticketOrders/${expOrder.orderId}`, {
      ...expDoc,
      reservationExpiresAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    });
    // Next create-order triggers automatic expiry reclamation
    const nextRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_after_sweep_001',
      },
      body: JSON.stringify({
        eventId: 'evt_chenab_live_2027',
        categoryId: 'cat_ga',
        quantity: 1,
        attendeeName: 'Meher Lone',
        attendeeEmail: 'meher@example.com',
        attendeePhone: '9876543213',
      }),
    });
    assert.equal(nextRes.status, 201);
    assert.equal(store.docs.get(`ticketOrders/${expOrder.orderId}`)?.status, 'cancelled');
    assert.equal(getAvail(), 2);
  });
});

test('Scenario 10 & 11: QR verification check-in, duplicate rejection, verified refund, and post-refund entry block', async () => {
  const store = createInMemoryTicketingDb(makeSeedDocs(5));
  const cfState: FakeCashfreeState = {
    orders: new Map(),
    payments: new Map(),
    refunds: new Map(),
    createOrderCalls: 0,
    createRefundCalls: 0,
  };
  const sentEmails: Array<Record<string, unknown>> = [];

  await withTestServer({ store, cfState, sentEmails }, async (baseUrl) => {
    const createRes = await fetch(`${baseUrl}/api/tickets/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_qr_refund_001',
      },
      body: JSON.stringify({
        eventId: 'evt_chenab_live_2027',
        categoryId: 'cat_ga',
        quantity: 2,
        attendeeName: 'Rohan Bhatt',
        attendeeEmail: 'rohan@example.com',
        attendeePhone: '9876543214',
      }),
    });
    const created = (await createRes.json()) as { orderId: string };
    const txId = String(store.docs.get(`ticketOrders/${created.orderId}`)?.paymentTransactionId);

    // Finalize directly via issuance helper to obtain raw QR tokens for scanner test
    const issued = await finalizeVerifiedPaymentAndIssueTickets(store.db, {
      orderId: created.orderId,
      provider: 'cashfree',
      cfPaymentId: 'cf_qr_pay_1',
      verifiedAmountInr: 1598,
      verifiedCurrency: 'INR',
      verifiedStatus: 'SUCCESS',
    });
    assert.equal(issued.issuedWithTokens.length, 2);
    const [firstTicket, secondTicket] = issued.issuedWithTokens;

    // Confirm stored hash matches raw QR token
    assert.equal(
      store.docs.get(`issuedTickets/${firstTicket.ticket.id}`)?.qrTokenHash,
      hashQrToken(firstTicket.rawQrToken)
    );

    // Invalid QR rejected
    const invalidRes = await fetch(`${baseUrl}/api/admin/tickets/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
      body: JSON.stringify({ qrToken: 'chn_tkt_fake_token_0000000000000000', checkIn: true }),
    });
    assert.equal(invalidRes.status, 404);

    // Unauthenticated QR verify blocked
    const unauthQr = await fetch(`${baseUrl}/api/admin/tickets/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrToken: firstTicket.rawQrToken, checkIn: true }),
    });
    assert.equal(unauthQr.status, 401);

    // Valid ticket #1 checks in successfully
    const checkInRes = await fetch(`${baseUrl}/api/admin/tickets/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
      body: JSON.stringify({ qrToken: firstTicket.rawQrToken, checkIn: true }),
    });
    assert.equal(checkInRes.status, 200);
    const checkInJson = (await checkInRes.json()) as { action: string; ticket: { status: string } };
    assert.equal(checkInJson.action, 'checked_in');
    assert.equal(checkInJson.ticket.status, 'checked_in');

    // Duplicate check-in rejected
    const dupCheckIn = await fetch(`${baseUrl}/api/admin/tickets/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
      body: JSON.stringify({ qrToken: firstTicket.rawQrToken, checkIn: true }),
    });
    assert.equal(dupCheckIn.status, 409);
    const dupCheckInJson = (await dupCheckIn.json()) as { code: string };
    assert.equal(dupCheckInJson.code, 'TICKET_ALREADY_CHECKED_IN');

    // Issued tickets API strips qrTokenHash
    const listRes = await fetch(`${baseUrl}/api/admin/tickets/${created.orderId}/issued`, {
      headers: { Authorization: 'Bearer admin-token' },
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { tickets: Array<Record<string, unknown>> };
    assert.equal(listJson.tickets.length, 2);
    assert.equal('qrTokenHash' in listJson.tickets[0], false);

    // Scenario 10: Admin refund calls Cashfree API, updates status, and invalidates all tickets
    const refundRes = await fetch(`${baseUrl}/api/admin/payments/${txId}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
      body: JSON.stringify({ refundReason: 'Customer cancellation' }),
    });
    assert.equal(refundRes.status, 200);
    const refundJson = (await refundRes.json()) as {
      paymentStatus: string;
      orderStatus: string;
      invalidatedTicketCount: number;
    };
    assert.equal(refundJson.paymentStatus, 'refunded');
    assert.equal(refundJson.orderStatus, 'refunded');
    assert.equal(refundJson.invalidatedTicketCount, 2);
    assert.equal(cfState.createRefundCalls, 1);

    // Ticket #2 is now refunded and blocked from entry
    const postRefundScan = await fetch(`${baseUrl}/api/admin/tickets/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
      body: JSON.stringify({ qrToken: secondTicket.rawQrToken, checkIn: true }),
    });
    assert.equal(postRefundScan.status, 409);
    const postRefundJson = (await postRefundScan.json()) as { code: string };
    assert.equal(postRefundJson.code, 'TICKET_REFUNDED');
  });
});

test('Cashfree HMAC-SHA256 Base64 signature helper rejects missing/tampered headers', () => {
  const secret = 'whsec_test_secret';
  const ts = '1700000000000';
  const raw = '{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"ord_1"}}}';
  const goodSig = signCashfreeWebhook(raw, ts, secret);

  assert.equal(
    verifyCashfreeWebhookSignature({ rawBody: raw, timestamp: ts, signature: goodSig, secret }),
    true
  );
  assert.equal(
    verifyCashfreeWebhookSignature({ rawBody: `${raw} `, timestamp: ts, signature: goodSig, secret }),
    false
  );
  assert.equal(
    verifyCashfreeWebhookSignature({ rawBody: raw, timestamp: '1700000000001', signature: goodSig, secret }),
    false
  );
  assert.equal(
    verifyCashfreeWebhookSignature({ rawBody: raw, timestamp: undefined, signature: goodSig, secret }),
    false
  );
});
