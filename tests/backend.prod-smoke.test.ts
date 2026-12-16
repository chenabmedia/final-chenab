import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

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

async function waitForServer(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for production server at ${url}`);
}

test('Compiled production backend bundle (dist-server/server.js) starts cleanly without Vite and serves public & protected routes', async () => {
  const bundlePath = path.resolve(process.cwd(), 'dist-server/server.js');
  const distIndexPath = path.resolve(process.cwd(), 'dist/index.html');
  assert.equal(fs.existsSync(bundlePath), true, 'Run npm run build before prod smoke test');
  assert.equal(fs.existsSync(distIndexPath), true, 'dist/index.html must exist from vite build');

  const bundleSource = fs.readFileSync(bundlePath, 'utf8');
  assert.equal(
    bundleSource.includes('vite.middlewares'),
    true,
    'Expected guarded dev branch only'
  );
  // Top-level static import of vite must not exist in compiled production server
  assert.equal(
    /^import\s+.*from\s+["']vite["']/m.test(bundleSource),
    false,
    'Compiled production server must not statically import vite at top level'
  );

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [bundlePath], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      STRICT_ADMIN_SDK: 'true',
      PORT: String(port),
      SKIP_SERVER_AUTO_START: 'false',
      DISABLE_VITE_MIDDLEWARE: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  try {
    await waitForServer(`${baseUrl}/api/admin/auth/status`);

    // 1. Health endpoint confirms production mode and default Firestore DB
    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://chenabmedia.in' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), 'https://chenabmedia.in');
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.projectId, 'chenab-media-production');
    assert.equal(healthJson.firestoreDatabaseId, '(default)');
    assert.equal(healthJson.runtimeMode, 'production');

    // Disallowed origin is rejected with 403 and no ACAO header
    const blockedOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedOriginRes.status, 403);
    assert.equal(blockedOriginRes.headers.get('access-control-allow-origin'), null);

    // 2. Auth status confirms production mode with client fallback disabled
    const authRes = await fetch(`${baseUrl}/api/admin/auth/status`, {
      headers: { Origin: 'https://admin.chenabmedia.in' },
    });
    assert.equal(authRes.status, 200);
    assert.equal(authRes.headers.get('access-control-allow-origin'), 'https://admin.chenabmedia.in');
    const authJson = (await authRes.json()) as Record<string, unknown>;
    assert.equal(authJson.projectId, 'chenab-media-production');
    assert.equal(authJson.runtimeMode, 'production');
    assert.equal(authJson.clientFallbackAllowed, false);
    assert.equal(authJson.authenticated, false);
    assert.equal(authJson.authorized, false);

    // 3. Public CMS endpoint returns null (never sample content) when Firestore is unavailable/empty
    const cmsRes = await fetch(`${baseUrl}/api/cms/published`);
    assert.equal(cmsRes.status, 200);
    const cmsJson = (await cmsRes.json()) as { cms: unknown };
    assert.equal(cmsJson.cms, null);

    // 4. Protected admin routes enforce 401 without Bearer token
    const workspaceRes = await fetch(`${baseUrl}/api/admin/workspace`);
    assert.equal(workspaceRes.status, 401);

    const publishRes = await fetch(`${baseUrl}/api/admin/cms/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cms: {} }),
    });
    assert.equal(publishRes.status, 401);

    // 4. Unknown API route returns JSON 404 (not SPA HTML)
    const missingApiRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(missingApiRes.status, 404);
    assert.ok(missingApiRes.headers.get('content-type')?.includes('application/json'));

    // 5. Public & Admin SPA routes serve built index.html cleanly
    for (const route of ['/', '/music', '/artists', '/events', '/ticket', '/admin']) {
      const pageRes = await fetch(`${baseUrl}${route}`);
      assert.equal(pageRes.status, 200, `Expected 200 HTML for ${route}`);
      const html = await pageRes.text();
      assert.ok(html.includes('<div id="root"></div>'), `Expected SPA shell on ${route}`);
    }

    assert.equal(child.exitCode, null, `Server exited unexpectedly: ${stderr}`);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
});
