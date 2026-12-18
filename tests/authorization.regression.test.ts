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
          uid: 'original-super-admin-uid-01',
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
          assert.equal(uid, 'original-super-admin-uid-01');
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
    assert.equal(result.actor.uid, 'original-super-admin-uid-01');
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
