import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  getEntityPublishActionConfig,
  resolveFeaturedArtistEntry,
  resolveReleaseArtistSlug,
  slugifyEntityLabel,
} from '../src/lib/cmsPublishing';
import { stripEntityAuditFields } from '../src/lib/adminApi';
import { filterReleases } from '../src/lib/validation';
import {
  saveCmsEntityAdminSdk,
  saveSiteContentAdminSdk,
  saveTicketedShowAdminSdk,
  type VerifiedAdminActor,
} from '../src/server/firebaseAdmin';
import {
  validateAndSanitizeCmsEntity,
  validateAndSanitizeSiteContentPatch,
  validateAndSanitizeTicketedEvent,
} from '../src/server/payloadValidation';
import type { CmsArtist, CmsEvent, CmsRelease, CmsTicketedEvent } from '../src/types/media';

const ADMIN_ACTOR: VerifiedAdminActor = {
  uid: 'admin-uid-sync',
  email: 'admin@chenabmedia.in',
  displayName: 'Label Admin',
  role: 'admin',
  isBootstrapped: false,
};

const EDITOR_ACTOR: VerifiedAdminActor = {
  uid: 'editor-uid-sync',
  email: 'editor@chenabmedia.in',
  displayName: 'Roster Editor',
  role: 'editor',
  isBootstrapped: false,
};

function makeRelease(overrides: Partial<CmsRelease> = {}): CmsRelease {
  return {
    id: 'rel-sync-01',
    catalogNumber: 'CHN-301',
    title: 'Riverbank Drift',
    artistName: 'Noor Khan',
    artistSlug: 'noor-khan',
    releaseType: 'Single',
    releaseDate: '2026-12-18',
    streamingUrl: 'https://open.spotify.com/track/riverbank',
    streamingLabel: 'Listen on Spotify',
    coverImage: 'https://ik.imagekit.io/chenab/riverbank.jpg',
    coverMediaId: 'media-riverbank-01',
    artworkPlate: 'plate-01',
    notes: 'Recorded live in Jammu.',
    credits: 'Mixed by Noor Khan',
    tracks: [{ number: '01', title: 'Riverbank Drift', duration: '03:55' }],
    publishStatus: 'published',
    sortOrder: 0,
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function makeArtist(overrides: Partial<CmsArtist> = {}): CmsArtist {
  return {
    id: 'art-sync-01',
    slug: 'noor-khan',
    name: 'Noor Khan',
    discipline: 'Producer',
    origin: 'Doda',
    bio: 'Independent producer from Chenab Valley.',
    portraitImage: 'https://ik.imagekit.io/chenab/noor.jpg',
    portraitMediaId: 'media-noor-01',
    portraitPlate: 'studio-01',
    socialLinks: {},
    publishStatus: 'published',
    sortOrder: 0,
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<CmsEvent> = {}): CmsEvent {
  return {
    id: 'ev-sync-01',
    slug: 'winter-room',
    title: 'Winter Room',
    date: '2027-02-01',
    time: '19:00 IST',
    venue: 'Abhinav Theatre',
    city: 'Jammu',
    status: 'Tickets Live',
    posterImage: 'https://ik.imagekit.io/chenab/winter-room.jpg',
    posterMediaId: 'media-ev-01',
    description: 'Evening showcase.',
    ticketPath: '/ticket',
    lineupNote: 'Doors at 18:00.',
    publishStatus: 'published',
    sortOrder: 0,
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function makeTicketedEvent(overrides: Partial<CmsTicketedEvent> = {}): CmsTicketedEvent {
  return {
    id: 'show-winter-room',
    title: 'Winter Room Live',
    subtitle: 'CHENAB Showcase Series',
    associatedEventId: 'ev-sync-01',
    description: 'An intimate live performance in Jammu.',
    showStatus: 'Tickets Live',
    date: '2027-02-01',
    doorsOpen: '18:00 IST',
    venueName: 'Abhinav Theatre',
    venueAddress: 'Canal Road, Jammu',
    ageRestriction: '18+',
    posterImage: 'https://ik.imagekit.io/chenab/winter-room.jpg',
    posterMediaId: 'media-ev-01',
    bookingNotes: ['Carry valid photo ID.'],
    categories: [
      {
        id: 'cat-ga',
        name: 'General Admission',
        description: 'Standing access.',
        priceInr: 499,
        availableQuantity: 100,
        maxPerOrder: 4,
      },
    ],
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function createTransactionalMockDb(initial?: {
  artists?: Record<string, Record<string, unknown>>;
  releases?: Record<string, Record<string, unknown>>;
  events?: Record<string, Record<string, unknown>>;
  sitePages?: Record<string, Record<string, unknown>>;
}, options?: { failCommit?: boolean }) {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    artists: { ...(initial?.artists ?? {}) },
    releases: { ...(initial?.releases ?? {}) },
    events: { ...(initial?.events ?? {}) },
    sitePages: { ...(initial?.sitePages ?? {}) },
    auditLogs: {},
  };

  const makeDocRef = (col: string, id: string) => ({
    col,
    id,
    get: async () => ({
      exists: Boolean(store[col]?.[id]),
      id,
      data: () => store[col]?.[id],
    }),
  });

  const dbClient = {
    collection: (col: string) => ({
      doc: (id: string) => makeDocRef(col, id),
    }),
    runTransaction: async <R>(fn: (tx: any) => Promise<R>): Promise<R> => {
      const staged: Array<{ col: string; id: string; data: Record<string, unknown>; merge?: boolean }> = [];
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
          staged.push({ col: ref.col, id: ref.id, data, merge: opts?.merge });
        },
        create: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push({ col: ref.col, id: ref.id, data });
        },
      };
      const result = await fn(tx);
      if (options?.failCommit) {
        throw new Error('TRANSACTION_COMMIT_FAILED');
      }
      for (const write of staged) {
        if (!store[write.col]) store[write.col] = {};
        store[write.col][write.id] = write.merge
          ? { ...(store[write.col][write.id] ?? {}), ...write.data }
          : write.data;
      }
      return result;
    },
  };

  return { store, dbClient };
}

test('getEntityPublishActionConfig enforces single Publish / Save Changes workflow and editor lock', () => {
  const newCfg = getEntityPublishActionConfig({
    entityKind: 'release',
    isNew: true,
    canManageLifecycle: true,
  });
  assert.equal(newCfg.idleLabel, 'Publish');
  assert.equal(newCfg.mode, 'publish');
  assert.equal(newCfg.effectiveRequestedStatus, 'published');

  const pubCfg = getEntityPublishActionConfig({
    entityKind: 'artist',
    selectedStatus: 'published',
    isNew: false,
    canManageLifecycle: true,
  });
  assert.equal(pubCfg.idleLabel, 'Save Changes');
  assert.equal(pubCfg.mode, 'publish');
  assert.equal(pubCfg.effectiveRequestedStatus, 'published');

  const draftCfg = getEntityPublishActionConfig({
    entityKind: 'event',
    selectedStatus: 'draft',
    isNew: false,
    canManageLifecycle: true,
  });
  assert.equal(draftCfg.idleLabel, 'Save Changes');
  assert.equal(draftCfg.mode, 'draft');
  assert.equal(draftCfg.effectiveRequestedStatus, 'draft');

  const archivedCfg = getEntityPublishActionConfig({
    entityKind: 'release',
    selectedStatus: 'archived',
    isNew: false,
    canManageLifecycle: true,
  });
  assert.equal(archivedCfg.idleLabel, 'Save Changes');
  assert.equal(archivedCfg.mode, 'draft');
  assert.equal(archivedCfg.effectiveRequestedStatus, 'archived');

  const editorCfg = getEntityPublishActionConfig({
    entityKind: 'release',
    selectedStatus: 'published',
    isNew: true,
    canManageLifecycle: false,
  });
  assert.equal(editorCfg.mode, 'draft');
  assert.equal(editorCfg.effectiveRequestedStatus, 'draft');
});

test('slugifyEntityLabel, resolveReleaseArtistSlug, and resolveFeaturedArtistEntry resolve names cleanly without stale slugs', () => {
  const roster = [
    { name: 'Noor Khan', slug: 'noor-khan-official' },
    { name: 'Aarif Mir', slug: 'aarif-mir' },
  ];

  assert.equal(slugifyEntityLabel('  Zoya & The Pines! '), 'zoya-the-pines');
  assert.equal(resolveReleaseArtistSlug('Noor Khan', roster), 'noor-khan-official');
  assert.equal(resolveReleaseArtistSlug('noor khan', roster), 'noor-khan-official');
  assert.equal(resolveReleaseArtistSlug('Guest Collective', roster), 'guest-collective');
  assert.equal(resolveReleaseArtistSlug('   ', roster), '');

  assert.deepEqual(resolveFeaturedArtistEntry('AARIF MIR', roster), {
    name: 'Aarif Mir',
    slug: 'aarif-mir',
  });
  assert.deepEqual(resolveFeaturedArtistEntry('aarif-mir', roster), {
    name: 'Aarif Mir',
    slug: 'aarif-mir',
  });
  assert.deepEqual(resolveFeaturedArtistEntry('New Guest', roster), {
    name: 'New Guest',
    slug: 'new-guest',
  });
  assert.equal(resolveFeaturedArtistEntry('   ', roster), null);
});

test('stripEntityAuditFields removes createdAt, updatedAt, and updatedBy without mutating input', () => {
  const input = {
    ...makeRelease(),
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    updatedBy: 'admin@chenabmedia.in',
  };
  const stripped = stripEntityAuditFields(input) as Record<string, unknown>;
  assert.equal('createdAt' in stripped, false);
  assert.equal('updatedAt' in stripped, false);
  assert.equal('updatedBy' in stripped, false);
  assert.equal(stripped.title, 'Riverbank Drift');
  assert.equal(input.createdAt, '2026-12-01T00:00:00.000Z');
});

test('filterReleases matches featuredArtists names case-insensitively', () => {
  const releases = [
    makeRelease({ id: 'r1', title: 'Alpha', featuredArtists: ['Aarif Mir', 'Zoya'] }),
    makeRelease({ id: 'r2', title: 'Beta', featuredArtists: ['Kabeer'] }),
  ];
  const matched = filterReleases(releases, 'All', 'aarif mir');
  assert.deepEqual(
    matched.map((r) => r.id),
    ['r1']
  );
  const matchedPartial = filterReleases(releases, 'All', 'zoy');
  assert.deepEqual(
    matchedPartial.map((r) => r.id),
    ['r1']
  );
});

test('validateAndSanitizeCmsEntity trims and dedupes featuredArtists/featuredArtistSlugs and rejects invalid entries', () => {
  const valid = validateAndSanitizeCmsEntity(
    'releases',
    makeRelease({
      featuredArtists: ['  Aarif Mir  ', 'Aarif Mir', '', 'Zoya'],
      featuredArtistSlugs: [' aarif-mir ', 'aarif-mir', 'zoya'],
    }),
    'rel-sync-01',
    { allowLocalDevUrls: false }
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    const rel = valid.entity as CmsRelease;
    assert.deepEqual(rel.featuredArtists, ['Aarif Mir', 'Zoya']);
    assert.deepEqual(rel.featuredArtistSlugs, ['aarif-mir', 'zoya']);
  }

  const tooMany = validateAndSanitizeCmsEntity(
    'releases',
    makeRelease({
      featuredArtists: Array.from({ length: 21 }, (_, i) => `Artist ${i}`),
    }),
    'rel-sync-01',
    { allowLocalDevUrls: false }
  );
  assert.equal(tooMany.ok, false);

  const nonString = validateAndSanitizeCmsEntity(
    'releases',
    makeRelease({ featuredArtists: [123 as unknown as string] }),
    'rel-sync-01',
    { allowLocalDevUrls: false }
  );
  assert.equal(nonString.ok, false);
});

test('validateAndSanitizeTicketedEvent validates new optional fields and rejects invalid status, keys, or http URLs', () => {
  const ok = validateAndSanitizeTicketedEvent(makeTicketedEvent(), { allowLocalDevUrls: false });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.ticketedEvent.associatedEventId, 'ev-sync-01');
    assert.equal(ok.ticketedEvent.showStatus, 'Tickets Live');
    assert.equal(ok.ticketedEvent.description, 'An intimate live performance in Jammu.');
  }

  const badStatus = validateAndSanitizeTicketedEvent(
    makeTicketedEvent({ showStatus: 'SoldOutNow' as CmsTicketedEvent['showStatus'] }),
    { allowLocalDevUrls: false }
  );
  assert.equal(badStatus.ok, false);

  const unexpectedKey = validateAndSanitizeTicketedEvent(
    { ...makeTicketedEvent(), rogueField: true },
    { allowLocalDevUrls: false }
  );
  assert.equal(unexpectedKey.ok, false);

  const insecurePoster = validateAndSanitizeTicketedEvent(
    makeTicketedEvent({ posterImage: 'http://insecure.example.com/poster.jpg' }),
    { allowLocalDevUrls: false }
  );
  assert.equal(insecurePoster.ok, false);
});

test('validateAndSanitizeSiteContentPatch accepts valid partials and rejects catalog/show keys or unsafe URLs', () => {
  const valid = validateAndSanitizeSiteContentPatch(
    {
      homepageHero: {
        mediaId: 'hero-1',
        imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg',
        alt: 'CHENAB Valley',
      },
      siteSettings: {
        brandName: 'CHENAB Media',
        instagramUrl: 'https://instagram.com/chenabmedia',
      },
    },
    { allowLocalDevUrls: false }
  );
  assert.equal(valid.ok, true);

  const rejectsReleases = validateAndSanitizeSiteContentPatch(
    { releases: [makeRelease()] },
    { allowLocalDevUrls: false }
  );
  assert.equal(rejectsReleases.ok, false);

  const rejectsShow = validateAndSanitizeSiteContentPatch(
    { ticketedEvent: makeTicketedEvent() },
    { allowLocalDevUrls: false }
  );
  assert.equal(rejectsShow.ok, false);

  const rejectsHttp = validateAndSanitizeSiteContentPatch(
    {
      homepageHero: {
        mediaId: 'hero-1',
        imageUrl: 'http://example.com/hero.jpg',
        alt: 'Bad URL',
      },
    },
    { allowLocalDevUrls: false }
  );
  assert.equal(rejectsHttp.ok, false);
});

test('saveCmsEntityAdminSdk returns ISO-serialized entity, preserves legacy fields and status, rejects editor publish, and surfaces failures', async () => {
  const { store, dbClient } = createTransactionalMockDb({
    releases: {
      'rel-existing-pub': {
        ...makeRelease({ id: 'rel-existing-pub', title: 'Old Title', publishStatus: 'published' }),
        legacyNote: 'KEEP_ME',
        createdAt: { toDate: () => new Date('2026-10-01T00:00:00.000Z') },
      },
      'rel-existing-draft': {
        ...makeRelease({ id: 'rel-existing-draft', title: 'Draft Title', publishStatus: 'draft' }),
        createdAt: '2026-11-01T00:00:00.000Z',
      },
      'rel-existing-arch': {
        ...makeRelease({ id: 'rel-existing-arch', title: 'Archived Title', publishStatus: 'archived' }),
        createdAt: '2026-09-01T00:00:00.000Z',
      },
    },
  });

  // 1. New release published directly returns ISO timestamps (no FieldValue sentinel)
  const created = await saveCmsEntityAdminSdk({
    entityType: 'releases',
    entity: makeRelease({ id: 'rel-new-01', publishStatus: 'published' }),
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(created.publishStatus, 'published');
  const createdRecord = created.entity as unknown as Record<string, unknown>;
  assert.equal(typeof createdRecord.createdAt, 'string');
  assert.equal(typeof createdRecord.updatedAt, 'string');
  assert.ok(!Number.isNaN(Date.parse(String(createdRecord.createdAt))));
  assert.ok(!Number.isNaN(Date.parse(String(createdRecord.updatedAt))));

  // 2. Editing published entity preserves createdAt, publishStatus, and legacy field
  const updatedPub = await saveCmsEntityAdminSdk({
    entityType: 'releases',
    entity: makeRelease({ id: 'rel-existing-pub', title: 'New Title', publishStatus: 'published' }),
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(updatedPub.publishStatus, 'published');
  const updatedPubRecord = updatedPub.entity as unknown as Record<string, unknown>;
  assert.equal(updatedPubRecord.createdAt, '2026-10-01T00:00:00.000Z');
  assert.equal(store.releases['rel-existing-pub']?.legacyNote, 'KEEP_ME');
  assert.equal(store.releases['rel-existing-pub']?.title, 'New Title');

  // 3. Editing draft/archived entity in draft mode preserves draft/archived (never auto-publishes)
  const updatedDraft = await saveCmsEntityAdminSdk({
    entityType: 'releases',
    entity: makeRelease({ id: 'rel-existing-draft', title: 'Draft Revised', publishStatus: 'draft' }),
    mode: 'draft',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(updatedDraft.publishStatus, 'draft');
  assert.equal(store.releases['rel-existing-draft']?.publishStatus, 'draft');

  const updatedArch = await saveCmsEntityAdminSdk({
    entityType: 'releases',
    entity: makeRelease({ id: 'rel-existing-arch', title: 'Arch Revised', publishStatus: 'archived' }),
    mode: 'draft',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(updatedArch.publishStatus, 'archived');
  assert.equal(store.releases['rel-existing-arch']?.publishStatus, 'archived');

  // 4. Editor cannot publish
  await assert.rejects(
    () =>
      saveCmsEntityAdminSdk({
        entityType: 'releases',
        entity: makeRelease({ id: 'rel-editor-nope', publishStatus: 'published' }),
        mode: 'publish',
        actor: EDITOR_ACTOR,
        dbClient: dbClient as any,
      }),
    /not permitted to publish/i
  );

  // 5. Failed transaction rejects cleanly
  const failing = createTransactionalMockDb({}, { failCommit: true });
  await assert.rejects(
    () =>
      saveCmsEntityAdminSdk({
        entityType: 'releases',
        entity: makeRelease({ id: 'rel-fail-01' }),
        mode: 'publish',
        actor: ADMIN_ACTOR,
        dbClient: failing.dbClient as any,
      }),
    /TRANSACTION_COMMIT_FAILED/
  );
  assert.equal(failing.store.releases['rel-fail-01'], undefined);
});

test('saveTicketedShowAdminSdk updates draft & published shows without overwriting site copy or catalog collections', async () => {
  const existingArtist = makeArtist({ id: 'art-keep', publishStatus: 'draft' });
  const existingRelease = makeRelease({ id: 'rel-keep', publishStatus: 'archived' });
  const { store, dbClient } = createTransactionalMockDb({
    artists: { 'art-keep': existingArtist as unknown as Record<string, unknown> },
    releases: { 'rel-keep': existingRelease as unknown as Record<string, unknown> },
    sitePages: {
      published: {
        publishStatus: 'published',
        homepageHero: { mediaId: 'h1', imageUrl: 'https://ik.imagekit.io/chenab/h.jpg', alt: 'Hero' },
        homepageContent: { headline: 'Keep Headline' },
      },
    },
  });

  const saved = await saveTicketedShowAdminSdk({
    ticketedEvent: makeTicketedEvent(),
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });

  assert.equal(saved.publishStatus, 'published');
  assert.equal((store.sitePages.draft?.ticketedEvent as CmsTicketedEvent)?.title, 'Winter Room Live');
  assert.equal((store.sitePages.published?.ticketedEvent as CmsTicketedEvent)?.title, 'Winter Room Live');
  assert.deepEqual(store.sitePages.published?.homepageContent, { headline: 'Keep Headline' });
  assert.equal(store.artists['art-keep']?.publishStatus, 'draft');
  assert.equal(store.releases['rel-keep']?.publishStatus, 'archived');

  await assert.rejects(
    () =>
      saveTicketedShowAdminSdk({
        ticketedEvent: makeTicketedEvent({ title: 'Blocked' }),
        mode: 'publish',
        actor: EDITOR_ACTOR,
        dbClient: dbClient as any,
      }),
    /not permitted to publish/i
  );
});

test('saveSiteContentAdminSdk patches only provided keys, preserves ticketedEvent and catalog collections, and blocks editor publish', async () => {
  const existingEvent = makeEvent({ id: 'ev-keep', publishStatus: 'draft' });
  const { store, dbClient } = createTransactionalMockDb({
    events: { 'ev-keep': existingEvent as unknown as Record<string, unknown> },
    sitePages: {
      published: {
        publishStatus: 'published',
        ticketedEvent: makeTicketedEvent({ title: 'Keep Show' }),
        homepageContent: { kicker: 'Old Kicker', headline: 'Old Headline' },
      },
    },
  });

  const saved = await saveSiteContentAdminSdk({
    patch: {
      homepageContent: { kicker: 'New Kicker', headline: 'New Headline' },
    },
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });

  assert.equal(saved.publishStatus, 'published');
  assert.deepEqual(store.sitePages.published?.homepageContent, {
    kicker: 'New Kicker',
    headline: 'New Headline',
  });
  assert.equal((store.sitePages.published?.ticketedEvent as CmsTicketedEvent)?.title, 'Keep Show');
  assert.equal(store.events['ev-keep']?.publishStatus, 'draft');

  await assert.rejects(
    () =>
      saveSiteContentAdminSdk({
        patch: { siteSettings: { brandName: 'Blocked' } },
        mode: 'publish',
        actor: EDITOR_ACTOR,
        dbClient: dbClient as any,
      }),
    /not permitted to publish/i
  );
});

test('server.ts sets Cache-Control no-store on public CMS endpoints', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const routeIdx = serverSrc.indexOf("['/api/cms/published', '/api/cms/content']");
  assert.ok(routeIdx > -1, 'public CMS route handler must exist');
  const handlerSlice = serverSrc.slice(routeIdx, routeIdx + 400);
  assert.ok(
    handlerSlice.includes("Cache-Control") && handlerSlice.includes("no-store"),
    'public CMS route must send Cache-Control: no-store'
  );
});
