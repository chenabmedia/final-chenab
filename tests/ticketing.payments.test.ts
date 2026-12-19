import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  UnselectedPaymentGatewayAdapter,
  getActivePaymentGatewayStatus,
  buildProviderNeutralOrderIntent,
} from '../src/lib/payments/paymentGateway';
import {
  computeAuthoritativeTicketTotal,
  isLiveCheckoutEnabled,
  normalizeIdempotencyKey,
  PaymentPreparationError,
  prepareTicketOrderWithInventoryTransaction,
  reconcileVerifiedWebhookTransaction,
  transitionPaymentStatus,
  verifyHmacSha256Signature,
} from '../src/server/ticketingPayments';
import type { TicketCategory } from '../src/types/domain';

test('UnselectedPaymentGatewayAdapter reports approval-pending and checkout disabled by default', () => {
  const adapter = new UnselectedPaymentGatewayAdapter();
  assert.equal(adapter.providerId, 'unselected');
  const status = adapter.getStatus();
  assert.equal(status.configured, false);
  assert.equal(status.checkoutEnabled, false);
  assert.equal(status.provider, null);
  assert.equal(status.mode, 'approval-pending');

  const activeStatus = getActivePaymentGatewayStatus({ provider: '', checkoutEnabled: false });
  assert.equal(activeStatus.configured, false);
  assert.equal(activeStatus.checkoutEnabled, false);

  const intent = adapter.buildOrderIntent(
    'ev-01',
    {
      categoryId: 'cat-1',
      quantity: 2,
      attendeeName: 'Zaid',
      attendeeEmail: 'zaid@example.com',
      attendeePhone: '+919876543210',
    },
    {
      categoryName: 'General',
      unitPriceInr: 500,
      quantity: 2,
      subtotalInr: 1000,
      currency: 'INR',
    }
  );
  assert.equal(intent.provider, null);
  assert.equal(intent.amountSubunitsPaise, 100000);
});

test('isLiveCheckoutEnabled returns false unless flag, provider, and registered adapter are present', () => {
  assert.equal(
    isLiveCheckoutEnabled(
      { PAYMENT_CHECKOUT_ENABLED: 'false', PAYMENT_GATEWAY_PROVIDER: 'mock' },
      { providerId: 'mock' } as never
    ),
    false
  );
  assert.equal(
    isLiveCheckoutEnabled(
      { PAYMENT_CHECKOUT_ENABLED: 'true', PAYMENT_GATEWAY_PROVIDER: 'mock' },
      null
    ),
    false
  );
  assert.equal(
    isLiveCheckoutEnabled(
      { PAYMENT_CHECKOUT_ENABLED: 'true', PAYMENT_GATEWAY_PROVIDER: 'mock' },
      { providerId: 'mock' } as never
    ),
    true
  );
});

test('normalizeIdempotencyKey validates correct keys and rejects invalid ones', () => {
  const valid = normalizeIdempotencyKey('key_12345678-abc.99');
  assert.equal(valid, 'key_12345678-abc.99');

  assert.throws(() => normalizeIdempotencyKey('short'), PaymentPreparationError);
  assert.throws(() => normalizeIdempotencyKey('bad key with spaces!'), PaymentPreparationError);
});

test('computeAuthoritativeTicketTotal computes exact total, enforces order limits, and checks stock', () => {
  const categories: TicketCategory[] = [
    {
      id: 'cat-ga',
      name: 'General',
      description: 'Standard',
      priceInr: 499,
      availableQuantity: 50,
      maxPerOrder: 4,
    },
  ];

  const total = computeAuthoritativeTicketTotal(categories, 'cat-ga', 3, {
    enabled: false,
    type: 'fixed',
    value: 0,
    application: 'per_ticket',
  });
  assert.equal(total.quantity, 3);
  assert.equal(total.unitPriceInr, 499);
  assert.equal(total.totalAmountInr, 499 * 3);
  assert.equal(total.amountSubunitsPaise, 499 * 3 * 100);

  const totalWithDefaultFee = computeAuthoritativeTicketTotal(categories, 'cat-ga', 3);
  assert.equal(totalWithDefaultFee.subtotalInr, 499 * 3);
  assert.equal(totalWithDefaultFee.convenienceFeeInr, 30);
  assert.equal(totalWithDefaultFee.totalAmountInr, 499 * 3 + 30);
  assert.equal(totalWithDefaultFee.amountSubunitsPaise, (499 * 3 + 30) * 100);

  // Exceeds maxPerOrder (4)
  assert.throws(
    () => computeAuthoritativeTicketTotal(categories, 'cat-ga', 5),
    { code: 'TICKET_LIMIT_EXCEEDED' }
  );

  const inventoryCategories: TicketCategory[] = [
    {
      id: 'cat-limited',
      name: 'Limited',
      description: 'Limited stock',
      priceInr: 999,
      availableQuantity: 10,
      maxPerOrder: 50,
    },
  ];

  // Exceeds availableQuantity (10)
  assert.throws(
    () => computeAuthoritativeTicketTotal(inventoryCategories, 'cat-limited', 15),
    { code: 'INSUFFICIENT_TICKET_INVENTORY' }
  );
});

test('verifyHmacSha256Signature validates HMAC-SHA256 signatures safely using timingSafeEqual', () => {
  const secret = crypto.randomBytes(32).toString('hex');
  const payload = JSON.stringify({ event: 'payment.captured' });
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  assert.equal(verifyHmacSha256Signature({ payload, signature, secret }), true);
  assert.equal(verifyHmacSha256Signature({ payload, signature: '0'.repeat(64), secret }), false);
  assert.equal(verifyHmacSha256Signature({ payload, signature, secret: 'wrong-secret' }), false);
});

test('transitionPaymentStatus enforces valid state machine and prevents duplicate capture', () => {
  assert.deepEqual(transitionPaymentStatus('pending', 'captured'), {
    allowed: true,
    status: 'captured',
  });
  assert.deepEqual(transitionPaymentStatus('captured', 'captured'), {
    allowed: false,
    reason: 'Duplicate payment capture transition rejected.',
  });
  assert.deepEqual(transitionPaymentStatus('captured', 'refund_requested'), {
    allowed: true,
    status: 'refund_requested',
  });
  assert.deepEqual(transitionPaymentStatus('refund_requested', 'refunded'), {
    allowed: true,
    status: 'refunded',
  });
  assert.deepEqual(transitionPaymentStatus('failed', 'captured').allowed, false);
});

test('prepareTicketOrderWithInventoryTransaction and reconcileVerifiedWebhookTransaction execute transaction safely', async () => {
  const store = new Map<string, Record<string, unknown>>();

  store.set('sitePages/published', {
    ticketedEvent: {
      id: 'event-01',
      title: 'Winter Session',
      categories: [
        {
          id: 'cat-ga',
          name: 'General',
          description: 'Standard',
          priceInr: 999,
          availableQuantity: 20,
          maxPerOrder: 5,
        },
      ],
      convenienceFee: {
        enabled: false,
        type: 'fixed',
        value: 0,
        application: 'per_ticket',
      },
    },
  });

  const mockDb = {
    collection(name: string) {
      return {
        doc(id?: string) {
          const docId = id ?? `doc_${Math.random()}`;
          return {
            id: docId,
            path: `${name}/${docId}`,
          };
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        async get(ref: { path: string }) {
          const data = store.get(ref.path);
          return {
            exists: Boolean(data),
            data: () => data,
          };
        },
        set(ref: { path: string }, data: Record<string, unknown>) {
          store.set(ref.path, data);
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          const existing = store.get(ref.path) ?? {};
          if (ref.path === 'sitePages/published' && data.ticketedEvent) {
            store.set(ref.path, { ...existing, ticketedEvent: data.ticketedEvent });
          } else {
            store.set(ref.path, { ...existing, ...data });
          }
        },
      };
      return fn(tx);
    },
  };

  const prepared = await prepareTicketOrderWithInventoryTransaction(mockDb as never, {
    orderId: 'ord-test-01',
    orderReferenceId: 'CHN-TKT-1001',
    transactionId: 'pay-test-01',
    idempotencyKey: 'idemp_key_987654321',
    eventId: 'event-01',
    categoryId: 'cat-ga',
    quantity: 2,
    attendeeName: 'Aarav Sharma',
    attendeeEmail: 'aarav@example.com',
    attendeePhone: '+919876543210',
    provider: 'test-provider',
  });

  assert.equal(prepared.idempotentReplay, false);
  assert.equal(prepared.totalAmountInr, 1998);
  assert.equal(prepared.orderStatus, 'pending');

  // Verify inventory decremented from 20 to 18
  const siteData = store.get('sitePages/published') as {
    ticketedEvent: { categories: TicketCategory[] };
  };
  assert.equal(siteData.ticketedEvent.categories[0].availableQuantity, 18);

  // Idempotent replay returns same result without double decrementing
  const replay = await prepareTicketOrderWithInventoryTransaction(mockDb as never, {
    orderId: 'ord-test-01',
    orderReferenceId: 'CHN-TKT-1001',
    transactionId: 'pay-test-01',
    idempotencyKey: 'idemp_key_987654321',
    eventId: 'event-01',
    categoryId: 'cat-ga',
    quantity: 2,
    attendeeName: 'Aarav Sharma',
    attendeeEmail: 'aarav@example.com',
    attendeePhone: '+919876543210',
    provider: 'test-provider',
  });
  assert.equal(replay.idempotentReplay, true);
  const siteDataReplay = store.get('sitePages/published') as {
    ticketedEvent: { categories: TicketCategory[] };
  };
  assert.equal(siteDataReplay.ticketedEvent.categories[0].availableQuantity, 18);

  // Reconcile webhook capture
  const reconciled = await reconcileVerifiedWebhookTransaction(mockDb as never, {
    orderId: prepared.orderId,
    transactionId: prepared.transactionId,
    provider: 'test-provider',
    providerOrderId: 'prov_ord_123',
    providerPaymentId: 'prov_pay_456',
    outcome: 'captured',
    expectedAmountSubunitsPaise: 199800,
  });

  assert.equal(reconciled.applied, true);
  assert.equal(reconciled.paymentStatus, 'captured');
  assert.equal(reconciled.orderStatus, 'confirmed');
});
