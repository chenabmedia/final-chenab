import http from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.SKIP_SERVER_AUTO_START = 'true';
process.env.DISABLE_VITE_MIDDLEWARE = 'true';
process.env.NODE_ENV = 'production';
process.env.STRICT_ADMIN_SDK = 'true';
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

const PROJECT_ID = 'chenab-media-in';
const DATABASE_ID = '(default)';
const AUTH_EMULATOR_URL = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const FIRESTORE_EMULATOR_URL = `http://${process.env.FIRESTORE_EMULATOR_HOST}`;

const OWNER_UID = 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43';
const OWNER_EMAIL = 'shahtohid722@gmail.com';
const CO_SUPER_UID = 'cosuper-uid-02';
const CO_SUPER_EMAIL = 'cosuper@chenabmedia.in';
const ADMIN_UID = 'admin-uid-03';
const ADMIN_EMAIL = 'admin@chenabmedia.in';
const EDITOR_UID = 'editor-uid-04';
const EDITOR_EMAIL = 'editor@chenabmedia.in';
const INACTIVE_UID = 'inactive-uid-05';
const INACTIVE_EMAIL = 'inactive@chenabmedia.in';
const UNVERIFIED_UID = 'unverified-uid-06';
const UNVERIFIED_EMAIL = 'unverified@chenabmedia.in';
const OUTSIDER_UID = 'outsider-uid-07';
const OUTSIDER_EMAIL = 'outsider@gmail.com';
const MISMATCH_UID = 'mismatch-uid-08';
const MISMATCH_EMAIL = 'mismatch@chenabmedia.in';

let server: http.Server;
let baseUrl: string;
let adminAuth: Awaited<typeof import('../src/server/firebaseAdmin')>['adminAuth'];
let adminDb: Awaited<typeof import('../src/server/firebaseAdmin')>['adminDb'];
let FieldValue: typeof import('firebase-admin/firestore').FieldValue;

const tokens: Record<string, string> = {};

async function clearNamedFirestoreEmulator() {
  const res = await fetch(
    `${FIRESTORE_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(DATABASE_ID)}/documents`,
    { method: 'DELETE' }
  );
  assert.equal(res.ok, true, `Failed clearing emulator DB: ${res.status}`);
}

async function clearAuthEmulator() {
  const res = await fetch(`${AUTH_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
    method: 'DELETE',
  });
  assert.equal(res.ok, true, `Failed clearing Auth emulator: ${res.status}`);
}

async function createUserAndGetIdToken(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
}): Promise<string> {
  const password = 'TestPassword123!';
  await adminAuth.createUser({
    uid: params.uid,
    email: params.email,
    emailVerified: params.emailVerified,
    displayName: params.displayName,
    password,
  });

  const signInRes = await fetch(
    `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        password,
        returnSecureToken: true,
      }),
    }
  );
  assert.equal(signInRes.ok, true, `Emulator sign-in failed for ${params.email}`);
  const payload = (await signInRes.json()) as { idToken: string };
  assert.ok(payload.idToken);
  return payload.idToken;
}

async function apiFetch(
  route: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

before(async () => {
  const fbAdmin = await import('../src/server/firebaseAdmin');
  adminAuth = fbAdmin.adminAuth;
  adminDb = fbAdmin.adminDb;
  ({ FieldValue } = await import('firebase-admin/firestore'));
  const { createAppServer } = await import('../server');
  const app = await createAppServer();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  await clearAuthEmulator();
  tokens.owner = await createUserAndGetIdToken({
    uid: OWNER_UID,
    email: OWNER_EMAIL,
    emailVerified: true,
    displayName: 'CHENAB Owner',
  });
  tokens.coSuper = await createUserAndGetIdToken({
    uid: CO_SUPER_UID,
    email: CO_SUPER_EMAIL,
    emailVerified: true,
    displayName: 'Co Super Admin',
  });
  tokens.admin = await createUserAndGetIdToken({
    uid: ADMIN_UID,
    email: ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Label Admin',
  });
  tokens.editor = await createUserAndGetIdToken({
    uid: EDITOR_UID,
    email: EDITOR_EMAIL,
    emailVerified: true,
    displayName: 'Editor',
  });
  tokens.inactive = await createUserAndGetIdToken({
    uid: INACTIVE_UID,
    email: INACTIVE_EMAIL,
    emailVerified: true,
    displayName: 'Inactive Admin',
  });
  tokens.unverified = await createUserAndGetIdToken({
    uid: UNVERIFIED_UID,
    email: UNVERIFIED_EMAIL,
    emailVerified: false,
    displayName: 'Unverified User',
  });
  tokens.outsider = await createUserAndGetIdToken({
    uid: OUTSIDER_UID,
    email: OUTSIDER_EMAIL,
    emailVerified: true,
    displayName: 'Public User',
  });
  tokens.mismatch = await createUserAndGetIdToken({
    uid: MISMATCH_UID,
    email: MISMATCH_EMAIL,
    emailVerified: true,
    displayName: 'Mismatched Account',
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

beforeEach(async () => {
  await clearNamedFirestoreEmulator();
  const ts = FieldValue.serverTimestamp();
  await Promise.all([
    adminDb.collection('admins').doc(OWNER_UID).set({
      uid: OWNER_UID,
      email: OWNER_EMAIL,
      displayName: 'CHENAB Owner',
      role: 'super_admin',
      active: true,
      addedBy: 'system-bootstrap',
      createdAt: ts,
      updatedAt: ts,
    }),
    adminDb.collection('admins').doc(CO_SUPER_UID).set({
      uid: CO_SUPER_UID,
      email: CO_SUPER_EMAIL,
      displayName: 'Co Super Admin',
      role: 'super_admin',
      active: true,
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    }),
    adminDb.collection('admins').doc(ADMIN_UID).set({
      uid: ADMIN_UID,
      email: ADMIN_EMAIL,
      displayName: 'Label Admin',
      role: 'admin',
      active: true,
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    }),
    adminDb.collection('admins').doc(EDITOR_UID).set({
      uid: EDITOR_UID,
      email: EDITOR_EMAIL,
      displayName: 'Editor',
      role: 'editor',
      active: true,
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    }),
    adminDb.collection('admins').doc(INACTIVE_UID).set({
      uid: INACTIVE_UID,
      email: INACTIVE_EMAIL,
      displayName: 'Inactive Admin',
      role: 'super_admin',
      active: false,
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    }),
    // Stored email deliberately differs from token email to verify backend token/doc email matching
    adminDb.collection('admins').doc(MISMATCH_UID).set({
      uid: MISMATCH_UID,
      email: 'someone-else@chenabmedia.in',
      displayName: 'Mismatched Admin',
      role: 'super_admin',
      active: true,
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    }),
  ]);
});

test('Rejects unauthenticated, forged, unverified, inactive, outsider, and email-mismatched callers across admin routes', async () => {
  const routes: Array<{ method: string; path: string; body?: unknown }> = [
    { method: 'GET', path: '/api/admin/workspace' },
    { method: 'GET', path: '/api/admin/migration/snapshot' },
    { method: 'GET', path: '/api/admin/migrate/dry-run' },
    { method: 'POST', path: '/api/admin/migrate', body: { confirmed: true } },
    { method: 'POST', path: '/api/admin/bootstrap-super-admin' },
    {
      method: 'POST',
      path: '/api/admin/admins',
      body: { uid: 'uid-x123', email: 'x@chenabmedia.in', displayName: 'X', role: 'editor', active: true },
    },
    { method: 'DELETE', path: `/api/admin/admins/${EDITOR_UID}` },
    { method: 'POST', path: '/api/admin/cms/publish', body: { cms: {} } },
    { method: 'PUT', path: '/api/admin/cms/draft', body: { cms: {} } },
    { method: 'DELETE', path: '/api/admin/media/media-01' },
    { method: 'PATCH', path: '/api/admin/demos/demo-01', body: { reviewStatus: 'reviewing' } },
  ];

  for (const r of routes) {
    const unauth = await apiFetch(r.path, { method: r.method, body: r.body });
    assert.equal(unauth.status, 401, `Expected 401 unauthenticated for ${r.method} ${r.path}`);

    const forged = await apiFetch(r.path, {
      method: r.method,
      token: 'forged.invalid.jwt',
      body: r.body,
    });
    assert.equal(forged.status, 401, `Expected 401 forged token for ${r.method} ${r.path}`);

    for (const key of ['unverified', 'outsider', 'inactive', 'mismatch'] as const) {
      const blocked = await apiFetch(r.path, {
        method: r.method,
        token: tokens[key],
        body: r.body,
      });
      assert.equal(
        blocked.status,
        403,
        `Expected 403 for ${key} on ${r.method} ${r.path}, got ${blocked.status}`
      );
    }
  }

  // auth/status reports authorized=false for unauthenticated, unverified, inactive, mismatch
  const statusUnauth = await apiFetch('/api/admin/auth/status');
  assert.equal(statusUnauth.status, 200);
  assert.equal(statusUnauth.data.authenticated, false);
  assert.equal(statusUnauth.data.authorized, false);
  assert.equal(statusUnauth.data.clientFallbackAllowed, false);

  const statusMismatch = await apiFetch('/api/admin/auth/status', { token: tokens.mismatch });
  assert.equal(statusMismatch.data.authorized, false);
});

test('Enforces least-privilege role boundaries for editor, admin, and super_admin', async () => {
  // Editor cannot publish, delete media, inspect/run migration, bootstrap, or manage admins
  assert.equal(
    (
      await apiFetch('/api/admin/admins', {
        method: 'POST',
        token: tokens.editor,
        body: { uid: 'new-1234', email: 'n@chenabmedia.in', displayName: 'N', role: 'admin', active: true },
      })
    ).status,
    403
  );
  assert.equal(
    (await apiFetch(`/api/admin/admins/${ADMIN_UID}`, { method: 'DELETE', token: tokens.editor }))
      .status,
    403
  );
  assert.equal(
    (await apiFetch('/api/admin/bootstrap-super-admin', { method: 'POST', token: tokens.editor }))
      .status,
    403
  );
  assert.equal(
    (await apiFetch('/api/admin/migration/snapshot', { token: tokens.editor })).status,
    403
  );
  assert.equal(
    (await apiFetch('/api/admin/migrate/dry-run', { token: tokens.editor })).status,
    403
  );
  assert.equal(
    (
      await apiFetch('/api/admin/migrate', {
        method: 'POST',
        token: tokens.editor,
        body: { confirmed: true },
      })
    ).status,
    403
  );
  assert.equal(
    (await apiFetch('/api/admin/cms/publish', { method: 'POST', token: tokens.editor, body: {} }))
      .status,
    403
  );
  assert.equal(
    (await apiFetch('/api/admin/media/media-01', { method: 'DELETE', token: tokens.editor })).status,
    403
  );

  // Admin cannot manage admins or bootstrap super_admin
  assert.equal(
    (
      await apiFetch('/api/admin/admins', {
        method: 'POST',
        token: tokens.admin,
        body: { uid: 'new-1234', email: 'n@chenabmedia.in', displayName: 'N', role: 'editor', active: true },
      })
    ).status,
    403
  );
  assert.equal(
    (await apiFetch(`/api/admin/admins/${EDITOR_UID}`, { method: 'DELETE', token: tokens.admin }))
      .status,
    403
  );
  assert.equal(
    (await apiFetch('/api/admin/bootstrap-super-admin', { method: 'POST', token: tokens.admin }))
      .status,
    403
  );

  // Co-super_admin cannot invoke owner-only bootstrap
  assert.equal(
    (await apiFetch('/api/admin/bootstrap-super-admin', { method: 'POST', token: tokens.coSuper }))
      .status,
    403
  );
});

test('Protects primary owner identity, self-demotion/suspension, and rejects XSS/invalid admin payloads', async () => {
  // Co-super_admin cannot demote, suspend, alter email, duplicate-UID-bind, or delete primary owner
  const demoteOwner = await apiFetch('/api/admin/admins', {
    method: 'POST',
    token: tokens.coSuper,
    body: {
      uid: OWNER_UID,
      email: OWNER_EMAIL,
      displayName: 'CHENAB Owner',
      role: 'editor',
      active: true,
    },
  });
  assert.equal(demoteOwner.status, 400);

  const suspendOwner = await apiFetch('/api/admin/admins', {
    method: 'POST',
    token: tokens.coSuper,
    body: {
      uid: OWNER_UID,
      email: OWNER_EMAIL,
      displayName: 'CHENAB Owner',
      role: 'super_admin',
      active: false,
    },
  });
  assert.equal(suspendOwner.status, 400);

  const changeOwnerEmail = await apiFetch('/api/admin/admins', {
    method: 'POST',
    token: tokens.owner,
    body: {
      uid: OWNER_UID,
      email: 'hijack@evil.com',
      displayName: 'CHENAB Owner',
      role: 'super_admin',
      active: true,
    },
  });
  assert.equal(changeOwnerEmail.status, 400);

  const duplicateOwnerUid = await apiFetch('/api/admin/admins', {
    method: 'POST',
    token: tokens.coSuper,
    body: {
      uid: 'fake-owner-uid-999',
      email: OWNER_EMAIL,
      displayName: 'Spoof Owner',
      role: 'super_admin',
      active: true,
    },
  });
  assert.equal(duplicateOwnerUid.status, 400);

  const deleteOwner = await apiFetch(`/api/admin/admins/${OWNER_UID}`, {
    method: 'DELETE',
    token: tokens.coSuper,
  });
  assert.equal(deleteOwner.status, 400);

  // Self-demotion, self-suspension, and self-deletion blocked
  const selfDemote = await apiFetch('/api/admin/admins', {
    method: 'POST',
    token: tokens.coSuper,
    body: {
      uid: CO_SUPER_UID,
      email: CO_SUPER_EMAIL,
      displayName: 'Co Super Admin',
      role: 'admin',
      active: true,
    },
  });
  assert.equal(selfDemote.status, 400);

  const selfSuspend = await apiFetch('/api/admin/admins', {
    method: 'POST',
    token: tokens.coSuper,
    body: {
      uid: CO_SUPER_UID,
      email: CO_SUPER_EMAIL,
      displayName: 'Co Super Admin',
      role: 'super_admin',
      active: false,
    },
  });
  assert.equal(selfSuspend.status, 400);

  const selfDelete = await apiFetch(`/api/admin/admins/${CO_SUPER_UID}`, {
    method: 'DELETE',
    token: tokens.coSuper,
  });
  assert.equal(selfDelete.status, 400);

  // Owner record remains untouched in Firestore
  const ownerDoc = await adminDb.collection('admins').doc(OWNER_UID).get();
  assert.equal(ownerDoc.data()?.email, OWNER_EMAIL);
  assert.equal(ownerDoc.data()?.role, 'super_admin');
  assert.equal(ownerDoc.data()?.active, true);

  // Rejects XSS URL on media PATCH
  const xssPatch = await apiFetch('/api/admin/media/media-01', {
    method: 'PATCH',
    token: tokens.owner,
    body: {
      item: {
        id: 'media-01',
        imagekitFileId: 'ik_1',
        originalFilename: 'a.jpg',
        displayName: 'A',
        url: 'javascript:alert(1)',
        thumbnailUrl: 'https://ik.imagekit.io/chenab/t.jpg',
        fileType: 'image/jpeg',
        fileSize: 100,
        width: 100,
        height: 100,
        category: 'Release artwork',
        folder: '/chenab/release-artwork',
        associatedEntityType: 'none',
        associatedEntityId: '',
        storageProvider: 'imagekit',
        uploadedAt: '2026-12-15T00:00:00.000Z',
        uploadedBy: OWNER_EMAIL,
      },
    },
  });
  assert.equal(xssPatch.status, 400);
});

test('Prevents removing the last active super_admin even under concurrent transactions', async () => {
  // Set up an isolated state with two non-owner super_admins: CO_SUPER_UID and RACE_SUPER_UID
  // plus a third actor deleted/tested, or use OWNER removed only in this isolated test scenario?
  // Note: We test last-active guard directly via deleteAdminAccountAdminSdk & upsertAdminAccountAdminSdk
  // with two active super_admins where actor=coSuper tries to delete/demote the last OTHER active super_admin,
  // and concurrent actors race to delete the remaining two active super_admins!
  const { deleteAdminAccountAdminSdk, upsertAdminAccountAdminSdk } = await import(
    '../src/server/firebaseAdmin'
  );

  await clearNamedFirestoreEmulator();
  const ts = FieldValue.serverTimestamp();
  await adminDb.collection('admins').doc('super-1').set({
    uid: 'super-1',
    email: 'super1@chenabmedia.in',
    displayName: 'Super 1',
    role: 'super_admin',
    active: true,
    addedBy: 'test',
    createdAt: ts,
    updatedAt: ts,
  });
  await adminDb.collection('admins').doc('super-2').set({
    uid: 'super-2',
    email: 'super2@chenabmedia.in',
    displayName: 'Super 2',
    role: 'super_admin',
    active: true,
    addedBy: 'test',
    createdAt: ts,
    updatedAt: ts,
  });

  // Two super_admins simultaneously attempt to remove/demote the other!
  // Only ONE can succeed; the concurrent second transaction MUST abort/fail so at least 1 active super_admin remains.
  const actor1 = {
    uid: 'super-1',
    email: 'super1@chenabmedia.in',
    displayName: 'Super 1',
    role: 'super_admin' as const,
    isBootstrapped: false,
  };
  const actor2 = {
    uid: 'super-2',
    email: 'super2@chenabmedia.in',
    displayName: 'Super 2',
    role: 'super_admin' as const,
    isBootstrapped: false,
  };

  const results = await Promise.allSettled([
    deleteAdminAccountAdminSdk('super-2', actor1),
    upsertAdminAccountAdminSdk({
      uid: 'super-1',
      email: 'super1@chenabmedia.in',
      displayName: 'Super 1',
      role: 'editor',
      active: true,
      actor: actor2,
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'Exactly one concurrent mutation may proceed');
  assert.equal(rejected.length, 1, 'Second concurrent mutation must be rejected');

  const remainingSnap = await adminDb.collection('admins').get();
  const activeSuperAdmins = remainingSnap.docs.filter(
    (d) => d.data().role === 'super_admin' && d.data().active === true
  );
  assert.equal(activeSuperAdmins.length, 1, 'System must retain at least 1 active super_admin');

  // Direct attempt to remove the sole remaining active super_admin from a separate actor must fail
  await assert.rejects(
    deleteAdminAccountAdminSdk(activeSuperAdmins[0].id, {
      uid: 'external-audit-actor',
      email: 'audit@chenabmedia.in',
      displayName: 'Audit Actor',
      role: 'super_admin',
      isBootstrapped: false,
    }),
    /last active super_admin/i
  );
});

test('Idempotent primary super_admin bootstrap works exclusively for verified owner via backend', async () => {
  await adminDb.collection('admins').doc(OWNER_UID).delete();

  const first = await apiFetch('/api/admin/bootstrap-super-admin', {
    method: 'POST',
    token: tokens.owner,
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.status, 'created');
  assert.equal(first.data.firestoreSynced, true);

  const second = await apiFetch('/api/admin/bootstrap-super-admin', {
    method: 'POST',
    token: tokens.owner,
  });
  assert.equal(second.status, 200);
  assert.equal(second.data.status, 'already_exists');

  const docSnap = await adminDb.collection('admins').doc(OWNER_UID).get();
  assert.equal(docSnap.exists, true);
  assert.equal(docSnap.data()?.email, OWNER_EMAIL);
  assert.equal(docSnap.data()?.role, 'super_admin');
  assert.equal(docSnap.data()?.active, true);
});

test('Enforces workspace roster restriction, media replace RBAC, deletion verification, draft publish isolation, payload whitelisting, email validation, error redaction, and token revocation', async () => {
  // 1. Auth status omits adminSdkFirestoreError for unauthenticated callers
  const unauthStatus = await apiFetch('/api/admin/auth/status');
  assert.equal(unauthStatus.status, 200);
  assert.equal(unauthStatus.data.adminSdkFirestoreError, undefined);

  // 2. Editor cannot replace media (403), whereas admin passes RBAC check (503 when ImageKit env absent in test)
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'a.jpg');
  const editorReplaceRes = await fetch(`${baseUrl}/api/admin/media/media-01/replace`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.editor}` },
    body: form,
  });
  assert.equal(editorReplaceRes.status, 403);

  const adminReplaceRes = await fetch(`${baseUrl}/api/admin/media/media-01/replace`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.admin}` },
    body: form,
  });
  assert.notEqual(adminReplaceRes.status, 403);

  // 3. GET /api/admin/workspace returns admins: [] for editor, full roster for admin/owner
  const editorWs = await apiFetch('/api/admin/workspace', { token: tokens.editor });
  assert.equal(editorWs.status, 200);
  assert.deepEqual(editorWs.data.admins, []);

  const adminWs = await apiFetch('/api/admin/workspace', { token: tokens.admin });
  assert.equal(adminWs.status, 200);
  assert.ok(Array.isArray(adminWs.data.admins) && adminWs.data.admins.length >= 4);

  // 4. Draft CMS saves never promote new releases, artists, or events to 'published'
  const draftPayload = {
    homepageHero: { mediaId: '', imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg', alt: 'Hero' },
    aboutVisual: { mediaId: '', imageUrl: 'https://ik.imagekit.io/chenab/about.jpg', alt: 'About', caption: 'Chenab' },
    promotionalGraphics: [],
    ticketedEvent: { id: 'live-01', title: 'Live' },
    releases: [
      {
        id: 'rel-escalation-01',
        catalogNumber: 'CHN-201',
        title: 'Draft Release',
        artistName: 'Zaid',
        artistSlug: 'zaid',
        releaseType: 'Single',
        releaseDate: '2026-12-20',
        streamingUrl: 'https://open.spotify.com/track/1',
        streamingLabel: 'Spotify',
        notes: 'Note',
        tracks: [{ title: 'T1', duration: '03:00' }],
        publishStatus: 'published',
      },
    ],
    artists: [
      {
        id: 'art-escalation-01',
        slug: 'zaid',
        name: 'Zaid',
        discipline: 'Rapper',
        origin: 'Chenab',
        bio: 'Independent artist.',
        socialLinks: {},
        publishStatus: 'published',
      },
    ],
    events: [
      {
        id: 'ev-escalation-01',
        slug: 'session-02',
        title: 'Session 02',
        date: '2026-12-28',
        time: '19:00',
        venue: 'Hall',
        city: 'Jammu',
        status: 'Announced',
        description: 'Live set.',
        ticketPath: '/ticket',
        lineupNote: 'Doors 18:30',
        publishStatus: 'published',
      },
    ],
    publishStatus: 'draft',
    updatedAt: '2026-12-16T00:00:00.000Z',
  };

  const draftRes = await apiFetch('/api/admin/cms/draft', {
    method: 'PUT',
    token: tokens.editor,
    body: { cms: draftPayload },
  });
  assert.equal(draftRes.status, 200);

  const [relDoc, artDoc, evDoc] = await Promise.all([
    adminDb.collection('releases').doc('rel-escalation-01').get(),
    adminDb.collection('artists').doc('art-escalation-01').get(),
    adminDb.collection('events').doc('ev-escalation-01').get(),
  ]);
  assert.equal(relDoc.data()?.publishStatus, 'draft');
  assert.equal(artDoc.data()?.publishStatus, 'draft');
  assert.equal(evDoc.data()?.publishStatus, 'draft');

  // 5. Rejects unexpected fields on PATCH /api/admin/media/:id & http:// on CMS draft
  const badMediaPatch = await apiFetch('/api/admin/media/media-01', {
    method: 'PATCH',
    token: tokens.owner,
    body: {
      item: {
        id: 'media-01',
        imagekitFileId: 'ik_1',
        originalFilename: 'a.jpg',
        displayName: 'A',
        url: 'https://ik.imagekit.io/chenab/a.jpg',
        thumbnailUrl: 'https://ik.imagekit.io/chenab/t.jpg',
        fileType: 'image/jpeg',
        fileSize: 100,
        width: 100,
        height: 100,
        category: 'Release artwork',
        folder: '/chenab/release-artwork',
        associatedEntityType: 'none',
        associatedEntityId: '',
        storageProvider: 'imagekit',
        uploadedAt: '2026-12-15T00:00:00.000Z',
        uploadedBy: OWNER_EMAIL,
        unexpectedField: 'bypass',
      },
    },
  });
  assert.equal(badMediaPatch.status, 400);

  const badHttpCms = await apiFetch('/api/admin/cms/draft', {
    method: 'PUT',
    token: tokens.owner,
    body: {
      cms: {
        ...draftPayload,
        homepageHero: { mediaId: '', imageUrl: 'http://insecure.example.com/hero.jpg', alt: 'Hero' },
      },
    },
  });
  assert.equal(badHttpCms.status, 400);

  // 6. DELETE /api/admin/media/:id requires existing doc and returns 404 even with forged query fileId
  const deleteMissing = await apiFetch(
    '/api/admin/media/nonexistent-id?deleteRemoteAsset=true&imagekitFileId=victim_file&storageProvider=imagekit',
    { method: 'DELETE', token: tokens.owner }
  );
  assert.equal(deleteMissing.status, 404);

  // 7. POST /api/admin/admins rejects invalid emails like 'a@b'
  const badEmailRes = await apiFetch('/api/admin/admins', {
    method: 'POST',
    token: tokens.owner,
    body: {
      uid: 'uid-valid-1234',
      email: 'a@b',
      displayName: 'Bad',
      role: 'editor',
      active: true,
    },
  });
  assert.equal(badEmailRes.status, 400);

  // 8. Revoked tokens are rejected with 401 when production revocation checking is active
  await adminAuth.revokeRefreshTokens(ADMIN_UID);
  const revokedRes = await apiFetch('/api/admin/workspace', { token: tokens.admin });
  assert.equal(revokedRes.status, 401);
});

