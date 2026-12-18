import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

process.env.SKIP_SERVER_AUTO_START = 'true';
process.env.DISABLE_VITE_MIDDLEWARE = 'true';
process.env.NODE_ENV = 'production';
process.env.STRICT_ADMIN_SDK = 'true';
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

const appletConfig = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
) as { projectId: string; firestoreDatabaseId: string };

const PROJECT_ID = appletConfig.projectId;
const AUTH_EMULATOR_URL = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const FIRESTORE_EMULATOR_URL = `http://${process.env.FIRESTORE_EMULATOR_HOST}`;
const OWNER_UID = 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43';
const OWNER_EMAIL = 'shahtohid722@gmail.com';

let server: http.Server;
let baseUrl: string;
let ownerToken: string;
let adminDb: Awaited<typeof import('../src/server/firebaseAdmin')>['adminDb'];
let dryRunMigrationAdminSdk: Awaited<
  typeof import('../src/server/firebaseAdmin')
>['dryRunMigrationAdminSdk'];
let migrateRecordsNonDestructiveAdminSdk: Awaited<
  typeof import('../src/server/firebaseAdmin')
>['migrateRecordsNonDestructiveAdminSdk'];

async function clearNamedDb() {
  const res = await fetch(
    `${FIRESTORE_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(appletConfig.firestoreDatabaseId)}/documents`,
    { method: 'DELETE' }
  );
  assert.equal(res.ok, true);
}

async function clearDefaultDb() {
  const res = await fetch(
    `${FIRESTORE_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent('(default)')}/documents`,
    { method: 'DELETE' }
  );
  assert.equal(res.ok, true);
}

before(async () => {
  const fbAdmin = await import('../src/server/firebaseAdmin');
  adminDb = fbAdmin.adminDb;
  dryRunMigrationAdminSdk = fbAdmin.dryRunMigrationAdminSdk;
  migrateRecordsNonDestructiveAdminSdk = fbAdmin.migrateRecordsNonDestructiveAdminSdk;

  assert.equal(fbAdmin.SERVER_FIREBASE_PROJECT_ID, appletConfig.projectId);
  assert.equal(fbAdmin.SERVER_FIRESTORE_DATABASE_ID, appletConfig.firestoreDatabaseId);

  const { createAppServer } = await import('../server');
  const app = await createAppServer();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  await fetch(`${AUTH_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
    method: 'DELETE',
  });
  await fbAdmin.adminAuth.createUser({
    uid: OWNER_UID,
    email: OWNER_EMAIL,
    emailVerified: true,
    displayName: 'Owner',
    password: 'TestPassword123!',
  });
  const signInRes = await fetch(
    `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: OWNER_EMAIL,
        password: 'TestPassword123!',
        returnSecureToken: true,
      }),
    }
  );
  const payload = (await signInRes.json()) as { idToken: string };
  ownerToken = payload.idToken;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

beforeEach(async () => {
  await clearNamedDb();
  await clearDefaultDb();
});

test('Migration targets Standard (default) Firestore database from firebase-applet-config.json and leaves separate named DBs untouched', async () => {
  const { buildBaselineCmsState, buildBaselineMediaItems } = await import('../src/server/store');
  const { filterAuthenticMigrationRecords } = await import('../src/lib/migrationFilter');

  const mixedCms = buildBaselineCmsState();
  mixedCms.artists.push({
    id: 'real-artist-01',
    slug: 'real-artist-01',
    name: 'Real CHENAB Artist',
    discipline: 'Vocalist',
    origin: 'Chenab Valley',
    bio: 'Authentic signed CHENAB artist.',
    socialLinks: {},
    publishStatus: 'draft',
    sortOrder: 10,
  });
  mixedCms.releases.push({
    id: 'real-release-01',
    catalogNumber: 'CHN-010',
    title: 'Authentic Release',
    artistName: 'Real CHENAB Artist',
    artistSlug: 'real-artist-01',
    releaseType: 'Single',
    releaseDate: '2026-12-10',
    streamingUrl: 'https://open.spotify.com/track/real',
    streamingLabel: 'Spotify',
    notes: 'Authentic release notes.',
    tracks: [{ number: '01', title: 'Authentic Track', duration: '03:05' }],
    publishStatus: 'draft',
    sortOrder: 10,
  });
  mixedCms.events.push({
    id: 'real-event-01',
    slug: 'real-event-01',
    title: 'Authentic CHENAB Live',
    date: '2027-01-15',
    time: '19:00 IST',
    venue: 'Jammu Studio',
    city: 'Jammu',
    status: 'Announced',
    description: 'Authentic upcoming event.',
    ticketPath: '/ticket',
    lineupNote: 'Official lineup.',
    publishStatus: 'draft',
    sortOrder: 10,
  });

  const mixedMedia = [
    ...buildBaselineMediaItems(),
    {
      id: 'media-real-01',
      imagekitFileId: 'ik_real_01',
      originalFilename: 'real-cover.jpg',
      displayName: 'Real Cover',
      url: 'https://ik.imagekit.io/chenab/real-cover.jpg',
      thumbnailUrl: 'https://ik.imagekit.io/chenab/real-cover.jpg',
      fileType: 'image/jpeg',
      fileSize: 120000,
      width: 1024,
      height: 1024,
      category: 'Release artwork' as const,
      folder: '/chenab/release-artwork',
      associatedEntityType: 'release' as const,
      associatedEntityId: 'real-release-01',
      uploadedAt: '2026-12-15T10:00:00.000Z',
      uploadedBy: OWNER_EMAIL,
      storageProvider: 'imagekit' as const,
    },
  ];

  // Pre-seed an existing production artist document that MUST NOT be overwritten
  await adminDb.collection('artists').doc('real-artist-01').set({
    id: 'real-artist-01',
    slug: 'real-artist-01',
    name: 'Existing Preserved Artist Name',
    discipline: 'Composer',
    origin: 'Doda, J&K',
    bio: 'Do not overwrite this existing production bio.',
    publishStatus: 'published',
    sortOrder: 0,
    updatedBy: OWNER_EMAIL,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const plan = filterAuthenticMigrationRecords({ cms: mixedCms, mediaItems: mixedMedia });

  // Verify sample records are strictly excluded
  assert.deepEqual(plan.artists.map((a) => a.id), ['real-artist-01']);
  assert.deepEqual(plan.releases.map((r) => r.id), ['real-release-01']);
  assert.deepEqual(plan.events.map((e) => e.id), ['real-event-01']);
  assert.deepEqual(plan.mediaItems.map((m) => m.id), ['media-real-01']);
  assert.equal(plan.sitePagesDraft, null);
  assert.equal(plan.excludedSampleIds.artists.includes('sample-artist-01'), true);
  assert.equal(plan.excludedSampleIds.releases.includes('sample-release-01'), true);
  assert.equal(plan.excludedSampleIds.events.includes('sample-event-01'), true);
  assert.equal(plan.excludedSampleIds.mediaLibrary.includes('media-seed-hero'), true);
  assert.equal(plan.excludedSampleIds.sitePagesExcluded, true);

  const actor = {
    uid: OWNER_UID,
    email: OWNER_EMAIL,
    displayName: 'Owner',
    role: 'super_admin' as const,
    isBootstrapped: true,
  };

  // 1. Dry-run performs ZERO writes
  const dryRun = await dryRunMigrationAdminSdk({
    plan,
    sourceFound: { localCmsFile: true, localMediaFile: true },
    actor,
  });
  assert.equal(dryRun.dryRun, true);
  assert.equal(dryRun.firestoreDatabaseId, appletConfig.firestoreDatabaseId);
  assert.deepEqual(dryRun.wouldSkipExisting.artists, ['real-artist-01']);
  assert.deepEqual(dryRun.wouldCreate.releases, ['real-release-01']);
  assert.deepEqual(dryRun.wouldCreate.events, ['real-event-01']);
  assert.deepEqual(dryRun.wouldCreate.mediaLibrary, ['media-real-01']);
  assert.equal((await adminDb.collection('releases').get()).size, 0);
  assert.equal((await adminDb.collection('events').get()).size, 0);
  assert.equal((await adminDb.collection('mediaLibrary').get()).size, 0);

  // 2. Confirmed migration writes ONLY missing authentic records to the exact named DB
  const summary = await migrateRecordsNonDestructiveAdminSdk({
    plan,
    sourceFound: { localCmsFile: true, localMediaFile: true },
    actor,
  });
  assert.equal(summary.skipped.artists, 1);
  assert.equal(summary.created.artists, 0);
  assert.equal(summary.created.releases, 1);
  assert.equal(summary.created.events, 1);
  assert.equal(summary.created.mediaLibrary, 1);
  assert.equal(summary.created.admins, 1);

  // Existing document preserved verbatim
  const existingArtist = await adminDb.collection('artists').doc('real-artist-01').get();
  assert.equal(existingArtist.data()?.name, 'Existing Preserved Artist Name');
  assert.equal(existingArtist.data()?.publishStatus, 'published');

  // Sample records NEVER imported
  assert.equal((await adminDb.collection('artists').doc('sample-artist-01').get()).exists, false);
  assert.equal((await adminDb.collection('releases').doc('sample-release-01').get()).exists, false);
  assert.equal((await adminDb.collection('events').doc('sample-event-01').get()).exists, false);
  assert.equal((await adminDb.collection('mediaLibrary').doc('media-seed-hero').get()).exists, false);
  assert.equal((await adminDb.collection('sitePages').doc('published').get()).exists, false);

  // Standard (default) database received the migrated records while separate named DBs remain empty
  const defaultDb = getFirestore(getApp());
  assert.equal((await defaultDb.collection('releases').get()).size, 1);
  assert.equal((await defaultDb.collection('admins').get()).size, 1);
  const separateNamedDb = getFirestore(getApp(), 'legacy-untouched-db');
  assert.equal((await separateNamedDb.collection('releases').get()).size, 0);
  assert.equal((await separateNamedDb.collection('admins').get()).size, 0);

  // 3. Re-running migration is strictly idempotent (0 creates, all skipped)
  const repeatSummary = await migrateRecordsNonDestructiveAdminSdk({
    plan,
    sourceFound: { localCmsFile: true, localMediaFile: true },
    actor,
  });
  assert.equal(repeatSummary.created.artists, 0);
  assert.equal(repeatSummary.created.releases, 0);
  assert.equal(repeatSummary.created.events, 0);
  assert.equal(repeatSummary.created.mediaLibrary, 0);
  assert.equal(repeatSummary.created.admins, 0);
  assert.equal(repeatSummary.skipped.releases, 1);
});

test('HTTP POST /api/admin/migrate rejects missing explicit confirmation and executes cleanly when confirmed', async () => {
  const dryRunRes = await fetch(`${baseUrl}/api/admin/migrate/dry-run`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(dryRunRes.status, 200);
  const dryRunBody = (await dryRunRes.json()) as {
    report: { firestoreDatabaseId: string; totalWouldCreate: number; hasAuthenticCatalogData: boolean };
  };
  assert.equal(dryRunBody.report.firestoreDatabaseId, appletConfig.firestoreDatabaseId);
  assert.equal(dryRunBody.report.hasAuthenticCatalogData, false);

  const unconfirmed = await fetch(`${baseUrl}/api/admin/migrate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ confirmed: false }),
  });
  assert.equal(unconfirmed.status, 400);

  // No admins doc created by unconfirmed migration
  assert.equal((await adminDb.collection('admins').doc(OWNER_UID).get()).exists, false);

  const confirmed = await fetch(`${baseUrl}/api/admin/migrate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ confirmed: true }),
  });
  assert.equal(confirmed.status, 200);
  const body = (await confirmed.json()) as {
    summary: {
      created: { artists: number; releases: number; events: number; mediaLibrary: number; admins: number };
    };
  };
  // Without authentic .chenab-data files, 0 catalog records imported, only verified owner admin record
  assert.equal(body.summary.created.artists, 0);
  assert.equal(body.summary.created.releases, 0);
  assert.equal(body.summary.created.events, 0);
  assert.equal(body.summary.created.mediaLibrary, 0);
  assert.equal(body.summary.created.admins, 1);
});
