import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyFirebaseAdminToken } from '../src/server/firebaseAdmin';

test('Regression: Unverified account claiming shahtohid722@gmail.com (email_verified: false) is strictly rejected with 403', async () => {
  const mockAuthClient = {
    verifyIdToken: async (token: string) => {
      if (token === 'unverified-owner-token') {
        return {
          uid: 'new-auth-uid-xyz-1234',
          email: 'shahtohid722@gmail.com',
          email_verified: false,
          name: 'Primary Owner Unverified',
        };
      }
      throw new Error('Invalid token');
    },
  };

  const mockDbClient = {
    collection: (name: string) => {
      assert.equal(name, 'admins');
      return {
        doc: () => ({
          get: async () => ({
            exists: false,
            data: () => ({}),
          }),
        }),
      };
    },
  };

  const result = await verifyFirebaseAdminToken('unverified-owner-token', {
    authClient: mockAuthClient as any,
    dbClient: mockDbClient as any,
    credentialStatus: { valid: true, mode: 'service_account_json' },
    env: { NODE_ENV: 'production', STRICT_ADMIN_SDK: 'true' },
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 403);
    assert.equal(result.code, 'VERIFIED_EMAIL_REQUIRED');
  }
});

test('Regression: Verified primary owner shahtohid722@gmail.com (email_verified: true) successfully passes backend token verification', async () => {
  const mockAuthClient = {
    verifyIdToken: async (token: string) => {
      if (token === 'verified-owner-token') {
        return {
          uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
          email: 'shahtohid722@gmail.com',
          email_verified: true,
          name: 'Primary Owner Verified',
        };
      }
      throw new Error('Invalid token');
    },
  };

  const mockDbClient = {
    collection: (name: string) => {
      assert.equal(name, 'admins');
      return {
        doc: (uid: string) => {
          assert.equal(uid, 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43');
          return {
            get: async () => ({
              exists: false,
              data: () => ({}),
            }),
          };
        },
      };
    },
  };

  const result = await verifyFirebaseAdminToken('verified-owner-token', {
    authClient: mockAuthClient as any,
    dbClient: mockDbClient as any,
    credentialStatus: { valid: true, mode: 'service_account_json' },
    env: { NODE_ENV: 'production', STRICT_ADMIN_SDK: 'true' },
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.actor.email, 'shahtohid722@gmail.com');
    assert.equal(result.actor.role, 'super_admin');
    assert.equal(result.actor.uid, 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43');
  }
});

test('Regression: Non-owner user with missing admins doc or unverified email is strictly rejected', async () => {
  const mockAuthClient = {
    verifyIdToken: async (token: string) => {
      if (token === 'unverified-token') {
        return {
          uid: 'some-uid-5678',
          email: 'manager@chenabmedia.in',
          email_verified: false,
          name: 'Unverified Manager',
        };
      }
      throw new Error('Invalid token');
    },
  };

  const mockDbClient = {
    collection: (name: string) => {
      assert.equal(name, 'admins');
      return {
        doc: () => ({
          get: async () => ({
            exists: false,
            data: () => ({}),
          }),
        }),
      };
    },
  };

  const result = await verifyFirebaseAdminToken('unverified-token', {
    authClient: mockAuthClient as any,
    dbClient: mockDbClient as any,
    credentialStatus: { valid: true, mode: 'service_account_json' },
    env: { NODE_ENV: 'production', STRICT_ADMIN_SDK: 'true' },
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 403);
  }
});

test('Regression: Super Admin Bootstrap validation, idempotency, conflict protection, and (default) DB target', async () => {
  const {
    adminDb,
    bootstrapSuperAdminAdminSdk,
    SERVER_FIRESTORE_DATABASE_ID,
  } = await import('../src/server/firebaseAdmin');

  assert.equal(SERVER_FIRESTORE_DATABASE_ID, '(default)');
  assert.equal(adminDb.databaseId, '(default)');

  // 1. Wrong UID with owner email -> rejected with 403
  const wrongUidActor = {
    uid: 'wrong-uid-12345',
    email: 'shahtohid722@gmail.com',
    displayName: 'Wrong UID Owner',
    role: 'super_admin' as const,
    isBootstrapped: true,
  };
  await assert.rejects(
    bootstrapSuperAdminAdminSdk(wrongUidActor),
    (err: any) => err.status === 403 && err.code === 'SUPER_ADMIN_OWNERSHIP_REQUIRED'
  );

  // 2. Unverified email -> rejected with 403
  const unverifiedActor = {
    uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
    email: 'shahtohid722@gmail.com',
    displayName: 'Unverified Owner',
    role: 'super_admin' as const,
    isBootstrapped: false,
  };
  await assert.rejects(
    bootstrapSuperAdminAdminSdk(unverifiedActor),
    (err: any) => err.status === 403
  );

  // In-memory mock Firestore client verifying exact doc writes & transactions without live network calls
  const createMockDb = (initialAdmins: Record<string, Record<string, unknown>> = {}) => {
    const store: Record<string, Record<string, Record<string, unknown>>> = {
      admins: { ...initialAdmins },
      auditLogs: {},
    };

    const makeRef = (col: string, id: string) => ({ col, id });

    const dbClient = {
      collection: (col: string) => ({
        doc: (id: string) => makeRef(col, id),
        limit: () => ({ col }),
      }),
      runTransaction: async <T>(
        fn: (tx: {
          get: (target: any) => Promise<any>;
          create: (ref: any, data: Record<string, unknown>) => void;
        }) => Promise<T>
      ) => {
        const tx = {
          get: async (target: any) => {
            if ('id' in target) {
              const docData = store[target.col]?.[target.id];
              return {
                exists: Boolean(docData),
                id: target.id,
                data: () => docData,
              };
            }
            const entries = Object.entries(store[target.col] ?? {});
            return {
              docs: entries.map(([id, data]) => ({
                id,
                data: () => data,
              })),
            };
          },
          create: (ref: any, data: Record<string, unknown>) => {
            store[ref.col] ??= {};
            store[ref.col][ref.id] = data;
          },
        };
        return fn(tx);
      },
    };

    return { dbClient, store };
  };

  const validOwnerActor = {
    uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
    email: 'shahtohid722@gmail.com',
    displayName: 'Tohid Shah',
    role: 'super_admin' as const,
    isBootstrapped: true,
  };

  // 3. Valid first-time bootstrap creates admins/fiXJZKa3MoZ4hnB6dEXTUWcOyM43 and audit log
  const { dbClient, store } = createMockDb();
  const firstRun = await bootstrapSuperAdminAdminSdk(validOwnerActor, {
    dbClient: dbClient as any,
  });
  assert.deepEqual(firstRun, {
    status: 'created',
    uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
    email: 'shahtohid722@gmail.com',
  });
  assert.equal(store.admins['fiXJZKa3MoZ4hnB6dEXTUWcOyM43']?.role, 'super_admin');
  assert.equal(store.admins['fiXJZKa3MoZ4hnB6dEXTUWcOyM43']?.active, true);
  assert.equal(store.admins['fiXJZKa3MoZ4hnB6dEXTUWcOyM43']?.email, 'shahtohid722@gmail.com');
  assert.equal(Object.keys(store.auditLogs).length, 1);

  // 4. Repeated bootstrap is idempotent and non-destructive (does not overwrite or duplicate audit logs)
  const repeatRun = await bootstrapSuperAdminAdminSdk(validOwnerActor, {
    dbClient: dbClient as any,
  });
  assert.deepEqual(repeatRun, {
    status: 'already_exists',
    uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
    email: 'shahtohid722@gmail.com',
  });
  assert.equal(Object.keys(store.auditLogs).length, 1);

  // 5. Existing non-standard admin document for owner UID rejects with 409 ADMIN_CONFLICT without overwriting
  const { dbClient: conflictDb, store: conflictStore } = createMockDb({
    fiXJZKa3MoZ4hnB6dEXTUWcOyM43: {
      uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
      email: 'shahtohid722@gmail.com',
      role: 'editor',
      active: true,
    },
  });
  await assert.rejects(
    bootstrapSuperAdminAdminSdk(validOwnerActor, { dbClient: conflictDb as any }),
    (err: any) => err.status === 409 && err.code === 'ADMIN_CONFLICT'
  );
  assert.equal(conflictStore.admins['fiXJZKa3MoZ4hnB6dEXTUWcOyM43']?.role, 'editor');

  // 6. Conflicting email under another UID rejects with 409 ADMIN_CONFLICT without overwriting
  const { dbClient: emailConflictDb, store: emailConflictStore } = createMockDb({
    'other-uid-999': {
      uid: 'other-uid-999',
      email: 'shahtohid722@gmail.com',
      role: 'super_admin',
      active: true,
    },
  });
  await assert.rejects(
    bootstrapSuperAdminAdminSdk(validOwnerActor, { dbClient: emailConflictDb as any }),
    (err: any) => err.status === 409 && err.code === 'ADMIN_CONFLICT'
  );
  assert.equal(emailConflictStore.admins['fiXJZKa3MoZ4hnB6dEXTUWcOyM43'], undefined);
});

test('Regression: saveCmsViaAdminSdk writes sitePages/draft, sitePages/published, catalog collections, and auditLogs cleanly on (default) client', async () => {
  const { saveCmsViaAdminSdk } = await import('../src/server/firebaseAdmin');
  const { buildBaselineCmsState } = await import('../src/server/store');

  const store: Record<string, Record<string, Record<string, unknown>>> = {
    sitePages: {},
    releases: {},
    artists: {},
    events: {},
    auditLogs: {},
  };

  const dbClient = {
    collection: (col: string) => ({
      doc: (id: string) => ({ col, id }),
      get: async () => ({
        docs: Object.entries(store[col] ?? {}).map(([id, data]) => ({
          id,
          data: () => data,
        })),
      }),
    }),
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          ops.push(() => {
            store[ref.col] ??= {};
            store[ref.col][ref.id] = opts?.merge
              ? { ...(store[ref.col][ref.id] ?? {}), ...data }
              : { ...data };
          });
        },
        commit: async () => {
          for (const op of ops) op();
        },
      };
    },
  };

  const actor = {
    uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
    email: 'shahtohid722@gmail.com',
    displayName: 'Tohid Shah',
    role: 'super_admin' as const,
    isBootstrapped: true,
  };

  const baseline = buildBaselineCmsState();
  const sampleCms = {
    ...baseline,
    homepageHero: { mediaId: 'm1', imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg', alt: 'Hero' },
    aboutVisual: { mediaId: 'm2', imageUrl: 'https://ik.imagekit.io/chenab/about.jpg', alt: 'About', caption: 'Chenab' },
    promotionalGraphics: [],
    releases: [
      {
        id: 'rel-1',
        catalogNumber: 'CHN-001',
        title: 'First Echo',
        artistName: 'Zaid',
        artistSlug: 'zaid',
        releaseType: 'Single' as const,
        releaseDate: '2026-12-18',
        streamingUrl: 'https://open.spotify.com/track/1',
        streamingLabel: 'Spotify',
        notes: 'Note',
        tracks: [{ number: '01', title: 'First Echo', duration: '03:12' }],
        publishStatus: 'published' as const,
      },
    ],
    artists: [
      {
        id: 'art-1',
        slug: 'zaid',
        name: 'Zaid',
        discipline: 'Producer',
        origin: 'Chenab',
        bio: 'Independent artist.',
        socialLinks: {},
        publishStatus: 'published' as const,
      },
    ],
    events: [
      {
        id: 'ev-1',
        slug: 'live-01',
        title: 'Live Session',
        date: '2027-01-20',
        time: '19:00',
        venue: 'Studio',
        city: 'Jammu',
        status: 'Announced' as const,
        description: 'Live recording.',
        ticketPath: '/ticket',
        lineupNote: 'Doors 18:30',
        publishStatus: 'draft' as const,
      },
    ],
    publishStatus: 'published' as const,
    updatedAt: '2026-12-18T00:00:00.000Z',
  };

  await saveCmsViaAdminSdk({
    cms: sampleCms,
    mode: 'publish',
    actor,
    dbClient: dbClient as any,
  });

  assert.equal(store.sitePages.draft?.publishStatus, 'draft');
  assert.equal(store.sitePages.published?.publishStatus, 'published');
  assert.equal(store.releases['rel-1']?.publishStatus, 'published');
  assert.equal(store.artists['art-1']?.publishStatus, 'published');
  assert.equal(store.events['ev-1']?.publishStatus, 'draft');
  assert.equal(Object.keys(store.auditLogs).length, 1);
});

test('Regression: readPublishedCmsFromAdminSdk returns null safely when Admin SDK credentials are invalid or Firestore fails', async () => {
  const { readPublishedCmsFromAdminSdk } = await import('../src/server/firebaseAdmin');

  let firestoreCalled = false;
  const trackingDb = {
    collection: () => {
      firestoreCalled = true;
      throw new Error('Should not query Firestore when credentials are invalid');
    },
  };

  // 1. Invalid credentials short-circuit before touching Firestore
  const invalidResult = await readPublishedCmsFromAdminSdk({
    credentialStatus: { mode: 'invalid', valid: false, reason: 'Invalid JSON' },
    dbClient: trackingDb as any,
  });
  assert.equal(invalidResult, null);
  assert.equal(firestoreCalled, false);

  // 2. Infra / ADC / permission failure during Firestore read resolves to null cleanly
  const failingDb = {
    collection: () => ({
      doc: () => ({
        get: async () => {
          throw new Error('Could not load the default credentials.');
        },
      }),
      where: () => ({
        limit: () => ({
          get: async () => ({ docs: [] }),
        }),
      }),
    }),
  };
  const infraFailResult = await readPublishedCmsFromAdminSdk({
    credentialStatus: { mode: 'adc', valid: true },
    dbClient: failingDb as any,
  });
  assert.equal(infraFailResult, null);

  // 3. Valid credentials & published snapshot return published CMS data
  const validDb = {
    collection: (col: string) => {
      if (col === 'sitePages') {
        return {
          doc: () => ({
            get: async () => ({
              exists: true,
              data: () => ({
                publishStatus: 'published',
                homepageHero: { mediaId: 'm1', imageUrl: 'https://ik.imagekit.io/chenab/h.jpg', alt: 'H' },
                aboutVisual: { mediaId: 'm2', imageUrl: 'https://ik.imagekit.io/chenab/a.jpg', alt: 'A', caption: 'C' },
                promotionalGraphics: [],
                ticketedEvent: { id: 'ev-1', title: 'Live' },
              }),
            }),
          }),
        };
      }
      return {
        where: () => ({
          limit: () => ({
            get: async () => ({ docs: [] }),
          }),
        }),
      };
    },
  };
  const published = await readPublishedCmsFromAdminSdk({
    credentialStatus: { mode: 'service_account_json', valid: true },
    dbClient: validDb as any,
  });
  assert.ok(published);
  assert.equal(published.publishStatus, 'published');
  assert.equal(published.homepageHero.imageUrl, 'https://ik.imagekit.io/chenab/h.jpg');
});
