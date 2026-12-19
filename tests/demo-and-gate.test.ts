import assert from 'node:assert/strict';
import test from 'node:test';
import { getCombinedDisplayEvents } from '../src/lib/cmsShowHelpers';
import { PRODUCTION_ALLOWED_ORIGINS } from '../src/server/corsConfig';
import {
  checkInTicketById,
  listRecentCheckIns,
  lookupBookingsByPhone,
} from '../src/server/gateVerification';
import {
  buildDemoAcknowledgementHtml,
  buildDemoInternalNotificationHtml,
  buildDemoReviewDecisionHtml,
  DEFAULT_DEMO_NOTIFICATION_EMAIL,
  sendDemoReviewDecisionEmail,
  sendDemoSubmissionEmails,
} from '../src/server/resendEmail';
import type { CmsEvent, CmsTicketedEvent } from '../src/types/media';

function createGateMockDb(initial?: {
  ticketOrders?: Record<string, Record<string, unknown>>;
  issuedTickets?: Record<string, Record<string, unknown>>;
}) {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    ticketOrders: { ...(initial?.ticketOrders ?? {}) },
    issuedTickets: { ...(initial?.issuedTickets ?? {}) },
    auditLogs: {},
  };

  const makeQuery = (col: string, field?: string, value?: unknown) => ({
    limit: (_n: number) => makeQuery(col, field, value),
    get: async () => {
      const entries = Object.entries(store[col] ?? {}).filter(([, data]) =>
        field ? data[field] === value : true
      );
      return {
        docs: entries.map(([id, data]) => ({
          id,
          exists: true,
          data: () => data,
        })),
      };
    },
  });

  const db = {
    collection: (col: string) => ({
      doc: (id: string) => ({ col, id, path: `${col}/${id}` }),
      limit: (n: number) => makeQuery(col).limit(n),
      where: (field: string, _op: '==', value: unknown) => makeQuery(col, field, value),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const writes: Array<() => void> = [];
      const tx = {
        get: async (ref: { col: string; id: string }) => ({
          exists: Boolean(store[ref.col]?.[ref.id]),
          id: ref.id,
          data: () => store[ref.col]?.[ref.id],
        }),
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          writes.push(() => {
            if (!store[ref.col]) store[ref.col] = {};
            store[ref.col][ref.id] = { ...data };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          writes.push(() => {
            if (store[ref.col]?.[ref.id]) {
              store[ref.col][ref.id] = { ...store[ref.col][ref.id], ...data };
            }
          });
        },
      };
      const result = await fn(tx);
      for (const w of writes) w();
      return result;
    },
  };

  return { store, db };
}

test('getCombinedDisplayEvents excludes archived events and archived shows from public output', () => {
  const archivedEvent: CmsEvent = {
    id: 'ev-archived',
    slug: 'archived-show',
    title: 'Archived Show',
    date: '2026-10-01',
    time: '19:00 IST',
    venue: 'Hall',
    city: 'Jammu',
    status: 'Archive',
    description: 'Past event',
    ticketPath: '/ticket',
    lineupNote: '',
    publishStatus: 'archived',
  };
  const liveEvent: CmsEvent = {
    ...archivedEvent,
    id: 'ev-live',
    slug: 'live-show',
    title: 'Upcoming Live Show',
    status: 'Tickets Live',
    publishStatus: 'published',
  };
  const archivedShow: CmsTicketedEvent = {
    id: 'show-arch',
    title: 'Old Show',
    subtitle: '',
    showStatus: 'Archive',
    date: '2026-10-01',
    doorsOpen: '19:00',
    venueName: 'Hall',
    venueAddress: 'Jammu',
    ageRestriction: '18+',
    posterImage: '',
    bookingNotes: [],
    categories: [],
    isSamplePlaceholder: false,
  };

  const result = getCombinedDisplayEvents({
    events: [archivedEvent, liveEvent],
    ticketedEvent: archivedShow,
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'ev-live');
});

test('CORS production allowlist includes tktverif.chenabmedia.in', () => {
  assert.ok((PRODUCTION_ALLOWED_ORIGINS as readonly string[]).includes('https://tktverif.chenabmedia.in'));
});

test('Demo emails notify chenabmedia.in@gmail.com, acknowledge artist safely without deal promise, and escape HTML', async () => {
  const demo = {
    referenceId: 'CHN-DEMO-1234',
    artistName: 'Test <Artist>',
    email: 'artist@example.com',
    location: 'Jammu',
    projectTitle: 'Mountain Echoes',
    streamingLink: 'https://soundcloud.com/example/track',
    genreOrStyle: 'Indie Folk',
    notes: 'Demo <script>alert(1)</script>',
    submittedAt: '19 Dec 2026',
  };

  const internalHtml = buildDemoInternalNotificationHtml(demo);
  assert.ok(internalHtml.includes('Test &lt;Artist&gt;'));
  assert.equal(internalHtml.includes('<script>'), false);
  assert.ok(internalHtml.includes('https://soundcloud.com/example/track'));

  const ackHtml = buildDemoAcknowledgementHtml(demo);
  assert.ok(ackHtml.includes('does not constitute an offer'));
  assert.ok(ackHtml.includes('CHN-DEMO-1234'));

  const shortlistHtml = buildDemoReviewDecisionHtml({
    referenceId: demo.referenceId,
    artistName: demo.artistName,
    email: demo.email,
    projectTitle: demo.projectTitle,
    decision: 'shortlisted',
  });
  assert.ok(shortlistHtml.includes('does not constitute a contract'));

  const sentPayloads: Array<{ to: string[]; subject: string }> = [];
  const fakeFetch = async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    sentPayloads.push({ to: body.to, subject: body.subject });
    return new Response(JSON.stringify({ id: 'msg_123' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const submissionRes = await sendDemoSubmissionEmails(demo, {
    env: { RESEND_API_KEY: 're_test_key', RESEND_FROM_EMAIL: 'CHENAB <tickets@chenabmedia.in>' },
    fetchImpl: fakeFetch as typeof fetch,
  });
  assert.equal(submissionRes.internal.sent, true);
  assert.equal(submissionRes.acknowledgement.sent, true);
  assert.equal(sentPayloads[0].to[0], DEFAULT_DEMO_NOTIFICATION_EMAIL);
  assert.equal(sentPayloads[1].to[0], 'artist@example.com');

  const decisionRes = await sendDemoReviewDecisionEmail(
    {
      referenceId: demo.referenceId,
      artistName: demo.artistName,
      email: demo.email,
      projectTitle: demo.projectTitle,
      decision: 'archived',
      reviewerNotes: 'Keep sending future work.',
    },
    {
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: fakeFetch as typeof fetch,
    }
  );
  assert.equal(decisionRes.sent, true);
});

test('Gate phone lookup never grants entry and individual check-in enforces duplicate/refund/cancel protection', async () => {
  const { store, db } = createGateMockDb({
    ticketOrders: {
      'ord-1': {
        referenceId: 'CHN-TKT-001',
        eventTitle: 'Chenab Live',
        categoryName: 'Standard',
        quantity: 3,
        attendeeName: 'Aarav',
        attendeeEmail: 'aarav@example.com',
        attendeePhone: '+91 98765 43210',
        status: 'confirmed',
        paymentStatus: 'captured',
      },
    },
    issuedTickets: {
      'CHN-TKT-001-T01': {
        orderId: 'ord-1',
        orderReferenceId: 'CHN-TKT-001',
        seatNumber: 1,
        categoryName: 'Standard',
        attendeeName: 'Aarav',
        status: 'valid',
        qrTokenHash: 'secret_hash_should_never_leak',
      },
      'CHN-TKT-001-T02': {
        orderId: 'ord-1',
        orderReferenceId: 'CHN-TKT-001',
        seatNumber: 2,
        categoryName: 'Standard',
        attendeeName: 'Aarav',
        status: 'refunded',
        qrTokenHash: 'secret_hash_2',
      },
      'CHN-TKT-001-T03': {
        orderId: 'ord-1',
        orderReferenceId: 'CHN-TKT-001',
        seatNumber: 3,
        categoryName: 'Standard',
        attendeeName: 'Aarav',
        status: 'cancelled',
        qrTokenHash: 'secret_hash_3',
      },
    },
  });

  // Phone lookup finds booking & individual tickets without leaking hash or checking anyone in
  const lookup = await lookupBookingsByPhone(db as any, '9876543210');
  assert.equal(lookup.ok, true);
  if (lookup.ok) {
    assert.equal(lookup.matches.length, 1);
    assert.equal(lookup.matches[0].tickets.length, 3);
    assert.equal(lookup.matches[0].tickets[0].status, 'valid');
    assert.equal('qrTokenHash' in lookup.matches[0].tickets[0], false);
  }
  assert.equal(store.issuedTickets['CHN-TKT-001-T01'].status, 'valid');

  // Check in valid ticket succeeds once
  const firstCheckIn = await checkInTicketById(db as any, {
    ticketId: 'CHN-TKT-001-T01',
    actorEmail: 'gate@chenabmedia.in',
    actorUid: 'staff-1',
    actorRole: 'admin',
  });
  assert.equal(firstCheckIn.ok, true);
  assert.equal(store.issuedTickets['CHN-TKT-001-T01'].status, 'checked_in');
  assert.equal(Object.keys(store.auditLogs).length, 1);

  // Duplicate check-in is rejected
  const duplicateCheckIn = await checkInTicketById(db as any, {
    ticketId: 'CHN-TKT-001-T01',
    actorEmail: 'gate@chenabmedia.in',
    actorUid: 'staff-1',
    actorRole: 'admin',
  });
  assert.equal(duplicateCheckIn.ok, false);
  if (!duplicateCheckIn.ok) {
    assert.equal(duplicateCheckIn.status, 409);
    assert.equal(duplicateCheckIn.code, 'TICKET_ALREADY_CHECKED_IN');
  }

  // Refunded and cancelled tickets are rejected
  const refundedCheckIn = await checkInTicketById(db as any, {
    ticketId: 'CHN-TKT-001-T02',
    actorEmail: 'gate@chenabmedia.in',
    actorUid: 'staff-1',
    actorRole: 'admin',
  });
  assert.equal(refundedCheckIn.ok, false);
  if (!refundedCheckIn.ok) assert.equal(refundedCheckIn.code, 'TICKET_REFUNDED');

  const cancelledCheckIn = await checkInTicketById(db as any, {
    ticketId: 'CHN-TKT-001-T03',
    actorEmail: 'gate@chenabmedia.in',
    actorUid: 'staff-1',
    actorRole: 'admin',
  });
  assert.equal(cancelledCheckIn.ok, false);
  if (!cancelledCheckIn.ok) assert.equal(cancelledCheckIn.code, 'TICKET_CANCELLED');

  // Check-in history returns checked-in ticket without qrTokenHash
  const history = await listRecentCheckIns(db as any, 20);
  assert.equal(history.length, 1);
  assert.equal(history[0].id, 'CHN-TKT-001-T01');
  assert.equal('qrTokenHash' in history[0], false);
});
