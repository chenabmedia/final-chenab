import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmptyPublishedCmsState,
  createEmptyTicketedEvent,
  sanitizePublishedCmsForPublic,
} from '../src/lib/cmsEmptyState';
import {
  getCombinedDisplayEvents,
  getEventsAndShowsSummary,
  getStandaloneLiveShowEvent,
  hasActiveTicketedShow,
  hasTicketedShowContent,
  resolveAdminCmsState,
} from '../src/lib/cmsShowHelpers';
import { MediaForbiddenError } from '../src/server/errorHandling';
import {
  archiveTicketedShowAdminSdk,
  deleteCmsEntityAdminSdk,
  deleteTicketedShowAdminSdk,
  inspectShowDependentRecordsAdminSdk,
  ShowHasDependentRecordsError,
  type VerifiedAdminActor,
} from '../src/server/firebaseAdmin';
import type { CmsEvent, CmsState, CmsTicketedEvent } from '../src/types/media';

const ADMIN_ACTOR: VerifiedAdminActor = {
  uid: 'admin-uid-show',
  email: 'admin@chenabmedia.in',
  displayName: 'Label Admin',
  role: 'admin',
  isBootstrapped: false,
};

const EDITOR_ACTOR: VerifiedAdminActor = {
  uid: 'editor-uid-show',
  email: 'editor@chenabmedia.in',
  displayName: 'Roster Editor',
  role: 'editor',
  isBootstrapped: false,
};

function makeLiveShow(overrides: Partial<CmsTicketedEvent> = {}): CmsTicketedEvent {
  return {
    id: 'chenab-live-winter',
    title: 'Chenab Winter Session',
    subtitle: 'Live showcase in Jammu',
    associatedEventId: '',
    description: 'An evening of live performances.',
    showStatus: 'Tickets Live',
    date: '2027-02-20',
    doorsOpen: '19:00 IST',
    venueName: 'Abhinav Theatre',
    venueAddress: 'Jammu',
    ageRestriction: '18+',
    posterImage: 'https://ik.imagekit.io/chenab/winter.jpg',
    bookingNotes: ['Valid photo ID required.'],
    categories: [
      {
        id: 'standard',
        name: 'Standard',
        description: 'General entry',
        priceInr: 149,
        availableQuantity: 100,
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
    id: 'ev-01',
    slug: 'chenab-winter-session',
    title: 'Chenab Winter Session',
    date: '2027-02-20',
    time: '19:00 IST',
    venue: 'Abhinav Theatre',
    city: 'Jammu',
    status: 'Tickets Live',
    description: 'Main event listing.',
    ticketPath: '/ticket',
    lineupNote: 'Doors at 18:30.',
    publishStatus: 'published',
    ...overrides,
  };
}

function createQueryableMockDb(initial?: {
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

test('resolveAdminCmsState recovers live show and draft+published events when sitePages/draft is missing or empty', () => {
  const empty = createEmptyPublishedCmsState();
  const liveShow = makeLiveShow();
  const publishedCms: CmsState = {
    ...empty,
    events: [makeEvent({ id: 'ev-pub', publishStatus: 'published' })],
    ticketedEvent: liveShow,
  };

  // Case A: draft doc missing completely
  const resolvedMissing = resolveAdminCmsState(null, publishedCms, empty);
  assert.equal(resolvedMissing.ticketedEvent.title, 'Chenab Winter Session');
  assert.equal(resolvedMissing.events.length, 1);

  // Case B: draft doc exists with draft + published events but empty ticketedEvent
  const draftCms: CmsState = {
    ...empty,
    publishStatus: 'draft',
    events: [
      makeEvent({ id: 'ev-pub', publishStatus: 'published' }),
      makeEvent({ id: 'ev-draft', title: 'Draft Showcase', publishStatus: 'draft' }),
    ],
    ticketedEvent: createEmptyTicketedEvent(),
  };
  const resolvedEmptyDraftShow = resolveAdminCmsState(draftCms, publishedCms, empty);
  assert.equal(resolvedEmptyDraftShow.events.length, 2);
  assert.equal(resolvedEmptyDraftShow.ticketedEvent.title, 'Chenab Winter Session');
});

test('deleteTicketedShowAdminSdk clears show without ticket orders and records audit log', async () => {
  const show = makeLiveShow();
  const { store, dbClient } = createQueryableMockDb({
    sitePages: {
      draft: {
        publishStatus: 'draft',
        homepageHero: { mediaId: 'hero-1', imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg', alt: 'Hero' },
        ticketedEvent: show,
      },
      published: {
        publishStatus: 'published',
        homepageHero: { mediaId: 'hero-1', imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg', alt: 'Hero' },
        ticketedEvent: show,
      },
    },
  });

  const result = await deleteTicketedShowAdminSdk({
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });

  assert.equal(result.previousTitle, 'Chenab Winter Session');
  assert.deepEqual(result.ticketedEvent, createEmptyTicketedEvent());
  assert.equal(store.sitePages.draft.publishStatus, 'draft');
  assert.equal(store.sitePages.published.publishStatus, 'published');
  assert.deepEqual(store.sitePages.draft.ticketedEvent, createEmptyTicketedEvent());
  assert.deepEqual(store.sitePages.published.ticketedEvent, createEmptyTicketedEvent());
  assert.deepEqual(store.sitePages.published.homepageHero, {
    mediaId: 'hero-1',
    imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg',
    alt: 'Hero',
  });

  const auditEntries = Object.values(store.auditLogs);
  assert.equal(auditEntries.length, 1);
  assert.equal(auditEntries[0].action, 'show.delete');
});

test('deleteTicketedShowAdminSdk blocks deletion when ticket orders, payments, issued tickets, refunds, or check-ins exist', async () => {
  const show = makeLiveShow();
  const { store, dbClient } = createQueryableMockDb({
    sitePages: {
      draft: { publishStatus: 'draft', ticketedEvent: show },
      published: { publishStatus: 'published', ticketedEvent: show },
    },
    ticketOrders: {
      'ord-1': {
        eventId: show.id,
        status: 'refunded',
        paymentTransactionId: 'tx-1',
      },
    },
    paymentTransactions: {
      'tx-1': {
        orderId: 'ord-1',
        status: 'refunded',
        refundStatus: 'SUCCESS',
      },
    },
    issuedTickets: {
      'tkt-1': {
        eventId: show.id,
        orderId: 'ord-1',
        status: 'checked_in',
        checkedInAt: '2027-02-20T14:00:00Z',
      },
    },
  });

  const summary = await inspectShowDependentRecordsAdminSdk({
    showId: show.id,
    dbClient: dbClient as any,
  });
  assert.equal(summary.hasDependencies, true);
  assert.equal(summary.ticketOrders, 1);
  assert.equal(summary.paymentTransactions, 1);
  assert.equal(summary.issuedTickets, 1);
  assert.equal(summary.refunds >= 1, true);
  assert.equal(summary.checkIns, 1);

  await assert.rejects(
    () => deleteTicketedShowAdminSdk({ actor: ADMIN_ACTOR, dbClient: dbClient as any }),
    (err: unknown) => {
      assert.ok(err instanceof ShowHasDependentRecordsError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'SHOW_HAS_DEPENDENT_RECORDS');
      assert.equal(err.dependencies.ticketOrders, 1);
      return true;
    }
  );

  // Confirm show and financial records remain completely untouched
  assert.equal((store.sitePages.published.ticketedEvent as CmsTicketedEvent).title, 'Chenab Winter Session');
  assert.ok(store.ticketOrders['ord-1']);
  assert.ok(store.paymentTransactions['tx-1']);
  assert.ok(store.issuedTickets['tkt-1']);
});

test('archiveTicketedShowAdminSdk hides show from public listings while preserving all historical records and admin visibility', async () => {
  const show = makeLiveShow();
  const { store, dbClient } = createQueryableMockDb({
    sitePages: {
      draft: { publishStatus: 'draft', ticketedEvent: show },
      published: { publishStatus: 'published', ticketedEvent: show },
    },
    ticketOrders: {
      'ord-1': { eventId: show.id, status: 'confirmed' },
    },
    paymentTransactions: {
      'tx-1': { orderId: 'ord-1', status: 'captured' },
    },
  });

  const archived = await archiveTicketedShowAdminSdk({
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });

  assert.equal(archived.ticketedEvent.showStatus, 'Archive');
  assert.equal((store.sitePages.published.ticketedEvent as CmsTicketedEvent).showStatus, 'Archive');
  assert.equal((store.sitePages.draft.ticketedEvent as CmsTicketedEvent).showStatus, 'Archive');
  assert.ok(store.ticketOrders['ord-1']);
  assert.ok(store.paymentTransactions['tx-1']);

  const auditEntries = Object.values(store.auditLogs);
  assert.equal(auditEntries.length, 1);
  assert.equal(auditEntries[0].action, 'show.archive');

  // Public sanitizer hides archived show completely
  const publicCms = sanitizePublishedCmsForPublic({
    ...createEmptyPublishedCmsState(),
    ticketedEvent: archived.ticketedEvent,
  });
  assert.equal(publicCms.ticketedEvent.title, '');
  assert.deepEqual(publicCms.ticketedEvent.categories, []);
  assert.deepEqual(getCombinedDisplayEvents(publicCms), []);

  // Admin summary still sees and counts the archived show accurately
  const adminSummary = getEventsAndShowsSummary({ events: [], ticketedEvent: archived.ticketedEvent });
  assert.equal(adminSummary.hasShow, true);
  assert.equal(adminSummary.isShowArchived, true);
  assert.equal(adminSummary.isShowLive, false);
  assert.equal(adminSummary.totalCount, 1);
});

test('deleteCmsEntityAdminSdk blocks deleting an event linked to a show with ticket orders', async () => {
  const show = makeLiveShow({ id: 'show-linked', associatedEventId: 'ev-linked' });
  const { store, dbClient } = createQueryableMockDb({
    sitePages: {
      published: { publishStatus: 'published', ticketedEvent: show },
    },
    events: {
      'ev-linked': { ...makeEvent({ id: 'ev-linked' }) },
    },
    ticketOrders: {
      'ord-9': { eventId: 'show-linked', status: 'confirmed' },
    },
  });

  await assert.rejects(
    () =>
      deleteCmsEntityAdminSdk({
        entityType: 'events',
        id: 'ev-linked',
        actor: ADMIN_ACTOR,
        dbClient: dbClient as any,
      }),
    ShowHasDependentRecordsError
  );
  assert.ok(store.events['ev-linked']);
});

test('editors cannot delete or archive shows', async () => {
  const { store, dbClient } = createQueryableMockDb({
    sitePages: {
      published: { publishStatus: 'published', ticketedEvent: makeLiveShow() },
    },
  });

  await assert.rejects(
    () => deleteTicketedShowAdminSdk({ actor: EDITOR_ACTOR, dbClient: dbClient as any }),
    MediaForbiddenError
  );
  await assert.rejects(
    () => archiveTicketedShowAdminSdk({ actor: EDITOR_ACTOR, dbClient: dbClient as any }),
    MediaForbiddenError
  );

  assert.equal((store.sitePages.published.ticketedEvent as CmsTicketedEvent).title, 'Chenab Winter Session');
  assert.equal(Object.keys(store.auditLogs).length, 0);
});

test('cmsShowHelpers counts and projects standalone live shows without double counting linked events', () => {
  const show = makeLiveShow();
  const cms = { events: [] as CmsEvent[], ticketedEvent: show };

  assert.equal(hasActiveTicketedShow(show), true);
  assert.equal(hasTicketedShowContent(show), true);
  assert.equal(getEventsAndShowsSummary(cms).totalCount, 1);
  assert.equal(getStandaloneLiveShowEvent(cms)?.title, 'Chenab Winter Session');
  assert.equal(getCombinedDisplayEvents(cms).length, 1);

  const linkedCms = {
    events: [makeEvent({ id: 'ev-linked' })],
    ticketedEvent: makeLiveShow({ associatedEventId: 'ev-linked' }),
  };
  assert.equal(getEventsAndShowsSummary(linkedCms).totalCount, 1);
  assert.equal(getStandaloneLiveShowEvent(linkedCms), null);
});
