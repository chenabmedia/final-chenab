import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyPublishedCmsState, sanitizePublishedCmsForPublic } from '../src/lib/cmsEmptyState';
import { getCombinedDisplayEvents } from '../src/lib/cmsShowHelpers';
import {
  executeActiveEventsCleanup,
  planActiveEventsCleanup,
} from '../src/server/activeEventsCleanup';
import { MediaForbiddenError } from '../src/server/errorHandling';
import type { VerifiedAdminActor } from '../src/server/firebaseAdmin';
import type { CmsEvent, CmsTicketedEvent } from '../src/types/media';

const SUPER_ADMIN: VerifiedAdminActor = {
  uid: 'super-admin-uid',
  email: 'admin@chenabmedia.in',
  displayName: 'Super Admin',
  role: 'super_admin',
  isBootstrapped: true,
};

const EDITOR: VerifiedAdminActor = {
  uid: 'editor-uid',
  email: 'editor@chenabmedia.in',
  displayName: 'Editor',
  role: 'editor',
  isBootstrapped: false,
};

function makeShow(overrides: Partial<CmsTicketedEvent> = {}): CmsTicketedEvent {
  return {
    id: 'show-live-1',
    title: 'Chenab Live Night',
    subtitle: 'Jammu Showcase',
    associatedEventId: '',
    description: 'Live music event.',
    showStatus: 'Tickets Live',
    date: '2027-03-10',
    doorsOpen: '19:00 IST',
    venueName: 'Abhinav Theatre',
    venueAddress: 'Jammu',
    ageRestriction: '18+',
    posterImage: 'https://ik.imagekit.io/chenab/poster.jpg',
    bookingNotes: [],
    categories: [
      {
        id: 'standard',
        name: 'Standard',
        description: 'General entry',
        priceInr: 149,
        availableQuantity: 50,
        maxPerOrder: 6,
      },
    ],
    convenienceFee: {
      enabled: true,
      type: 'fixed',
      value: 10,
      application: 'per_ticket',
    },
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<CmsEvent> = {}): CmsEvent {
  return {
    id: 'ev-1',
    slug: 'chenab-live-night',
    title: 'Chenab Live Night',
    date: '2027-03-10',
    time: '19:00 IST',
    venue: 'Abhinav Theatre',
    city: 'Jammu',
    status: 'Tickets Live',
    description: 'Live showcase.',
    ticketPath: '/ticket',
    lineupNote: '',
    publishStatus: 'published',
    ...overrides,
  };
}

function createMockDb(initial?: {
  sitePages?: Record<string, Record<string, unknown>>;
  events?: Record<string, Record<string, unknown>>;
  ticketOrders?: Record<string, Record<string, unknown>>;
  paymentTransactions?: Record<string, Record<string, unknown>>;
  issuedTickets?: Record<string, Record<string, unknown>>;
}) {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    sitePages: { ...(initial?.sitePages ?? {}) },
    events: { ...(initial?.events ?? {}) },
    ticketOrders: { ...(initial?.ticketOrders ?? {}) },
    paymentTransactions: { ...(initial?.paymentTransactions ?? {}) },
    issuedTickets: { ...(initial?.issuedTickets ?? {}) },
    auditLogs: {},
  };

  const makeQuery = (
    col: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    max?: number
  ) => ({
    where: (field: string, op: string, value: unknown) =>
      makeQuery(col, [...filters, { field, op, value }], max),
    limit: (n: number) => makeQuery(col, filters, n),
    get: async () => {
      let entries = Object.entries(store[col] ?? {});
      for (const f of filters) {
        entries = entries.filter(([, data]) => {
          const v = data[f.field];
          if (f.op === '==') return v === f.value;
          if (f.op === 'in' && Array.isArray(f.value)) return f.value.includes(v);
          return false;
        });
      }
      if (max !== undefined) entries = entries.slice(0, max);
      return {
        docs: entries.map(([id, data]) => ({
          id,
          exists: true,
          data: () => data,
        })),
      };
    },
  });

  const dbClient = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        col,
        id,
        get: async () => ({
          exists: Boolean(store[col]?.[id]),
          id,
          data: () => store[col]?.[id],
        }),
      }),
      where: (field: string, op: string, value: unknown) => makeQuery(col, [{ field, op, value }]),
      limit: (n: number) => makeQuery(col, [], n),
    }),
    runTransaction: async <R>(fn: (tx: any) => Promise<R>): Promise<R> => {
      const staged: Array<{
        op: 'set' | 'create' | 'delete';
        col: string;
        id: string;
        data?: Record<string, unknown>;
        merge?: boolean;
      }> = [];
      const tx = {
        get: async (ref: { col: string; id: string }) => ({
          exists: Boolean(store[ref.col]?.[ref.id]),
          id: ref.id,
          data: () => store[ref.col]?.[ref.id],
        }),
        set: (
          ref: { col: string; id: string },
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) => {
          staged.push({ op: 'set', col: ref.col, id: ref.id, data, merge: opts?.merge });
        },
        create: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push({ op: 'create', col: ref.col, id: ref.id, data, merge: false });
        },
        delete: (ref: { col: string; id: string }) => {
          staged.push({ op: 'delete', col: ref.col, id: ref.id });
        },
      };
      const result = await fn(tx);
      for (const write of staged) {
        if (!store[write.col]) store[write.col] = {};
        if (write.op === 'delete') {
          delete store[write.col][write.id];
        } else if (write.merge && store[write.col][write.id]) {
          store[write.col][write.id] = { ...store[write.col][write.id], ...(write.data ?? {}) };
        } else {
          store[write.col][write.id] = { ...(write.data ?? {}) };
        }
      }
      return result;
    },
  };

  return { store, dbClient };
}

test('planActiveEventsCleanup dry run identifies delete vs archive vs skip without mutating Firestore', async () => {
  const { store, dbClient } = createMockDb({
    sitePages: {
      published: { publishStatus: 'published', ticketedEvent: makeShow({ id: 'show-paid' }) },
      draft: { publishStatus: 'draft', ticketedEvent: makeShow({ id: 'show-paid' }) },
    },
    events: {
      'ev-clean': { ...makeEvent({ id: 'ev-clean', title: 'Clean Live Event' }) },
      'ev-paid': { ...makeEvent({ id: 'ev-paid', title: 'Paid Live Event' }) },
      'ev-draft': { ...makeEvent({ id: 'ev-draft', title: 'Draft Event', publishStatus: 'draft' }) },
      'ev-arch': {
        ...makeEvent({ id: 'ev-arch', title: 'Old Archived', publishStatus: 'archived', status: 'Archive' }),
      },
    },
    ticketOrders: {
      'ord-show': { eventId: 'show-paid', status: 'confirmed' },
      'ord-ev': { eventId: 'ev-paid', status: 'confirmed' },
    },
  });

  const plan = await planActiveEventsCleanup({ dbClient: dbClient as any });
  assert.equal(plan.ticketedShow?.action, 'archive');
  assert.equal(plan.counts.showToArchive, 1);
  assert.equal(plan.counts.showToDelete, 0);
  assert.equal(plan.counts.eventsToDelete, 1);
  assert.equal(plan.counts.eventsToArchive, 1);
  assert.equal(plan.counts.eventsSkipped, 2);

  const result = await executeActiveEventsCleanup({
    plan,
    actor: SUPER_ADMIN,
    apply: false,
    dbClient: dbClient as any,
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.executed.length, 0);
  assert.ok(store.events['ev-clean']);
  assert.ok(store.events['ev-paid']);
  assert.equal((store.sitePages.published.ticketedEvent as CmsTicketedEvent).showStatus, 'Tickets Live');
  assert.equal(Object.keys(store.auditLogs).length, 0);
});

test('executeActiveEventsCleanup deletes clean active show/events and preserves unrelated sitePages fields', async () => {
  const hero = { mediaId: 'hero-1', imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg', alt: 'Hero' };
  const { store, dbClient } = createMockDb({
    sitePages: {
      published: { publishStatus: 'published', homepageHero: hero, ticketedEvent: makeShow() },
      draft: { publishStatus: 'draft', homepageHero: hero, ticketedEvent: makeShow() },
    },
    events: {
      'ev-clean-1': { ...makeEvent({ id: 'ev-clean-1' }) },
      'ev-draft-1': { ...makeEvent({ id: 'ev-draft-1', publishStatus: 'draft' }) },
    },
  });

  const plan = await planActiveEventsCleanup({ dbClient: dbClient as any });
  const result = await executeActiveEventsCleanup({
    plan,
    actor: SUPER_ADMIN,
    apply: true,
    dbClient: dbClient as any,
  });

  assert.equal(result.dryRun, false);
  assert.equal((store.sitePages.published.ticketedEvent as CmsTicketedEvent).title, '');
  assert.equal((store.sitePages.draft.ticketedEvent as CmsTicketedEvent).title, '');
  assert.deepEqual(store.sitePages.published.homepageHero, hero);
  assert.equal(store.events['ev-clean-1'], undefined);
  assert.ok(store.events['ev-draft-1']); // draft untouched when includeDrafts is false
  assert.equal(Object.keys(store.auditLogs).length, 2); // show.delete + event.delete
});

test('executeActiveEventsCleanup archives shows and events with dependent orders/payments and hides them publicly', async () => {
  const show = makeShow({ id: 'show-orders' });
  const { store, dbClient } = createMockDb({
    sitePages: {
      published: { publishStatus: 'published', ticketedEvent: show },
      draft: { publishStatus: 'draft', ticketedEvent: show },
    },
    events: {
      'ev-orders': { ...makeEvent({ id: 'ev-orders' }) },
    },
    ticketOrders: {
      'ord-1': { eventId: 'show-orders', status: 'confirmed', paymentTransactionId: 'tx-1' },
      'ord-2': { eventId: 'ev-orders', status: 'refunded' },
    },
    paymentTransactions: {
      'tx-1': { orderId: 'ord-1', status: 'captured' },
    },
    issuedTickets: {
      'tkt-1': { eventId: 'show-orders', orderId: 'ord-1', status: 'checked_in', checkedInAt: '2027-03-10T14:00:00Z' },
    },
  });

  const plan = await planActiveEventsCleanup({ dbClient: dbClient as any });
  await executeActiveEventsCleanup({
    plan,
    actor: SUPER_ADMIN,
    apply: true,
    dbClient: dbClient as any,
  });

  const archivedShow = store.sitePages.published.ticketedEvent as CmsTicketedEvent;
  assert.equal(archivedShow.showStatus, 'Archive');
  assert.equal(store.events['ev-orders'].publishStatus, 'archived');
  assert.equal(store.events['ev-orders'].status, 'Archive');
  assert.ok(store.ticketOrders['ord-1']);
  assert.ok(store.ticketOrders['ord-2']);
  assert.ok(store.paymentTransactions['tx-1']);
  assert.ok(store.issuedTickets['tkt-1']);

  const publicCms = sanitizePublishedCmsForPublic({
    ...createEmptyPublishedCmsState(),
    ticketedEvent: archivedShow,
    events: [store.events['ev-orders'] as unknown as CmsEvent],
  });
  assert.equal(publicCms.ticketedEvent.title, '');
  assert.deepEqual(getCombinedDisplayEvents(publicCms), []);
});

test('includeDrafts removes non-archived draft events while skipping already-archived ones', async () => {
  const { store, dbClient } = createMockDb({
    events: {
      'ev-draft': { ...makeEvent({ id: 'ev-draft', publishStatus: 'draft' }) },
      'ev-arch': { ...makeEvent({ id: 'ev-arch', publishStatus: 'archived', status: 'Archive' }) },
    },
  });

  const plan = await planActiveEventsCleanup({ includeDrafts: true, dbClient: dbClient as any });
  await executeActiveEventsCleanup({
    plan,
    actor: SUPER_ADMIN,
    apply: true,
    dbClient: dbClient as any,
  });

  assert.equal(store.events['ev-draft'], undefined);
  assert.ok(store.events['ev-arch']);
});

test('executeActiveEventsCleanup blocks editors from executing cleanup', async () => {
  const { store, dbClient } = createMockDb({
    events: {
      'ev-clean': { ...makeEvent({ id: 'ev-clean' }) },
    },
  });
  const plan = await planActiveEventsCleanup({ dbClient: dbClient as any });

  await assert.rejects(
    () =>
      executeActiveEventsCleanup({
        plan,
        actor: EDITOR,
        apply: true,
        dbClient: dbClient as any,
      }),
    MediaForbiddenError
  );
  assert.ok(store.events['ev-clean']);
});

test('executeActiveEventsCleanup is idempotent on repeated calls and rejects wrong project ID', async () => {
  const { store, dbClient } = createMockDb({
    sitePages: {
      published: { publishStatus: 'published', ticketedEvent: makeShow({ id: 'show-idem' }) },
      draft: { publishStatus: 'draft', ticketedEvent: makeShow({ id: 'show-idem' }) },
    },
    events: {
      'ev-idem': { ...makeEvent({ id: 'ev-idem' }) },
    },
  });

  const plan = await planActiveEventsCleanup({ dbClient: dbClient as any });

  await assert.rejects(() =>
    executeActiveEventsCleanup({
      plan,
      actor: SUPER_ADMIN,
      apply: true,
      expectedProjectId: 'wrong-project-id',
      dbClient: dbClient as any,
    })
  );

  const first = await executeActiveEventsCleanup({
    plan,
    actor: SUPER_ADMIN,
    apply: true,
    expectedProjectId: 'chenab-media-in',
    dbClient: dbClient as any,
  });
  assert.equal(first.summary.deleted, 2);
  const auditCountAfterFirst = Object.keys(store.auditLogs).length;

  // Replay the exact same stale plan — must skip everything and add zero extra audit logs
  const second = await executeActiveEventsCleanup({
    plan,
    actor: SUPER_ADMIN,
    apply: true,
    expectedProjectId: 'chenab-media-in',
    dbClient: dbClient as any,
  });
  assert.equal(second.summary.deleted, 0);
  assert.equal(second.summary.skipped, 2);
  assert.equal(Object.keys(store.auditLogs).length, auditCountAfterFirst);
});
