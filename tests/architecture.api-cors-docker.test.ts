import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiConfigurationError,
  getAdminBackendConfigError,
  resolveApiBaseUrl,
  resolveApiUrl,
  tryResolveApiUrl,
} from '../src/lib/apiUrl';
import {
  buildAllowedCorsOriginSet,
  parseExtraAllowedOrigins,
  PRODUCTION_ALLOWED_ORIGINS,
  resolveAllowedCorsOrigin,
} from '../src/server/corsConfig';
import { validateAdminAccountMutation } from '../src/lib/adminRbac';
import { createEmptyPublishedCmsState, sanitizePublishedCmsForPublic } from '../src/lib/cmsEmptyState';
import { validateDockerBuildEnv } from '../scripts/validate-docker-env.mjs';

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

// -----------------------------------------------------------------------------
// 1 & 2. Central API URL Resolution & Missing Production API URL
// -----------------------------------------------------------------------------

test('API URL resolver preserves relative /api/... paths in development mode', () => {
  const base = resolveApiBaseUrl({ isDev: true, apiBaseUrl: '' });
  assert.deepEqual(base, { ok: true, mode: 'relative', baseUrl: '' });

  assert.equal(resolveApiUrl('/api/admin/workspace', { isDev: true }), '/api/admin/workspace');
  assert.equal(resolveApiUrl('/api/cms/published', { isDev: true }), '/api/cms/published');
  assert.equal(tryResolveApiUrl('/api/cms/published', { isDev: true }), '/api/cms/published');
  assert.equal(getAdminBackendConfigError({ isDev: true }), null);
});

test('API URL resolver enforces valid VITE_API_BASE_URL in production and rejects missing/invalid values', () => {
  const missingResult = resolveApiBaseUrl({ isDev: false, apiBaseUrl: undefined });
  assert.equal(missingResult.ok, false);
  assert.throws(
    () => resolveApiUrl('/api/admin/auth/status', { isDev: false, apiBaseUrl: '' }),
    ApiConfigurationError
  );
  assert.equal(tryResolveApiUrl('/api/cms/published', { isDev: false, apiBaseUrl: '' }), null);
  assert.ok(getAdminBackendConfigError({ isDev: false, apiBaseUrl: '' })?.includes('VITE_API_BASE_URL'));

  // Rejects non-HTTPS production origins, placeholders, whitespace, and query/auth strings
  for (const invalidUrl of [
    'http://api.chenabmedia.in',
    'your-api-url.example.com',
    'https://api.chenabmedia.in?foo=bar',
    'https://user:pass@api.chenabmedia.in',
    'https://api.chenabmedia.in with-space',
    '/api',
  ]) {
    assert.equal(
      resolveApiBaseUrl({ isDev: false, apiBaseUrl: invalidUrl }).ok,
      false,
      `Expected rejection for "${invalidUrl}"`
    );
  }

  // Accepts clean production HTTPS origins (and strips trailing slash)
  assert.equal(
    resolveApiUrl('/api/admin/cms/publish', {
      isDev: false,
      apiBaseUrl: 'https://api.chenabmedia.in/',
    }),
    'https://api.chenabmedia.in/api/admin/cms/publish'
  );
  assert.equal(
    getAdminBackendConfigError({
      isDev: false,
      apiBaseUrl: 'https://chenab-api.onrender.com',
    }),
    null
  );
});

test('All frontend API callers route through apiUrl resolver and AdminPortalPage guards missing production URL', () => {
  const adminApiSource = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/adminApi.ts'), 'utf8');
  const cmsContextSource = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/cmsContext.tsx'), 'utf8');
  const adminPageSource = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/AdminPortalPage.tsx'), 'utf8');

  // Ensure zero raw relative fetch('/api/...') or fetch("/api/...") calls remain in frontend code
  assert.equal(/fetch\(\s*['"`]\/api\//.test(adminApiSource), false);
  assert.equal(/fetch\(\s*['"`]\/api\//.test(cmsContextSource), false);

  assert.ok(adminApiSource.includes("from './apiUrl'"));
  assert.ok(adminApiSource.includes('resolveApiUrl('));
  assert.ok(cmsContextSource.includes("tryResolveApiUrl('/api/cms/published')"));
  assert.ok(adminPageSource.includes('getAdminBackendConfigError()'));
  assert.ok(adminPageSource.includes('Admin Backend Configuration Error'));
});

// -----------------------------------------------------------------------------
// 3 & 4. Express CORS Allowlist + Firebase Auth / RBAC Enforcement
// -----------------------------------------------------------------------------

test('CORS origin allowlist unit validation rejects wildcards, unknown domains, and insecure protocols', () => {
  const prodSet = buildAllowedCorsOriginSet({
    isProd: true,
    extraOriginsEnv:
      'https://chenab-media-production.web.app, https://chenab-media-production.firebaseapp.com, http://insecure.example.com, *, https://bad.example.com/path',
  });

  for (const requiredOrigin of PRODUCTION_ALLOWED_ORIGINS) {
    assert.equal(prodSet.has(requiredOrigin), true);
  }
  assert.equal(prodSet.has('https://chenab-media-production.web.app'), true);
  assert.equal(prodSet.has('https://chenab-media-production.firebaseapp.com'), true);
  assert.equal(
    PRODUCTION_ALLOWED_ORIGINS.includes('https://chenab-media-production.web.app'),
    true
  );
  assert.equal(
    PRODUCTION_ALLOWED_ORIGINS.includes('https://chenab-media-production.firebaseapp.com'),
    true
  );
  assert.equal(prodSet.has('http://insecure.example.com'), false);
  assert.equal(prodSet.has('http://localhost:3000'), false);

  assert.deepEqual(parseExtraAllowedOrigins('*'), []);
  assert.equal(resolveAllowedCorsOrigin('https://chenabmedia.in', prodSet), 'https://chenabmedia.in');
  assert.equal(resolveAllowedCorsOrigin('https://www.chenabmedia.in', prodSet), 'https://www.chenabmedia.in');
  assert.equal(resolveAllowedCorsOrigin('https://admin.chenabmedia.in', prodSet), 'https://admin.chenabmedia.in');
  assert.equal(
    resolveAllowedCorsOrigin('https://chenab-media-production.web.app', prodSet),
    'https://chenab-media-production.web.app'
  );
  assert.equal(
    resolveAllowedCorsOrigin('https://chenab-media-production.firebaseapp.com', prodSet),
    'https://chenab-media-production.firebaseapp.com'
  );
  assert.equal(resolveAllowedCorsOrigin('https://evil.example.com', prodSet), null);
  assert.equal(resolveAllowedCorsOrigin('https://chenabmedia.in.evil.com', prodSet), null);
  assert.equal(resolveAllowedCorsOrigin('null', prodSet), null);
  assert.equal(resolveAllowedCorsOrigin('*', prodSet), null);

  const devSet = buildAllowedCorsOriginSet({ isProd: false });
  assert.equal(resolveAllowedCorsOrigin('http://localhost:3000', devSet), 'http://localhost:3000');
  assert.equal(resolveAllowedCorsOrigin('https://evil.example.com', devSet), null);
});

test('Express production server enforces CORS allowlist, Firebase Auth, and RBAC guards on protected routes', async () => {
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
    // Allowed production origins succeed with exact ACAO header (never '*')
    for (const origin of PRODUCTION_ALLOWED_ORIGINS) {
      const preflight = await fetch(`${baseUrl}/api/admin/workspace`, {
        method: 'OPTIONS',
        headers: { Origin: origin },
      });
      assert.equal(preflight.status, 204, `Preflight failed for ${origin}`);
      assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      assert.notEqual(preflight.headers.get('access-control-allow-origin'), '*');
      assert.ok(preflight.headers.get('vary')?.includes('Origin'));

      const healthRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: origin },
      });
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('access-control-allow-origin'), origin);
      const healthBody = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.projectId, 'chenab-media-production');
      assert.equal(healthBody.firestoreDatabaseId, '(default)');
    }

    // Disallowed origins are rejected with HTTP 403 and NO Access-Control-Allow-Origin header
    for (const blockedOrigin of [
      'https://evil.example.com',
      'https://chenabmedia.in.evil.com',
      'http://chenabmedia.in',
      'http://localhost:3000',
      'null',
    ]) {
      const blockedRes = await fetch(`${baseUrl}/api/cms/published`, {
        headers: { Origin: blockedOrigin },
      });
      assert.equal(blockedRes.status, 403, `Expected 403 for disallowed origin ${blockedOrigin}`);
      assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);

      const blockedPreflight = await fetch(`${baseUrl}/api/admin/cms/publish`, {
        method: 'OPTIONS',
        headers: { Origin: blockedOrigin },
      });
      assert.equal(blockedPreflight.status, 403);
      assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null);
    }

    // Protected endpoints reject unauthenticated or forged Bearer requests even from allowed origin
    const protectedEndpoints: Array<{ method: string; path: string; body?: string }> = [
      { method: 'GET', path: '/api/admin/workspace' },
      { method: 'PUT', path: '/api/admin/cms/draft', body: JSON.stringify({ cms: {} }) },
      { method: 'POST', path: '/api/admin/cms/publish', body: JSON.stringify({ cms: {} }) },
      {
        method: 'POST',
        path: '/api/admin/admins',
        body: JSON.stringify({
          uid: 'user_123456',
          email: 'test@example.com',
          role: 'editor',
        }),
      },
      { method: 'POST', path: '/api/admin/media/upload' },
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: {
          Origin: 'https://admin.chenabmedia.in',
          'Content-Type': 'application/json',
          Authorization: 'Bearer invalid-forged-token',
        },
        body: ep.body,
      });
      assert.equal(res.status, 401, `Expected 401 for ${ep.method} ${ep.path}`);
      assert.equal(res.headers.get('access-control-allow-origin'), 'https://admin.chenabmedia.in');
    }

    // RBAC anti-lockout rules remain enforced
    const nonSuperAdminAssign = validateAdminAccountMutation({
      actorUid: 'admin-1',
      actorEmail: 'admin@chenabmedia.in',
      actorRole: 'admin',
      targetUid: 'editor-1',
      targetEmail: 'editor@chenabmedia.in',
      nextRole: 'editor',
      nextActive: true,
      action: 'upsert',
      existingAdmins: [],
      bootstrappedEmail: 'shahtohid722@gmail.com',
    });
    assert.equal(nonSuperAdminAssign.allowed, false);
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
// 5. Public CMS Operation Without Express Backend
// -----------------------------------------------------------------------------

test('Public CMS reads Firestore directly, skips Express when VITE_API_BASE_URL is unset, and emits zero sample data', () => {
  const cmsContextSource = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/cmsContext.tsx'), 'utf8');
  const firestoreClientSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/firestoreClient.ts'),
    'utf8'
  );

  // Public CmsProvider reads Firestore first
  assert.ok(cmsContextSource.includes('fetchPublishedCmsFromFirestore()'));
  // And in production without VITE_API_BASE_URL, tryResolveApiUrl returns null so no /api call is attempted
  assert.equal(tryResolveApiUrl('/api/cms/published', { isDev: false, apiBaseUrl: undefined }), null);

  // Public collection reads use default Firestore db and strictly published documents
  assert.ok(firestoreClientSource.includes("doc(db, 'sitePages', 'published')"));
  assert.ok(firestoreClientSource.includes("where('publishStatus', '==', 'published')"));

  // Empty fallback and sanitization strip sample items completely
  const empty = createEmptyPublishedCmsState();
  assert.equal(empty.releases.length, 0);
  assert.equal(empty.artists.length, 0);
  assert.equal(empty.events.length, 0);

  const sanitized = sanitizePublishedCmsForPublic({
    ...empty,
    releases: [
      {
        id: 'rel-1',
        catalogNumber: 'CHB-001',
        title: 'Sample Track',
        artistName: 'Test',
        artistSlug: 'test',
        releaseType: 'Single',
        releaseDate: '2026-01-01',
        streamingUrl: 'https://open.spotify.com',
        streamingLabel: 'Spotify',
        coverImage: 'https://ik.imagekit.io/demo/cover.jpg',
        notes: '',
        tracks: [],
        isSamplePlaceholder: true,
      },
    ],
  });
  assert.equal(sanitized.releases.length, 0);
});

// -----------------------------------------------------------------------------
// 6. Docker Build Configuration Validation (Fail-Closed, No Hardcoded Secrets)
// -----------------------------------------------------------------------------

test('Dockerfile and scripts/validate-docker-env.mjs enforce build-time VITE_FIREBASE_API_KEY without hardcoding or leaking secrets', () => {
  const dockerfile = fs.readFileSync(path.resolve(process.cwd(), 'Dockerfile'), 'utf8');

  assert.ok(dockerfile.includes('ARG VITE_FIREBASE_API_KEY'));
  assert.ok(dockerfile.includes('ARG VITE_API_BASE_URL'));
  assert.ok(dockerfile.includes('node scripts/validate-docker-env.mjs'));
  assert.equal(/AIza[0-9A-Za-z_-]{20,}/.test(dockerfile), false, 'Dockerfile must not hardcode API keys');
  assert.equal(/echo\s+.*VITE_FIREBASE_API_KEY/i.test(dockerfile), false, 'Dockerfile must never echo API keys');

  // Runner stage must not persist VITE_FIREBASE_API_KEY in ENV and must run as non-root user
  const runnerSection = dockerfile.split('FROM node:22-slim AS runner')[1] ?? '';
  assert.equal(runnerSection.includes('ENV VITE_FIREBASE_API_KEY'), false);
  assert.ok(runnerSection.includes('USER node'));

  // Unit validation checks
  assert.equal(validateDockerBuildEnv({}).ok, false);
  assert.equal(validateDockerBuildEnv({ VITE_FIREBASE_API_KEY: 'placeholder-key' }).ok, false);
  assert.equal(validateDockerBuildEnv({ VITE_FIREBASE_API_KEY: 'bad key with spaces' }).ok, false);
  assert.equal(
    validateDockerBuildEnv({
      VITE_FIREBASE_API_KEY: 'valid-test-key-value-only',
      VITE_API_BASE_URL: 'http://insecure.example.com',
    }).ok,
    false
  );
  assert.equal(
    validateDockerBuildEnv({
      VITE_FIREBASE_API_KEY: 'valid-test-key-value-only',
      VITE_API_BASE_URL: 'https://api.chenabmedia.in',
    }).ok,
    true
  );

  // Subprocess CLI verification: fails when VITE_FIREBASE_API_KEY is missing and never leaks secret values
  const missingExec = spawnSync(process.execPath, ['scripts/validate-docker-env.mjs'], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  });
  assert.notEqual(missingExec.status, 0);
  assert.ok(missingExec.stderr.includes('VITE_FIREBASE_API_KEY'));

  const validExec = spawnSync(process.execPath, ['scripts/validate-docker-env.mjs'], {
    cwd: process.cwd(),
    env: {
      PATH: process.env.PATH,
      VITE_FIREBASE_API_KEY: 'test-key-value-never-printed',
      VITE_API_BASE_URL: 'https://api.chenabmedia.in',
    },
    encoding: 'utf8',
  });
  assert.equal(validExec.status, 0, validExec.stderr);
  assert.equal(validExec.stdout.includes('test-key-value-never-printed'), false);
  assert.equal(validExec.stderr.includes('test-key-value-never-printed'), false);
});
