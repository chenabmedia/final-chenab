import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import {
  getEntityPublishActionConfig,
  upsertEntityInCmsState,
} from '../src/lib/cmsPublishing';
import {
  createEmptyPublishedCmsState,
  sanitizePublishedCmsForPublic,
} from '../src/lib/cmsEmptyState';
import {
  readPublishedCmsFromAdminSdk,
  saveCmsEntityAdminSdk,
  type VerifiedAdminActor,
} from '../src/server/firebaseAdmin';
import { validateAndSanitizeCmsEntity } from '../src/server/payloadValidation';
import type { CmsArtist, CmsEvent, CmsRelease } from '../src/types/media';

const SUPER_ADMIN: VerifiedAdminActor = {
  uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
  email: 'shahtohid722@gmail.com',
  displayName: 'CHENAB Owner',
  role: 'super_admin',
  isBootstrapped: true,
};

const ADMIN_ACTOR: VerifiedAdminActor = {
  uid: 'admin-uid-1',
  email: 'admin@chenabmedia.in',
  displayName: 'Label Admin',
  role: 'admin',
  isBootstrapped: false,
};

const EDITOR_ACTOR: VerifiedAdminActor = {
  uid: 'editor-uid-1',
  email: 'editor@chenabmedia.in',
  displayName: 'Roster Editor',
  role: 'editor',
  isBootstrapped: false,
};

function makeArtist(overrides: Partial<CmsArtist> = {}): CmsArtist {
  return {
    id: 'art-test-01',
    slug: 'noor-khan',
    name: 'Noor Khan',
    discipline: 'Vocalist / Composer',
    origin: 'Doda, J&K',
    bio: 'Mountain folk and contemporary electronic producer.',
    portraitImage: 'https://ik.imagekit.io/chenab/noor.jpg',
    portraitMediaId: 'media-noor-01',
    portraitPlate: 'studio-01',
    socialLinks: { instagram: 'https://instagram.com/noorkhan' },
    publishStatus: 'published',
    sortOrder: 0,
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function makeRelease(overrides: Partial<CmsRelease> = {}): CmsRelease {
  return {
    id: 'rel-test-01',
    catalogNumber: 'CHN-201',
    title: 'Winter Echoes',
    artistName: 'Noor Khan',
    artistSlug: 'noor-khan',
    releaseType: 'EP',
    releaseDate: '2026-12-18',
    streamingUrl: 'https://open.spotify.com/album/winter',
    streamingLabel: 'Listen on Spotify',
    coverImage: 'https://ik.imagekit.io/chenab/winter.jpg',
    coverMediaId: 'media-winter-01',
    artworkPlate: 'plate-01',
    notes: 'Recorded in the Chenab Valley.',
    credits: 'Produced by Noor Khan',
    tracks: [{ number: '01', title: 'Snowline', duration: '03:42' }],
    publishStatus: 'published',
    sortOrder: 0,
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<CmsEvent> = {}): CmsEvent {
  return {
    id: 'ev-test-01',
    slug: 'chenab-winter-showcase',
    title: 'CHENAB Winter Showcase',
    date: '2027-01-24',
    time: '19:30 IST',
    venue: 'Abhinav Theatre',
    city: 'Jammu',
    status: 'Announced',
    posterImage: 'https://ik.imagekit.io/chenab/showcase.jpg',
    posterMediaId: 'media-showcase-01',
    description: 'Live label showcase featuring new releases.',
    ticketPath: '/ticket',
    lineupNote: 'Doors open at 18:30 IST.',
    publishStatus: 'published',
    sortOrder: 0,
    isSamplePlaceholder: false,
    ...overrides,
  };
}

function createTransactionalMockDb(initial?: {
  artists?: Record<string, Record<string, unknown>>;
  releases?: Record<string, Record<string, unknown>>;
  events?: Record<string, Record<string, unknown>>;
  sitePages?: Record<string, Record<string, unknown>>;
}) {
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
      where: (field: string, op: string, value: unknown) => ({
        limit: () => ({
          get: async () => {
            const entries = Object.entries(store[col] ?? {}).filter(([, data]) =>
              op === '==' ? data[field] === value : false
            );
            return {
              docs: entries.map(([id, data]) => ({ id, data: () => data })),
            };
          },
        }),
      }),
    }),
    runTransaction: async <R>(fn: (tx: any) => Promise<R>): Promise<R> => {
      const staged: Array<{ col: string; id: string; data: Record<string, unknown> }> = [];
      const tx = {
        get: async (ref: { col: string; id: string }) => ({
          exists: Boolean(store[ref.col]?.[ref.id]),
          id: ref.id,
          data: () => store[ref.col]?.[ref.id],
        }),
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push({ col: ref.col, id: ref.id, data });
        },
        create: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push({ col: ref.col, id: ref.id, data });
        },
      };
      const result = await fn(tx);
      for (const write of staged) {
        if (!store[write.col]) store[write.col] = {};
        store[write.col][write.id] = write.data;
      }
      return result;
    },
  };

  return { store, dbClient };
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr !== 'object') {
        srv.close();
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

test('getEntityPublishActionConfig reflects selected status and RBAC accurately for artists, releases, and events', () => {
  // Admin selecting Published -> Publish <Entity> with mode='publish'
  assert.deepEqual(
    getEntityPublishActionConfig({
      entityKind: 'artist',
      selectedStatus: 'published',
      canManageLifecycle: true,
    }),
    {
      mode: 'publish',
      effectiveRequestedStatus: 'published',
      idleLabel: 'Publish Artist',
      savingLabel: 'Publishing...',
      helperText: 'Publishes this artist live to the public CHENAB catalogue.',
    }
  );
  assert.equal(
    getEntityPublishActionConfig({
      entityKind: 'release',
      selectedStatus: 'published',
      canManageLifecycle: true,
    }).idleLabel,
    'Publish Release'
  );
  assert.equal(
    getEntityPublishActionConfig({
      entityKind: 'event',
      selectedStatus: 'published',
      canManageLifecycle: true,
    }).idleLabel,
    'Publish Event'
  );

  // Admin selecting Draft -> Save to Draft with mode='draft'
  const draftCfg = getEntityPublishActionConfig({
    entityKind: 'release',
    selectedStatus: 'draft',
    canManageLifecycle: true,
  });
  assert.equal(draftCfg.mode, 'draft');
  assert.equal(draftCfg.idleLabel, 'Save to Draft');

  // Admin selecting Archived -> Save as Archived with mode='draft'
  const archiveCfg = getEntityPublishActionConfig({
    entityKind: 'artist',
    selectedStatus: 'archived',
    canManageLifecycle: true,
  });
  assert.equal(archiveCfg.mode, 'draft');
  assert.equal(archiveCfg.effectiveRequestedStatus, 'archived');
  assert.equal(archiveCfg.idleLabel, 'Save as Archived');

  // Editor is always locked to draft mode and 'Save to Draft'
  const editorCfg = getEntityPublishActionConfig({
    entityKind: 'artist',
    selectedStatus: 'published',
    canManageLifecycle: false,
  });
  assert.equal(editorCfg.mode, 'draft');
  assert.equal(editorCfg.effectiveRequestedStatus, 'draft');
  assert.equal(editorCfg.idleLabel, 'Save to Draft');
});

test('upsertEntityInCmsState adds new records and updates existing records cleanly', () => {
  const base = createEmptyPublishedCmsState();
  const a1 = makeArtist({ id: 'art-1', name: 'One' });
  const a2 = makeArtist({ id: 'art-2', name: 'Two' });

  const afterInsert = upsertEntityInCmsState(base, 'artists', a1, 'admin@chenabmedia.in');
  assert.equal(afterInsert.artists.length, 1);
  assert.equal(afterInsert.artists[0].name, 'One');

  const afterSecond = upsertEntityInCmsState(afterInsert, 'artists', a2, 'admin@chenabmedia.in');
  assert.equal(afterSecond.artists.length, 2);

  const updated = upsertEntityInCmsState(
    afterSecond,
    'artists',
    { ...a1, name: 'One Updated', publishStatus: 'draft' },
    'admin@chenabmedia.in'
  );
  assert.equal(updated.artists.length, 2);
  assert.equal(updated.artists[0].name, 'One Updated');
  assert.equal(updated.artists[0].publishStatus, 'draft');
});

test('validateAndSanitizeCmsEntity validates artists, releases, and events and rejects ID mismatches or bad fields', () => {
  const artistRes = validateAndSanitizeCmsEntity('artists', makeArtist(), 'art-test-01', {
    allowLocalDevUrls: false,
  });
  assert.equal(artistRes.ok, true);

  const releaseRes = validateAndSanitizeCmsEntity('releases', makeRelease(), 'rel-test-01', {
    allowLocalDevUrls: false,
  });
  assert.equal(releaseRes.ok, true);

  const eventRes = validateAndSanitizeCmsEntity('events', makeEvent(), 'ev-test-01', {
    allowLocalDevUrls: false,
  });
  assert.equal(eventRes.ok, true);

  const mismatch = validateAndSanitizeCmsEntity('artists', makeArtist(), 'different-id', {
    allowLocalDevUrls: false,
  });
  assert.equal(mismatch.ok, false);

  const unexpectedKey = validateAndSanitizeCmsEntity(
    'releases',
    { ...makeRelease(), bypass: true },
    'rel-test-01',
    { allowLocalDevUrls: false }
  );
  assert.equal(unexpectedKey.ok, false);
});

test('saveCmsEntityAdminSdk persists Published artists/releases/events, preserves createdAt on edits, handles unpublishing, and blocks editors', async () => {
  const { store, dbClient } = createTransactionalMockDb();

  // 1. Create and publish new Artist directly
  const artSave = await saveCmsEntityAdminSdk({
    entityType: 'artists',
    entity: makeArtist({ publishStatus: 'published' }),
    sortOrder: 0,
    mode: 'publish',
    actor: SUPER_ADMIN,
    dbClient: dbClient as any,
  });
  assert.equal(artSave.publishStatus, 'published');
  assert.equal(store.artists['art-test-01']?.publishStatus, 'published');
  const firstCreatedAt = store.artists['art-test-01']?.createdAt;
  assert.ok(firstCreatedAt);

  // 2. Create and publish new Release directly
  const relSave = await saveCmsEntityAdminSdk({
    entityType: 'releases',
    entity: makeRelease({ publishStatus: 'published' }),
    sortOrder: 0,
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(relSave.publishStatus, 'published');
  assert.equal(store.releases['rel-test-01']?.publishStatus, 'published');

  // 3. Create Draft release -> stays private in drafts (even if requestedStatus was spoofed on draft mode)
  const draftRelSave = await saveCmsEntityAdminSdk({
    entityType: 'releases',
    entity: makeRelease({ id: 'rel-draft-02', title: 'Private Demo', publishStatus: 'published' }),
    sortOrder: 1,
    mode: 'draft',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(draftRelSave.publishStatus, 'draft');
  assert.equal(store.releases['rel-draft-02']?.publishStatus, 'draft');

  // 4. Create and publish Event
  const evSave = await saveCmsEntityAdminSdk({
    entityType: 'events',
    entity: makeEvent({ publishStatus: 'published' }),
    sortOrder: 0,
    mode: 'publish',
    actor: SUPER_ADMIN,
    dbClient: dbClient as any,
  });
  assert.equal(evSave.publishStatus, 'published');

  // 5. Editing existing published artist keeps published & preserves original createdAt
  const editPublishedArt = await saveCmsEntityAdminSdk({
    entityType: 'artists',
    entity: makeArtist({ bio: 'Updated artist biography.', publishStatus: 'published' }),
    sortOrder: 0,
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(editPublishedArt.publishStatus, 'published');
  assert.equal(store.artists['art-test-01']?.createdAt, firstCreatedAt);
  assert.equal(store.artists['art-test-01']?.bio, 'Updated artist biography.');

  // 6. Unpublishing existing published artist to 'draft' succeeds for Admin
  const unpublishArt = await saveCmsEntityAdminSdk({
    entityType: 'artists',
    entity: makeArtist({ publishStatus: 'draft' }),
    sortOrder: 0,
    mode: 'draft',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  assert.equal(unpublishArt.publishStatus, 'draft');
  assert.equal(store.artists['art-test-01']?.publishStatus, 'draft');

  // 7. Editor is rejected when calling mode='publish'
  await assert.rejects(
    () =>
      saveCmsEntityAdminSdk({
        entityType: 'releases',
        entity: makeRelease({ id: 'rel-editor-03', publishStatus: 'published' }),
        mode: 'publish',
        actor: EDITOR_ACTOR,
        dbClient: dbClient as any,
      }),
    /not permitted to publish/i
  );

  // 8. Verify audit logs recorded the mutations
  assert.equal(Object.keys(store.auditLogs).length, 6);
});

test('readPublishedCmsFromAdminSdk returns published catalog entities even before sitePages/published exists and excludes drafts', async () => {
  // 1. Empty store returns null
  const emptyMock = createTransactionalMockDb();
  const emptyRes = await readPublishedCmsFromAdminSdk({
    credentialStatus: { mode: 'service_account_json', valid: true },
    dbClient: emptyMock.dbClient as any,
  });
  assert.equal(emptyRes, null);

  // 2. Store with published artist & release + draft release, WITHOUT sitePages/published
  const mockWithCatalog = createTransactionalMockDb({
    artists: {
      'art-live': makeArtist({ id: 'art-live', publishStatus: 'published' }) as unknown as Record<string, unknown>,
      'art-draft': makeArtist({ id: 'art-draft', publishStatus: 'draft' }) as unknown as Record<string, unknown>,
    },
    releases: {
      'rel-live': makeRelease({ id: 'rel-live', publishStatus: 'published' }) as unknown as Record<string, unknown>,
      'rel-draft': makeRelease({ id: 'rel-draft', publishStatus: 'draft' }) as unknown as Record<string, unknown>,
    },
  });

  const published = await readPublishedCmsFromAdminSdk({
    credentialStatus: { mode: 'service_account_json', valid: true },
    dbClient: mockWithCatalog.dbClient as any,
  });
  assert.ok(published);
  assert.equal(published.artists.length, 1);
  assert.equal(published.artists[0].id, 'art-live');
  assert.equal(published.releases.length, 1);
  assert.equal(published.releases[0].id, 'rel-live');

  // 3. sanitizePublishedCmsForPublic also drops any draft/archived records defensively
  const sanitized = sanitizePublishedCmsForPublic({
    ...createEmptyPublishedCmsState(),
    artists: [
      makeArtist({ id: 'a-pub', publishStatus: 'published' }),
      makeArtist({ id: 'a-draft', publishStatus: 'draft' }),
      makeArtist({ id: 'a-arch', publishStatus: 'archived' }),
    ],
    releases: [
      makeRelease({ id: 'r-pub', publishStatus: 'published' }),
      makeRelease({ id: 'r-draft', publishStatus: 'draft' }),
    ],
    events: [
      makeEvent({ id: 'e-pub', publishStatus: 'published' }),
      makeEvent({ id: 'e-arch', publishStatus: 'archived' }),
    ],
  });
  assert.deepEqual(
    sanitized.artists.map((a) => a.id),
    ['a-pub']
  );
  assert.deepEqual(
    sanitized.releases.map((r) => r.id),
    ['r-pub']
  );
  assert.deepEqual(
    sanitized.events.map((e) => e.id),
    ['e-pub']
  );
});

test('PUT /api/admin/cms/entities/:entityType/:id requires authentication and rejects invalid requests', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSkipStart = process.env.SKIP_SERVER_AUTO_START;
  const prevDisableVite = process.env.DISABLE_VITE_MIDDLEWARE;

  process.env.NODE_ENV = 'production';
  process.env.SKIP_SERVER_AUTO_START = 'true';
  process.env.DISABLE_VITE_MIDDLEWARE = 'true';

  const { createAppServer } = await import('../server');
  const app = await createAppServer();
  const port = await getFreePort();
  const server = app.listen(port, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const unauth = await fetch(`${baseUrl}/api/admin/cms/entities/artists/art-test-01`, {
      method: 'PUT',
      headers: {
        Origin: 'https://admin.chenabmedia.in',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ entity: makeArtist(), mode: 'publish' }),
    });
    assert.equal(unauth.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    process.env.NODE_ENV = prevNodeEnv;
    process.env.SKIP_SERVER_AUTO_START = prevSkipStart;
    process.env.DISABLE_VITE_MIDDLEWARE = prevDisableVite;
  }
});

test('editing an existing draft Artist, Release, and Event and selecting Published promotes them and surfaces them publicly without sitePages/published', async () => {
  const { store, dbClient } = createTransactionalMockDb({
    artists: {
      'art-draft-1': {
        ...makeArtist({ id: 'art-draft-1', publishStatus: 'draft' }),
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    },
    releases: {
      'rel-draft-1': {
        ...makeRelease({ id: 'rel-draft-1', publishStatus: 'draft' }),
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    },
    events: {
      'ev-draft-1': {
        ...makeEvent({ id: 'ev-draft-1', publishStatus: 'draft' }),
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    },
  });

  // Initially all three are drafts and sitePages/published does not exist -> public sees nothing
  const beforePublish = await readPublishedCmsFromAdminSdk({
    credentialStatus: { mode: 'service_account_json', valid: true },
    dbClient: dbClient as any,
  });
  assert.equal(beforePublish, null);

  // Admin promotes each existing draft to published
  const artResult = await saveCmsEntityAdminSdk({
    entityType: 'artists',
    entity: makeArtist({ id: 'art-draft-1', publishStatus: 'published' }),
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });
  const relResult = await saveCmsEntityAdminSdk({
    entityType: 'releases',
    entity: makeRelease({ id: 'rel-draft-1', publishStatus: 'published' }),
    mode: 'publish',
    actor: SUPER_ADMIN,
    dbClient: dbClient as any,
  });
  const evResult = await saveCmsEntityAdminSdk({
    entityType: 'events',
    entity: makeEvent({ id: 'ev-draft-1', publishStatus: 'published' }),
    mode: 'publish',
    actor: ADMIN_ACTOR,
    dbClient: dbClient as any,
  });

  assert.equal(artResult.publishStatus, 'published');
  assert.equal(relResult.publishStatus, 'published');
  assert.equal(evResult.publishStatus, 'published');
  assert.equal(store.artists['art-draft-1']?.createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(store.releases['rel-draft-1']?.createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(store.events['ev-draft-1']?.createdAt, '2026-12-01T00:00:00.000Z');

  // Even without sitePages/published, all three promoted entities appear on public reads
  const afterPublish = await readPublishedCmsFromAdminSdk({
    credentialStatus: { mode: 'service_account_json', valid: true },
    dbClient: dbClient as any,
  });
  assert.ok(afterPublish);
  assert.deepEqual(
    afterPublish.artists.map((a) => a.id),
    ['art-draft-1']
  );
  assert.deepEqual(
    afterPublish.releases.map((r) => r.id),
    ['rel-draft-1']
  );
  assert.deepEqual(
    afterPublish.events.map((e) => e.id),
    ['ev-draft-1']
  );
});

test('Artist, Release, and Event admin managers submit via saveCmsEntityRecord (PUT /api/admin/cms/entities/:entityType/:id) and show notices only after persistence', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const adminApiSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/adminApi.ts'), 'utf8');
  assert.ok(
    adminApiSrc.includes("`/api/admin/cms/entities/${params.entityType}/${encodeURIComponent(params.entity.id)}`")
  );

  for (const [file, entityType] of [
    ['src/components/admin/ArtistsManagerSection.tsx', "'artists'"],
    ['src/components/admin/ReleasesManagerSection.tsx', "'releases'"],
    ['src/components/admin/EventsManagerSection.tsx', "'events'"],
  ] as const) {
    const src = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    assert.ok(src.includes('saveCmsEntityRecord('), `${file} must call saveCmsEntityRecord`);
    assert.ok(src.includes(`entityType: ${entityType}`), `${file} must pass entityType ${entityType}`);
    assert.ok(src.includes('getEntityPublishActionConfig('), `${file} must compute dynamic action config`);
    assert.ok(src.includes('actionConfig.idleLabel'), `${file} must render dynamic action button label`);
    const saveIdx = src.indexOf('await saveCmsEntityRecord(');
    const noticeIdx = src.indexOf('setNotice(', saveIdx);
    assert.ok(saveIdx > -1 && noticeIdx > saveIdx, `${file} must call setNotice only after saveCmsEntityRecord resolves`);
  }
});

