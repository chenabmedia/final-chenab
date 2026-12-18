import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import test, { after, before, beforeEach } from 'node:test';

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

// Valid minimal 1x1 PNG binary
const VALID_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

let prodServer: http.Server;
let prodBaseUrl: string;
let adminAuth: Awaited<typeof import('../src/server/firebaseAdmin')>['adminAuth'];
let adminDb: Awaited<typeof import('../src/server/firebaseAdmin')>['adminDb'];
let FieldValue: typeof import('firebase-admin/firestore').FieldValue;
let ownerToken: string;

const realFetch = globalThis.fetch;

async function clearNamedFirestoreEmulator() {
  const res = await realFetch(
    `${FIRESTORE_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(DATABASE_ID)}/documents`,
    { method: 'DELETE' }
  );
  assert.equal(res.ok, true);
}

async function clearAuthEmulator() {
  const res = await realFetch(`${AUTH_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
    method: 'DELETE',
  });
  assert.equal(res.ok, true);
}

async function createOwnerToken(): Promise<string> {
  const password = 'UploadTestPassword123!';
  await adminAuth.createUser({
    uid: OWNER_UID,
    email: OWNER_EMAIL,
    emailVerified: true,
    displayName: 'CHENAB Owner',
    password,
  });

  const signInRes = await realFetch(
    `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: OWNER_EMAIL,
        password,
        returnSecureToken: true,
      }),
    }
  );
  assert.equal(signInRes.ok, true);
  const payload = (await signInRes.json()) as { idToken: string };
  return payload.idToken;
}

function buildMultipartForm(
  files: Array<{ fieldName?: string; filename: string; contentType: string; data: Buffer }>
): FormData {
  const form = new FormData();
  form.append('category', 'Artist photographs');
  for (const f of files) {
    form.append(
      f.fieldName ?? 'files',
      new Blob([new Uint8Array(f.data)], { type: f.contentType }),
      f.filename
    );
  }
  return form;
}

function setImageKitEnv(config?: { publicKey?: string; privateKey?: string; endpoint?: string }) {
  if (!config?.publicKey) delete process.env.IMAGEKIT_PUBLIC_KEY;
  else process.env.IMAGEKIT_PUBLIC_KEY = config.publicKey;

  if (!config?.privateKey) delete process.env.IMAGEKIT_PRIVATE_KEY;
  else process.env.IMAGEKIT_PRIVATE_KEY = config.privateKey;

  if (!config?.endpoint) delete process.env.IMAGEKIT_URL_ENDPOINT;
  else process.env.IMAGEKIT_URL_ENDPOINT = config.endpoint;
}

before(async () => {
  const fbAdmin = await import('../src/server/firebaseAdmin');
  adminAuth = fbAdmin.adminAuth;
  adminDb = fbAdmin.adminDb;
  ({ FieldValue } = await import('firebase-admin/firestore'));

  const { createAppServer } = await import('../server');
  const app = await createAppServer();
  prodServer = http.createServer(app);
  await new Promise<void>((resolve) => prodServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = prodServer.address();
  assert.ok(addr && typeof addr === 'object');
  prodBaseUrl = `http://127.0.0.1:${addr.port}`;

  await clearAuthEmulator();
  ownerToken = await createOwnerToken();
});

after(async () => {
  globalThis.fetch = realFetch;
  setImageKitEnv(undefined);
  if (prodServer) {
    await new Promise<void>((resolve) => prodServer.close(() => resolve()));
  }
});

beforeEach(async () => {
  globalThis.fetch = realFetch;
  setImageKitEnv(undefined);
  await clearNamedFirestoreEmulator();
  const ts = FieldValue.serverTimestamp();
  await adminDb.collection('admins').doc(OWNER_UID).set({
    uid: OWNER_UID,
    email: OWNER_EMAIL,
    displayName: 'CHENAB Owner',
    role: 'super_admin',
    active: true,
    addedBy: 'system-bootstrap',
    createdAt: ts,
    updatedAt: ts,
  });
  await adminDb.collection('mediaLibrary').doc('media-existing-01').set({
    id: 'media-existing-01',
    imagekitFileId: 'ik_existing_01',
    originalFilename: 'existing.jpg',
    displayName: 'Existing Media Record',
    url: 'https://ik.imagekit.io/chenab/existing.jpg',
    thumbnailUrl: 'https://ik.imagekit.io/chenab/existing.jpg?tr=w-400',
    fileType: 'image/jpeg',
    fileSize: 2048,
    width: 1000,
    height: 1000,
    category: 'Artist photographs',
    folder: '/chenab/artist-photographs',
    associatedEntityType: 'none',
    associatedEntityId: '',
    uploadedAt: '2026-12-01T00:00:00.000Z',
    uploadedBy: OWNER_EMAIL,
    uploadedByUid: OWNER_UID,
    storageProvider: 'imagekit',
  });
});

test('Production upload and replace fail closed before accepting binaries when ImageKit credentials are missing or invalid', async () => {
  // Missing credentials + intentionally oversized declared Content-Length proves ImageKit check runs BEFORE Multer
  const uploadMissing = await new Promise<{ status: number; body: { code?: string } }>((resolve, reject) => {
    const req = http.request(
      `${prodBaseUrl}/api/admin/media/upload`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'multipart/form-data; boundary=----missingcheck',
          'Content-Length': String(40 * 1024 * 1024),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { code?: string };
            resolve({ status: res.statusCode ?? 0, body: parsed });
          } catch (err) {
            reject(err);
          } finally {
            req.destroy();
          }
        });
      }
    );
    req.on('error', (err) => {
      // Ignore EPIPE/ECONNRESET if server responds and closes before body finishes streaming
      if ((err as NodeJS.ErrnoException).code === 'EPIPE' || (err as NodeJS.ErrnoException).code === 'ECONNRESET') {
        return;
      }
      reject(err);
    });
    req.write('------missingcheck\r\n');
  });
  assert.equal(uploadMissing.status, 503);
  assert.equal(uploadMissing.body.code, 'IMAGEKIT_NOT_CONFIGURED');

  // Invalid ImageKit endpoint (non-HTTPS)
  setImageKitEnv({
    publicKey: 'public_test',
    privateKey: 'private_test',
    endpoint: 'http://ik.imagekit.io/chenab',
  });
  const replaceInvalid = await realFetch(`${prodBaseUrl}/api/admin/media/media-existing-01/replace`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { fieldName: 'file', filename: 'portrait.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
    ]),
  });
  assert.equal(replaceInvalid.status, 503);
  const invalidJson = (await replaceInvalid.json()) as { code?: string };
  assert.equal(invalidJson.code, 'IMAGEKIT_NOT_CONFIGURED');

  // Existing media untouched and no local-preview record created
  const snap = await adminDb.collection('mediaLibrary').get();
  assert.equal(snap.size, 1);
  assert.equal(snap.docs[0].id, 'media-existing-01');
  assert.equal(snap.docs[0].data().url, 'https://ik.imagekit.io/chenab/existing.jpg');
});

test('Production upload returns JSON 502 if ImageKit API rejects credentials and never falls back to local storage', async () => {
  setImageKitEnv({
    publicKey: 'public_bad',
    privateKey: 'private_bad',
    endpoint: 'https://ik.imagekit.io/chenab',
  });

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://upload.imagekit.io/')) {
      return new Response('Unauthorized', { status: 401 });
    }
    return realFetch(input, init);
  };

  const res = await realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'artist.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
    ]),
  });
  assert.equal(res.status, 502);
  const body = (await res.json()) as { code?: string; error?: string };
  assert.equal(body.code, 'IMAGEKIT_UPLOAD_FAILED');
  assert.match(body.error ?? '', /401/);

  const snap = await adminDb.collection('mediaLibrary').get();
  assert.equal(snap.size, 1);
  assert.equal(snap.docs[0].id, 'media-existing-01');
});

test('Production upload succeeds with valid ImageKit credentials and preserves existing media', async () => {
  setImageKitEnv({
    publicKey: 'public_ok',
    privateKey: 'private_ok',
    endpoint: 'https://ik.imagekit.io/chenab',
  });

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://upload.imagekit.io/')) {
      return new Response(
        JSON.stringify({
          fileId: 'ik_new_001',
          name: 'artist.png',
          url: 'https://ik.imagekit.io/chenab/artist-photographs/artist.png',
          thumbnailUrl: 'https://ik.imagekit.io/chenab/tr:n-ik_ml_thumbnail/artist.png',
          width: 1,
          height: 1,
          size: VALID_PNG_BUFFER.length,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return realFetch(input, init);
  };

  const res = await realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'artist.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
    ]),
  });
  assert.equal(res.status, 201);
  const json = (await res.json()) as {
    items: Array<{ storageProvider: string; url: string }>;
    firestoreSynced: boolean;
  };
  assert.equal(json.firestoreSynced, true);
  assert.equal(json.items[0].storageProvider, 'imagekit');

  const existing = await adminDb.collection('mediaLibrary').doc('media-existing-01').get();
  assert.equal(existing.exists, true);
  assert.equal(existing.data()?.imagekitFileId, 'ik_existing_01');
});

test('Enforces 10 MB per-file limit, 25 MB aggregate batch limit, and upload concurrency limit with clean JSON errors', async () => {
  setImageKitEnv({
    publicKey: 'public_ok',
    privateKey: 'private_ok',
    endpoint: 'https://ik.imagekit.io/chenab',
  });

  // 1. Single file > 10 MB rejected with 413 UPLOAD_FILE_TOO_LARGE
  const overFileLimit = Buffer.concat([VALID_PNG_BUFFER, Buffer.alloc(10 * 1024 * 1024 + 1024, 0)]);
  const singleRes = await realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'too-big.png', contentType: 'image/png', data: overFileLimit },
    ]),
  });
  assert.equal(singleRes.status, 413);
  assert.equal(((await singleRes.json()) as { code?: string }).code, 'UPLOAD_FILE_TOO_LARGE');

  // 2. Three 9 MB files (each < 10 MB, total 27 MB > 25 MB aggregate cap) rejected with 413 UPLOAD_PAYLOAD_TOO_LARGE
  const nineMbPng = Buffer.concat([VALID_PNG_BUFFER, Buffer.alloc(9 * 1024 * 1024, 0)]);
  const batchRes = await realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'one.png', contentType: 'image/png', data: nineMbPng },
      { filename: 'two.png', contentType: 'image/png', data: nineMbPng },
      { filename: 'three.png', contentType: 'image/png', data: nineMbPng },
    ]),
  });
  assert.equal(batchRes.status, 413);
  assert.equal(((await batchRes.json()) as { code?: string }).code, 'UPLOAD_PAYLOAD_TOO_LARGE');

  // 3. Concurrent upload limit (max 2 concurrent; 3rd returns 429 UPLOAD_CONCURRENCY_LIMIT; slot frees afterwards)
  let releasePending!: () => void;
  const gate = new Promise<void>((resolve) => {
    releasePending = resolve;
  });
  let inFlightCalls = 0;
  let twoEntered!: () => void;
  const waitForTwoEntered = new Promise<void>((resolve) => {
    twoEntered = resolve;
  });

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://upload.imagekit.io/')) {
      inFlightCalls += 1;
      if (inFlightCalls === 2) twoEntered();
      await gate;
      return new Response(
        JSON.stringify({
          fileId: `ik_conc_${inFlightCalls}`,
          name: 'c.png',
          url: `https://ik.imagekit.io/chenab/c-${inFlightCalls}.png`,
          thumbnailUrl: `https://ik.imagekit.io/chenab/c-${inFlightCalls}.png`,
          width: 1,
          height: 1,
          size: VALID_PNG_BUFFER.length,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return realFetch(input, init);
  };

  const p1 = realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'c1.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
    ]),
  });
  const p2 = realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'c2.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
    ]),
  });

  await waitForTwoEntered;

  const p3 = await realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'c3.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
    ]),
  });
  assert.equal(p3.status, 429);
  assert.equal(((await p3.json()) as { code?: string }).code, 'UPLOAD_CONCURRENCY_LIMIT');

  releasePending();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);

  // Subsequent upload succeeds after concurrency slots are released
  const p4 = await realFetch(`${prodBaseUrl}/api/admin/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: buildMultipartForm([
      { filename: 'c4.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
    ]),
  });
  assert.equal(p4.status, 201);
});

test('Development mode retains local-preview fallback when ImageKit credentials are omitted', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevStrict = process.env.STRICT_ADMIN_SDK;
  process.env.NODE_ENV = 'development';
  process.env.STRICT_ADMIN_SDK = 'false';

  const { createAppServer } = await import('../server');
  const { LOCAL_UPLOAD_DIR } = await import('../src/server/store');
  const devApp = await createAppServer();
  const devServer = http.createServer(devApp);
  await new Promise<void>((resolve) => devServer.listen(0, '127.0.0.1', () => resolve()));

  let createdUrl = '';
  try {
    const addr = devServer.address();
    assert.ok(addr && typeof addr === 'object');
    const devUrl = `http://127.0.0.1:${addr.port}`;

    const res = await realFetch(`${devUrl}/api/admin/media/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: buildMultipartForm([
        { filename: 'dev-preview.png', contentType: 'image/png', data: VALID_PNG_BUFFER },
      ]),
    });
    assert.equal(res.status, 201);
    const json = (await res.json()) as {
      items: Array<{ storageProvider: string; url: string }>;
    };
    assert.equal(json.items[0].storageProvider, 'local-preview');
    createdUrl = json.items[0].url;
    assert.ok(createdUrl.startsWith('/api/media/local/'));
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.STRICT_ADMIN_SDK = prevStrict;
    await new Promise<void>((resolve) => devServer.close(() => resolve()));
    if (createdUrl) {
      const fname = decodeURIComponent(createdUrl.replace('/api/media/local/', ''));
      const target = `${LOCAL_UPLOAD_DIR}/${fname}`;
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
  }
});
