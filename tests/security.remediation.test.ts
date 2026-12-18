import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import {
  generateAuditLogId,
  resolveEntityPublishStatus,
  shouldCheckRevokedTokens,
  verifyFirebaseAdminToken,
} from '../src/server/firebaseAdmin';
import {
  validateAndSanitizeCmsPayload,
  validateAndSanitizeMediaPatchItem,
} from '../src/server/payloadValidation';
import { isValidEmailAddress } from '../src/lib/validation';
import { isSafeImageUrl, isStrictHttpsUrl } from '../src/lib/imagekit';
import type { CmsState, MediaItem } from '../src/types/media';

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

function buildSampleValidMediaItem(): MediaItem {
  return {
    id: 'media-valid-01',
    imagekitFileId: 'ik_valid_01',
    originalFilename: 'cover.jpg',
    displayName: 'Autumn Cover',
    url: 'https://ik.imagekit.io/chenab/cover.jpg',
    thumbnailUrl: 'https://ik.imagekit.io/chenab/cover-thumb.jpg',
    fileType: 'image/jpeg',
    fileSize: 120_000,
    width: 1000,
    height: 1000,
    category: 'Release artwork',
    folder: '/chenab/release-artwork',
    associatedEntityType: 'release',
    associatedEntityId: 'rel-01',
    uploadedAt: '2026-12-15T10:00:00.000Z',
    uploadedBy: 'admin@chenabmedia.in',
    uploadedByUid: 'admin-uid-01',
    storageProvider: 'imagekit',
  };
}

function buildSampleValidCms(): CmsState {
  return {
    homepageHero: {
      mediaId: 'media-valid-01',
      imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg',
      alt: 'CHENAB hero photograph',
    },
    aboutVisual: {
      mediaId: 'media-valid-01',
      imageUrl: 'https://ik.imagekit.io/chenab/about.jpg',
      alt: 'CHENAB valley vista',
      caption: 'Chenab Valley',
    },
    promotionalGraphics: [
      {
        id: 'promo-01',
        title: 'Winter Session',
        subtitle: 'Live showcase',
        mediaId: 'media-valid-01',
        imageUrl: 'https://ik.imagekit.io/chenab/promo.jpg',
        linkPath: '/ticket',
      },
    ],
    ticketedEvent: {
      id: 'event-live-01',
      title: 'CHENAB Session',
      subtitle: 'Live in Jammu',
      date: '2026-12-30',
      doorsOpen: '18:30 IST',
      venueName: 'Studio Hall',
      venueAddress: 'Jammu',
      ageRestriction: '18+',
      posterImage: 'https://ik.imagekit.io/chenab/poster.jpg',
      posterMediaId: 'media-valid-01',
      bookingNotes: ['Arrive 30 minutes prior.'],
      categories: [
        {
          id: 'cat-general',
          name: 'General Admission',
          description: 'Standard entry',
          priceInr: 799,
          availableQuantity: 100,
          maxPerOrder: 4,
        },
      ],
      isSamplePlaceholder: false,
    },
    releases: [
      {
        id: 'rel-01',
        catalogNumber: 'CHN-101',
        title: 'River Stone',
        artistName: 'Zaid',
        artistSlug: 'zaid',
        releaseType: 'EP',
        releaseDate: '2026-12-01',
        streamingUrl: 'https://open.spotify.com/album/abc',
        streamingLabel: 'Spotify',
        coverImage: 'https://ik.imagekit.io/chenab/rel.jpg',
        coverMediaId: 'media-valid-01',
        notes: 'Independent pressing.',
        tracks: [{ number: '01', title: 'Opening', duration: '03:10' }],
        publishStatus: 'draft',
        sortOrder: 0,
      },
    ],
    artists: [
      {
        id: 'art-01',
        slug: 'zaid',
        name: 'Zaid',
        discipline: 'Producer / Rapper',
        origin: 'Chenab Valley',
        bio: 'Independent hip-hop artist.',
        portraitImage: 'https://ik.imagekit.io/chenab/art.jpg',
        portraitMediaId: 'media-valid-01',
        socialLinks: {
          instagram: 'https://instagram.com/zaid',
          spotify: 'https://open.spotify.com/artist/123',
        },
        publishStatus: 'draft',
        sortOrder: 0,
      },
    ],
    events: [
      {
        id: 'ev-01',
        slug: 'chenab-session',
        title: 'CHENAB Session',
        date: '2026-12-30',
        time: '19:00 IST',
        venue: 'Studio Hall',
        city: 'Jammu',
        status: 'Announced',
        posterImage: 'https://ik.imagekit.io/chenab/ev.jpg',
        posterMediaId: 'media-valid-01',
        description: 'Winter label showcase.',
        ticketPath: '/ticket',
        lineupNote: 'Doors 18:30',
        publishStatus: 'draft',
        sortOrder: 0,
      },
    ],
    publishStatus: 'draft',
    updatedAt: '2026-12-15T10:00:00.000Z',
  };
}

// -----------------------------------------------------------------------------
// Finding 7 & 6: CORS Middleware Precedence Before Body Parsing + Auth Status Redaction
// -----------------------------------------------------------------------------

test('CORS rejects disallowed origins BEFORE express.json() parses malformed or >2MB payloads, and auth/status redacts raw Firestore errors', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevStrict = process.env.STRICT_ADMIN_SDK;
  const prevSkipStart = process.env.SKIP_SERVER_AUTO_START;
  const prevDisableVite = process.env.DISABLE_VITE_MIDDLEWARE;
  const prevCorsExtra = process.env.CORS_ALLOWED_ORIGINS;

  process.env.NODE_ENV = 'production';
  process.env.STRICT_ADMIN_SDK = 'true';
  process.env.SKIP_SERVER_AUTO_START = 'true';
  process.env.DISABLE_VITE_MIDDLEWARE = 'true';
  process.env.CORS_ALLOWED_ORIGINS = '';

  const { createAppServer } = await import('../server');
  const app = await createAppServer();
  const port = await getFreePort();
  const server = app.listen(port, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Disallowed origin sending malformed JSON gets 403 CORS error, NOT 400 JSON parse error
    const malformedFromEvil = await fetch(`${baseUrl}/api/admin/cms/draft`, {
      method: 'PUT',
      headers: {
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
      },
      body: '{"broken-json',
    });
    assert.equal(malformedFromEvil.status, 403);
    assert.equal(malformedFromEvil.headers.get('access-control-allow-origin'), null);

    // 2. Disallowed origin sending >2MB JSON payload gets 403 CORS error, NOT 413 payload error
    const oversizedPayload = JSON.stringify({ junk: 'x'.repeat(2_500_000) });
    const hugeFromEvil = await fetch(`${baseUrl}/api/admin/cms/draft`, {
      method: 'PUT',
      headers: {
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
      },
      body: oversizedPayload,
    });
    assert.equal(hugeFromEvil.status, 403);
    assert.equal(hugeFromEvil.headers.get('access-control-allow-origin'), null);

    // 3. Allowed origin preserves 2MB body limit (413) & OPTIONS preflight (204)
    const preflightAllowed = await fetch(`${baseUrl}/api/admin/cms/draft`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://admin.chenabmedia.in' },
    });
    assert.equal(preflightAllowed.status, 204);
    assert.equal(
      preflightAllowed.headers.get('access-control-allow-origin'),
      'https://admin.chenabmedia.in'
    );

    const hugeFromAllowed = await fetch(`${baseUrl}/api/admin/cms/draft`, {
      method: 'PUT',
      headers: {
        Origin: 'https://admin.chenabmedia.in',
        'Content-Type': 'application/json',
      },
      body: oversizedPayload,
    });
    assert.equal(hugeFromAllowed.status, 413);

    // 4. Unauthenticated & forged GET /api/admin/auth/status omit adminSdkFirestoreError
    const unauthStatus = await fetch(`${baseUrl}/api/admin/auth/status`);
    assert.equal(unauthStatus.status, 200);
    const unauthBody = (await unauthStatus.json()) as Record<string, unknown>;
    assert.equal(unauthBody.authenticated, false);
    assert.equal(unauthBody.adminSdkFirestoreError, undefined);

    const forgedStatus = await fetch(`${baseUrl}/api/admin/auth/status`, {
      headers: { Authorization: 'Bearer forged.jwt.token' },
    });
    assert.equal(forgedStatus.status, 200);
    const forgedBody = (await forgedStatus.json()) as Record<string, unknown>;
    assert.equal(forgedBody.authorized, false);
    assert.equal(forgedBody.adminSdkFirestoreError, undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    process.env.NODE_ENV = prevNodeEnv;
    process.env.STRICT_ADMIN_SDK = prevStrict;
    process.env.SKIP_SERVER_AUTO_START = prevSkipStart;
    process.env.DISABLE_VITE_MIDDLEWARE = prevDisableVite;
    process.env.CORS_ALLOWED_ORIGINS = prevCorsExtra;
  }
});

// -----------------------------------------------------------------------------
// Finding 8: Token Revocation Checking Policy
// -----------------------------------------------------------------------------

test('shouldCheckRevokedTokens enforces revocation checking in production regardless of FIREBASE_CHECK_REVOKED=false', async () => {
  assert.equal(
    shouldCheckRevokedTokens({ NODE_ENV: 'production', FIREBASE_CHECK_REVOKED: 'false' }),
    true
  );
  assert.equal(
    shouldCheckRevokedTokens({
      NODE_ENV: 'development',
      STRICT_ADMIN_SDK: 'true',
      FIREBASE_CHECK_REVOKED: 'false',
    }),
    true
  );
  assert.equal(shouldCheckRevokedTokens({ NODE_ENV: 'development' }), true);
  assert.equal(
    shouldCheckRevokedTokens({ NODE_ENV: 'development', FIREBASE_CHECK_REVOKED: 'false' }),
    false
  );

  // Verify verifyFirebaseAdminToken passes checkRevoked=true in production and rejects revoked tokens
  const seenFlags: boolean[] = [];
  const revokedResult = await verifyFirebaseAdminToken('mock-revoked-token', {
    env: { NODE_ENV: 'production', FIREBASE_CHECK_REVOKED: 'false' },
    authClient: {
      verifyIdToken: async (_token, checkRevoked) => {
        seenFlags.push(Boolean(checkRevoked));
        throw Object.assign(new Error('ID token has been revoked'), {
          code: 'auth/id-token-revoked',
        });
      },
    },
  });
  assert.deepEqual(seenFlags, [true]);
  assert.equal(revokedResult.ok, false);
  if (!revokedResult.ok) {
    assert.equal(revokedResult.status, 401);
  }

  // Verify dev override works outside production
  const devResult = await verifyFirebaseAdminToken('mock-dev-token', {
    env: { NODE_ENV: 'development', FIREBASE_CHECK_REVOKED: 'false' },
    authClient: {
      verifyIdToken: async (_token, checkRevoked) => {
        seenFlags.push(Boolean(checkRevoked));
        return {
          uid: 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43',
          email: 'shahtohid722@gmail.com',
          email_verified: true,
          name: 'CHENAB Owner',
        } as unknown as Awaited<ReturnType<typeof import('firebase-admin/auth').Auth.prototype.verifyIdToken>>;
      },
    },
  });
  assert.deepEqual(seenFlags, [true, false]);
  assert.equal(devResult.ok, true);
});

// -----------------------------------------------------------------------------
// Finding 3 & 10: Admin SDK Payload Whitelisting & HTTPS/Email Validation
// -----------------------------------------------------------------------------

test('validateAndSanitizeMediaPatchItem whitelists fields, bounds numbers, and rejects http:// / unexpected keys', () => {
  const base = buildSampleValidMediaItem();
  const validRes = validateAndSanitizeMediaPatchItem(base, base.id, { allowLocalDevUrls: false });
  assert.equal(validRes.ok, true);

  // Unexpected field rejected
  const extraField = validateAndSanitizeMediaPatchItem(
    { ...base, adminBypass: true },
    base.id,
    { allowLocalDevUrls: false }
  );
  assert.equal(extraField.ok, false);

  // http:// URL rejected
  const insecureUrl = validateAndSanitizeMediaPatchItem(
    { ...base, url: 'http://ik.imagekit.io/chenab/cover.jpg' },
    base.id,
    { allowLocalDevUrls: false }
  );
  assert.equal(insecureUrl.ok, false);

  // Oversized fileSize rejected
  const hugeSize = validateAndSanitizeMediaPatchItem(
    { ...base, fileSize: 25_000_000 },
    base.id,
    { allowLocalDevUrls: false }
  );
  assert.equal(hugeSize.ok, false);

  // local-preview rejected in production
  const localInProd = validateAndSanitizeMediaPatchItem(
    {
      ...base,
      storageProvider: 'local-preview',
      url: '/api/media/local/cover.jpg',
      thumbnailUrl: '/api/media/local/cover.jpg',
    },
    base.id,
    { allowLocalDevUrls: false }
  );
  assert.equal(localInProd.ok, false);
});

test('validateAndSanitizeCmsPayload whitelists top-level and nested CMS fields and enforces HTTPS URLs', () => {
  const cleanCms = buildSampleValidCms();
  const okRes = validateAndSanitizeCmsPayload(cleanCms, { allowLocalDevUrls: false });
  assert.equal(okRes.ok, true);

  // Unexpected top-level field
  assert.equal(
    validateAndSanitizeCmsPayload(
      { ...cleanCms, arbitraryBackdoor: 'evil' },
      { allowLocalDevUrls: false }
    ).ok,
    false
  );

  // Unexpected nested field on ticketedEvent, release tracks, and artist socialLinks
  assert.equal(
    validateAndSanitizeCmsPayload(
      {
        ...cleanCms,
        ticketedEvent: { ...cleanCms.ticketedEvent, rogueFlag: true },
      },
      { allowLocalDevUrls: false }
    ).ok,
    false
  );
  assert.equal(
    validateAndSanitizeCmsPayload(
      {
        ...cleanCms,
        releases: [
          {
            ...cleanCms.releases[0],
            tracks: [{ title: 'T1', duration: '03:00', injected: 1 } as never],
          },
        ],
      },
      { allowLocalDevUrls: false }
    ).ok,
    false
  );
  assert.equal(
    validateAndSanitizeCmsPayload(
      {
        ...cleanCms,
        artists: [
          {
            ...cleanCms.artists[0],
            socialLinks: { instagram: 'http://instagram.com/zaid' },
          },
        ],
      },
      { allowLocalDevUrls: false }
    ).ok,
    false
  );

  // Insecure http:// streamingUrl and javascript: hero URL rejected
  assert.equal(
    validateAndSanitizeCmsPayload(
      {
        ...cleanCms,
        releases: [
          {
            ...cleanCms.releases[0],
            streamingUrl: 'http://open.spotify.com/album/abc',
          },
        ],
      },
      { allowLocalDevUrls: false }
    ).ok,
    false
  );
  assert.equal(
    validateAndSanitizeCmsPayload(
      {
        ...cleanCms,
        homepageHero: { ...cleanCms.homepageHero, imageUrl: 'javascript:alert(1)' },
      },
      { allowLocalDevUrls: false }
    ).ok,
    false
  );
});

// -----------------------------------------------------------------------------
// Finding 2 & 9: Draft CMS Publishing Isolation + Cryptographic Audit IDs
// -----------------------------------------------------------------------------

test('resolveEntityPublishStatus prevents draft saves and editor role from promoting entities to published', () => {
  // Draft save on new or existing-draft record with requestedStatus='published' MUST stay 'draft'
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'draft',
      requestedStatus: 'published',
      existingStatus: undefined,
      actorRole: 'admin',
    }),
    'draft'
  );
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'draft',
      requestedStatus: 'published',
      existingStatus: 'draft',
      actorRole: 'super_admin',
    }),
    'draft'
  );

  // Editor cannot promote even if mode were publish or requestedStatus='published'
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'draft',
      requestedStatus: 'published',
      existingStatus: 'draft',
      actorRole: 'editor',
    }),
    'draft'
  );
  // Existing published entity edited in draft mode keeps published status for editor
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'draft',
      requestedStatus: 'draft',
      existingStatus: 'published',
      actorRole: 'editor',
    }),
    'published'
  );

  // Authorized admin/super_admin publishing a live snapshot publishes records
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'publish',
      requestedStatus: 'published',
      existingStatus: 'draft',
      actorRole: 'admin',
    }),
    'published'
  );
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'publish',
      requestedStatus: 'draft',
      existingStatus: 'draft',
      actorRole: 'admin',
    }),
    'draft'
  );
});

test('Audit log IDs use 12-char cryptographic hex suffixes and never Math.random()', () => {
  const ids = new Set<string>();
  for (let i = 0; i < 20; i += 1) {
    const id = generateAuditLogId();
    assert.match(id, /^audit-\d+-[0-9a-f]{12}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 20);

  const firebaseAdminSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/firebaseAdmin.ts'),
    'utf8'
  );
  const firestoreClientSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/firestoreClient.ts'),
    'utf8'
  );
  assert.equal(firebaseAdminSrc.includes('Math.random'), false);
  assert.equal(firestoreClientSrc.includes('Math.random'), false);
  assert.ok(firestoreClientSrc.includes("orderBy('createdAt', 'desc')"));
});

// -----------------------------------------------------------------------------
// Findings 1, 4, 5, 10: RBAC, Deletion Fallback Removal, and Strict URLs/Email
// -----------------------------------------------------------------------------

test('Source invariants verify media replace RBAC, deletion query removal, email validation, and strict https', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const adminApiSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/adminApi.ts'), 'utf8');

  // Media replace restricts to super_admin and admin BEFORE upload middleware
  const replaceIdx = serverSrc.indexOf("'/api/admin/media/:id/replace'");
  const replaceBlock = serverSrc.slice(replaceIdx, replaceIdx + 400);
  const roleIdx = replaceBlock.indexOf("requireRoles('super_admin', 'admin')");
  const uploadIdx = replaceBlock.indexOf("handleMultipartUpload('single')");
  assert.ok(roleIdx > 0);
  assert.ok(uploadIdx > 0);
  assert.ok(roleIdx < uploadIdx);

  // Media deletion never trusts caller query imagekitFileId or storageProvider
  assert.equal(serverSrc.includes('req.query.imagekitFileId'), false);
  assert.equal(serverSrc.includes('req.query.storageProvider'), false);
  assert.equal(adminApiSrc.includes('imagekitFileId'), false);
  assert.equal(adminApiSrc.includes('storageProvider'), false);

  // Strict email and HTTPS helpers
  assert.equal(isValidEmailAddress('a@b'), false);
  assert.equal(isValidEmailAddress('editor@chenabmedia.in'), true);
  assert.equal(isStrictHttpsUrl('http://example.com/a.jpg'), false);
  assert.equal(isStrictHttpsUrl('https://example.com/a.jpg'), true);
  assert.equal(isSafeImageUrl('http://cdn.example.com/img.jpg'), false);
});
