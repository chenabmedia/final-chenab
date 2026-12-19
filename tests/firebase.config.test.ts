import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { resolveFirebaseClientConfig } from '../src/lib/firebaseConfigValidation';

const EXPECTED_PROJECT_ID = 'chenab-media-in';
const EXPECTED_DATABASE_ID = '(default)';

const appletConfig = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
) as Record<string, string>;

const firebaseJson = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8')
) as {
  firestore?: { database?: string; rules?: string; indexes?: string };
};

const firebaserc = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), '.firebaserc'), 'utf8')
) as { projects?: { default?: string } };

test('firebase-applet-config.json, firebase.json, and .firebaserc target chenab-media-in with Standard (default) DB and no embedded API key', () => {
  assert.equal(appletConfig.projectId, EXPECTED_PROJECT_ID);
  assert.equal(appletConfig.authDomain, 'chenab-media-in.firebaseapp.com');
  assert.equal(appletConfig.storageBucket, 'chenab-media-in.firebasestorage.app');
  assert.equal(appletConfig.messagingSenderId, '798812181512');
  assert.equal(appletConfig.appId, '1:798812181512:web:d068cdab70d56f84522dbd');
  assert.equal(appletConfig.firestoreDatabaseId, EXPECTED_DATABASE_ID);
  assert.equal('apiKey' in appletConfig, false);
  assert.equal('oAuthClientId' in appletConfig, false);
  assert.equal(JSON.stringify(appletConfig).includes('AIza'), false);
  assert.equal(firebaserc.projects?.default, EXPECTED_PROJECT_ID);
  assert.equal(firebaseJson.firestore?.database, undefined);
  assert.equal(firebaseJson.firestore?.rules, 'firestore.rules');
  assert.equal(firebaseJson.firestore?.indexes, 'firestore.indexes.json');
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
      assert.match(result.error, /chenab-media-in/);
      assert.equal(result.error.includes('AIza'), false);
      if (typeof invalidKey === 'string' && invalidKey.trim().length > 0) {
        assert.equal(result.error.includes(invalidKey.trim()), false);
      }
    }
  }
});

test('resolveFirebaseClientConfig rejects missing, placeholder, or non-(default) firestoreDatabaseId with zero fallback', () => {
  for (const invalidDbId of [undefined, '', '   ', 'custom-named-db', 'remixed-firestore-database-id']) {
    const result = resolveFirebaseClientConfig({
      apiKey: 'test-runtime-web-key-value',
      baseConfig: {
        ...appletConfig,
        firestoreDatabaseId: invalidDbId,
      },
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /database ID|\(default\)/i);
    }
  }
});

test('resolveFirebaseClientConfig succeeds when a valid VITE_FIREBASE_API_KEY and (default) DB ID are provided', () => {
  const sampleValidKey = 'test-runtime-web-key-value';
  const result = resolveFirebaseClientConfig({
    apiKey: `  ${sampleValidKey}  `,
    baseConfig: appletConfig,
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.config.apiKey, sampleValidKey);
    assert.equal(result.config.projectId, EXPECTED_PROJECT_ID);
    assert.equal(result.config.authDomain, 'chenab-media-in.firebaseapp.com');
    assert.equal(result.config.storageBucket, 'chenab-media-in.firebasestorage.app');
    assert.equal(result.config.messagingSenderId, '798812181512');
    assert.equal(result.config.appId, '1:798812181512:web:d068cdab70d56f84522dbd');
    assert.equal(result.config.firestoreDatabaseId, EXPECTED_DATABASE_ID);
  }
});

test('Frontend and Backend SDKs explicitly bind to the Standard (default) Firestore database', async () => {
  const clientFirebaseSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/firebase.ts'),
    'utf8'
  );
  const adminFirebaseSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/firebaseAdmin.ts'),
    'utf8'
  );

  // Frontend initializes Firestore on the (default) database via getFirestore(app)
  assert.equal(/getFirestore\(\s*app\s*\)/.test(clientFirebaseSource), true);
  assert.equal(/getFirestore\(\s*app\s*,/.test(clientFirebaseSource), false);
  assert.equal(clientFirebaseSource.includes("FIRESTORE_DATABASE_ID = '(default)'"), true);

  // Backend initializes Firestore on the (default) database via getFirestore(adminApp)
  assert.equal(/getFirestore\(\s*adminApp\s*\)/.test(adminFirebaseSource), true);
  assert.equal(/getFirestore\(\s*adminApp\s*,/.test(adminFirebaseSource), false);

  const clientModule = await import('../src/lib/firebase');
  assert.equal(clientModule.FIREBASE_PROJECT_ID, EXPECTED_PROJECT_ID);
  assert.equal(clientModule.FIRESTORE_DATABASE_ID, EXPECTED_DATABASE_ID);

  const adminModule = await import('../src/server/firebaseAdmin');
  assert.equal(adminModule.SERVER_FIREBASE_PROJECT_ID, EXPECTED_PROJECT_ID);
  assert.equal(adminModule.SERVER_FIRESTORE_DATABASE_ID, EXPECTED_DATABASE_ID);
  assert.equal(adminModule.adminDb.databaseId, EXPECTED_DATABASE_ID);
});

test('parseAndValidateServiceAccountJson validates service account JSON, normalizes escaped newlines, and rejects invalid formats or mismatched project IDs', async () => {
  const { parseAndValidateServiceAccountJson } = await import('../src/server/firebaseAdmin');

  const validJson = JSON.stringify({
    type: 'service_account',
    project_id: 'chenab-media-in',
    client_email: 'firebase-adminsdk@chenab-media-in.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC...\\n-----END PRIVATE KEY-----\\n',
  });

  const res = parseAndValidateServiceAccountJson(validJson, 'chenab-media-in');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.serviceAccount.project_id, 'chenab-media-in');
    assert.equal(res.serviceAccount.client_email, 'firebase-adminsdk@chenab-media-in.iam.gserviceaccount.com');
    assert.equal(res.serviceAccount.private_key.includes('\n'), true);
    assert.equal(res.serviceAccount.private_key.includes('\\n'), false);
  }

  // Mismatched project ID
  const wrongProjectJson = JSON.stringify({
    type: 'service_account',
    project_id: 'other-project',
    client_email: 'bot@other-project.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nkey\n-----END PRIVATE KEY-----',
  });
  const resWrong = parseAndValidateServiceAccountJson(wrongProjectJson, 'chenab-media-in');
  assert.equal(resWrong.ok, false);

  // Malformed JSON
  const resBadJson = parseAndValidateServiceAccountJson('not-json', 'chenab-media-in');
  assert.equal(resBadJson.ok, false);

  // Empty
  const resEmpty = parseAndValidateServiceAccountJson('', 'chenab-media-in');
  assert.equal(resEmpty.ok, false);
});

