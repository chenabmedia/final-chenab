import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { resolveFirebaseClientConfig } from '../src/lib/firebaseConfigValidation';

const appletConfig = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
) as Record<string, string>;

const firebaserc = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), '.firebaserc'), 'utf8')
) as { projects?: { default?: string } };

test('firebase-applet-config.json and .firebaserc target chenab-media-production with (default) DB and no embedded API key', () => {
  assert.equal(appletConfig.projectId, 'chenab-media-production');
  assert.equal(appletConfig.authDomain, 'chenab-media-production.firebaseapp.com');
  assert.equal(appletConfig.storageBucket, 'chenab-media-production.firebasestorage.app');
  assert.equal(appletConfig.messagingSenderId, '798812181512');
  assert.equal(appletConfig.appId, '1:798812181512:web:d068cdab70d56f84522dbd');
  assert.equal(appletConfig.firestoreDatabaseId, '(default)');
  assert.equal('apiKey' in appletConfig, false);
  assert.equal('oAuthClientId' in appletConfig, false);
  assert.equal(JSON.stringify(appletConfig).includes('AIza'), false);
  assert.equal(firebaserc.projects?.default, 'chenab-media-production');
});

test('.env.example declares empty VITE_FIREBASE_API_KEY placeholder and .gitignore excludes .env files', () => {
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.match(envExample, /^VITE_FIREBASE_API_KEY=""$/m);

  const gitignore = fs.readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.env\*$/m);
  assert.match(gitignore, /^!\.env\.example$/m);
});

test('resolveFirebaseClientConfig rejects missing, blank, or placeholder VITE_FIREBASE_API_KEY without fallback or key leakage', () => {
  for (const invalidKey of [undefined, null, '', '   ', 'YOUR_FIREBASE_API_KEY', 'placeholder-key', '<api-key>', 'invalid key with spaces']) {
    const result = resolveFirebaseClientConfig({
      apiKey: invalidKey,
      baseConfig: appletConfig,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /VITE_FIREBASE_API_KEY/);
      assert.match(result.error, /chenab-media-production/);
      assert.equal(result.error.includes('AIza'), false);
      if (typeof invalidKey === 'string' && invalidKey.trim().length > 0) {
        assert.equal(result.error.includes(invalidKey.trim()), false);
      }
    }
  }
});

test('resolveFirebaseClientConfig succeeds when a valid VITE_FIREBASE_API_KEY is provided', () => {
  const sampleValidKey = 'test-runtime-web-key-value';
  const result = resolveFirebaseClientConfig({
    apiKey: `  ${sampleValidKey}  `,
    baseConfig: appletConfig,
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.config.apiKey, sampleValidKey);
    assert.equal(result.config.projectId, 'chenab-media-production');
    assert.equal(result.config.authDomain, 'chenab-media-production.firebaseapp.com');
    assert.equal(result.config.storageBucket, 'chenab-media-production.firebasestorage.app');
    assert.equal(result.config.messagingSenderId, '798812181512');
    assert.equal(result.config.appId, '1:798812181512:web:d068cdab70d56f84522dbd');
  }
});
