import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
  isPrimaryOwnerEmail,
  SOLE_SUPER_ADMIN_EMAIL,
  validateAdminAccountMutation,
} from './adminRbac';

const OWNER = {
  uid: 'uid-owner-01',
  email: 'shahtohid722@gmail.com',
  role: 'super_admin' as const,
  active: true,
};

const ROGUE_SUPER = {
  uid: 'uid-rogue-02',
  email: 'coowner@chenabmedia.in',
  role: 'super_admin' as const,
  active: true,
};

const ADMIN_B = {
  uid: 'uid-admin-02',
  email: 'manager@chenabmedia.in',
  role: 'admin' as const,
  active: true,
};

const EDITOR_C = {
  uid: 'uid-editor-03',
  email: 'editor@chenabmedia.in',
  role: 'editor' as const,
  active: true,
};

test('locks sole super_admin ownership constants to shahtohid722@gmail.com', () => {
  assert.equal(SOLE_SUPER_ADMIN_EMAIL, 'shahtohid722@gmail.com');
  assert.equal(BOOTSTRAPPED_SUPER_ADMIN_EMAIL, 'shahtohid722@gmail.com');
  assert.equal(isPrimaryOwnerEmail('Shahtohid722@GMAIL.com '), true);
  assert.equal(isPrimaryOwnerEmail('admin@chenabmedia.in'), false);
});

test('blocks non-owner accounts (including rogue super_admin or editor) from mutating admin roles', () => {
  const editorEscalation = validateAdminAccountMutation({
    actorUid: EDITOR_C.uid,
    actorEmail: EDITOR_C.email,
    actorRole: 'editor',
    targetUid: EDITOR_C.uid,
    targetEmail: EDITOR_C.email,
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER, EDITOR_C],
  });
  assert.equal(editorEscalation.allowed, false);
  assert.match(editorEscalation.reason ?? '', /primary owner/i);

  const rogueActorResult = validateAdminAccountMutation({
    actorUid: ROGUE_SUPER.uid,
    actorEmail: ROGUE_SUPER.email,
    actorRole: 'super_admin',
    targetUid: EDITOR_C.uid,
    targetEmail: EDITOR_C.email,
    nextRole: 'admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER, ROGUE_SUPER, EDITOR_C],
    bootstrappedEmail: ROGUE_SUPER.email, // must be ignored
  });
  assert.equal(rogueActorResult.allowed, false);
  assert.match(rogueActorResult.reason ?? '', /primary owner/i);
});

test('prevents anyone from assigning super_admin to another account or overriding owner via bootstrappedEmail', () => {
  const promoteAdmin = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: ADMIN_B.uid,
    targetEmail: ADMIN_B.email,
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER, ADMIN_B],
  });
  assert.equal(promoteAdmin.allowed, false);
  assert.match(promoteAdmin.reason ?? '', /super_admin role/i);

  const createSecondSuper = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: 'uid-new-super',
    targetEmail: 'second@chenabmedia.in',
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER],
    bootstrappedEmail: 'second@chenabmedia.in',
  });
  assert.equal(createSecondSuper.allowed, false);
});

test('prevents demoting, suspending, changing email, or deleting the sole primary owner', () => {
  const selfDemoteOwner = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: OWNER.uid,
    targetEmail: OWNER.email,
    nextRole: 'admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER],
  });
  assert.equal(selfDemoteOwner.allowed, false);
  assert.match(selfDemoteOwner.reason ?? '', /primary owner/i);

  const selfSuspendOwner = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: OWNER.uid,
    targetEmail: OWNER.email,
    nextRole: 'super_admin',
    nextActive: false,
    action: 'upsert',
    existingAdmins: [OWNER],
  });
  assert.equal(selfSuspendOwner.allowed, false);

  const deleteOwner = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: OWNER.uid,
    targetEmail: OWNER.email,
    action: 'delete',
    existingAdmins: [OWNER],
  });
  assert.equal(deleteOwner.allowed, false);

  const changeOwnerEmail = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: OWNER.uid,
    targetEmail: 'attacker@evil.com',
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER],
  });
  assert.equal(changeOwnerEmail.allowed, false);
  assert.match(changeOwnerEmail.reason ?? '', /email cannot be changed/i);

  const duplicateOwnerEmailUid = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: 'uid-spoof-999',
    targetEmail: OWNER.email,
    nextRole: 'admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER],
  });
  assert.equal(duplicateOwnerEmailUid.allowed, false);
});

test('allows sole primary owner to assign admin or editor roles and remove team members', () => {
  const addAdmin = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: 'uid-new-04',
    targetEmail: 'manager@chenabmedia.in',
    nextRole: 'admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER],
  });
  assert.equal(addAdmin.allowed, true);

  const addEditor = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: EDITOR_C.uid,
    targetEmail: EDITOR_C.email,
    nextRole: 'editor',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [OWNER],
  });
  assert.equal(addEditor.allowed, true);

  const removeEditor = validateAdminAccountMutation({
    actorUid: OWNER.uid,
    actorEmail: OWNER.email,
    actorRole: 'super_admin',
    targetUid: EDITOR_C.uid,
    targetEmail: EDITOR_C.email,
    action: 'delete',
    existingAdmins: [OWNER, EDITOR_C],
  });
  assert.equal(removeEditor.allowed, true);
});
