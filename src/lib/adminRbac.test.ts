import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAdminAccountMutation } from './adminRbac';

const SUPER_ADMIN_A = {
  uid: 'uid-owner-01',
  email: 'shahtohid722@gmail.com',
  role: 'super_admin' as const,
  active: true,
};

const SUPER_ADMIN_B = {
  uid: 'uid-coowner-02',
  email: 'coowner@chenabmedia.in',
  role: 'super_admin' as const,
  active: true,
};

const EDITOR_C = {
  uid: 'uid-editor-03',
  email: 'editor@chenabmedia.in',
  role: 'editor' as const,
  active: true,
};

test('blocks non-super_admin from escalating or modifying admin roles', () => {
  const result = validateAdminAccountMutation({
    actorUid: EDITOR_C.uid,
    actorEmail: EDITOR_C.email,
    actorRole: 'editor',
    targetUid: EDITOR_C.uid,
    targetEmail: EDITOR_C.email,
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A, EDITOR_C],
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason ?? '', /Only a super_admin/i);
});

test('prevents super_admin from demoting or suspending themselves', () => {
  const demote = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_B.uid,
    actorEmail: SUPER_ADMIN_B.email,
    actorRole: 'super_admin',
    targetUid: SUPER_ADMIN_B.uid,
    targetEmail: SUPER_ADMIN_B.email,
    nextRole: 'admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A, SUPER_ADMIN_B],
  });
  assert.equal(demote.allowed, false);
  assert.match(demote.reason ?? '', /cannot demote or suspend your own/i);

  const suspend = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_B.uid,
    actorEmail: SUPER_ADMIN_B.email,
    actorRole: 'super_admin',
    targetUid: SUPER_ADMIN_B.uid,
    targetEmail: SUPER_ADMIN_B.email,
    nextRole: 'super_admin',
    nextActive: false,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A, SUPER_ADMIN_B],
  });
  assert.equal(suspend.allowed, false);
});

test('prevents another super_admin from demoting, suspending, or deleting bootstrapped owner', () => {
  const demoteOwner = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_B.uid,
    actorEmail: SUPER_ADMIN_B.email,
    actorRole: 'super_admin',
    targetUid: SUPER_ADMIN_A.uid,
    targetEmail: SUPER_ADMIN_A.email,
    nextRole: 'editor',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A, SUPER_ADMIN_B],
  });
  assert.equal(demoteOwner.allowed, false);
  assert.match(demoteOwner.reason ?? '', /bootstrapped primary super_admin/i);

  const deleteOwner = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_B.uid,
    actorEmail: SUPER_ADMIN_B.email,
    actorRole: 'super_admin',
    targetUid: SUPER_ADMIN_A.uid,
    targetEmail: SUPER_ADMIN_A.email,
    action: 'delete',
    existingAdmins: [SUPER_ADMIN_A, SUPER_ADMIN_B],
  });
  assert.equal(deleteOwner.allowed, false);
});

test('prevents deleting or demoting the last active super_admin', () => {
  const result = validateAdminAccountMutation({
    actorUid: 'uid-system-check',
    actorEmail: 'other@chenabmedia.in',
    actorRole: 'super_admin',
    targetUid: SUPER_ADMIN_B.uid,
    targetEmail: SUPER_ADMIN_B.email,
    action: 'delete',
    existingAdmins: [SUPER_ADMIN_B, EDITOR_C],
    bootstrappedEmail: 'different@chenabmedia.in',
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason ?? '', /last active super_admin/i);
});

test('allows super_admin to add, update, and remove non-protected team members', () => {
  const addEditor = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_A.uid,
    actorEmail: SUPER_ADMIN_A.email,
    actorRole: 'super_admin',
    targetUid: 'uid-new-04',
    targetEmail: 'manager@chenabmedia.in',
    nextRole: 'admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A],
  });
  assert.equal(addEditor.allowed, true);

  const removeEditor = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_A.uid,
    actorEmail: SUPER_ADMIN_A.email,
    actorRole: 'super_admin',
    targetUid: EDITOR_C.uid,
    targetEmail: EDITOR_C.email,
    action: 'delete',
    existingAdmins: [SUPER_ADMIN_A, EDITOR_C],
  });
  assert.equal(removeEditor.allowed, true);
});

test('keeps primary owner identity immutable against email changes, cross-admin edits, and duplicate UID claims', () => {
  const changeOwnerEmail = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_A.uid,
    actorEmail: SUPER_ADMIN_A.email,
    actorRole: 'super_admin',
    targetUid: SUPER_ADMIN_A.uid,
    targetEmail: 'attacker@evil.com',
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A, SUPER_ADMIN_B],
  });
  assert.equal(changeOwnerEmail.allowed, false);
  assert.match(changeOwnerEmail.reason ?? '', /email cannot be changed/i);

  const crossAdminEditOwner = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_B.uid,
    actorEmail: SUPER_ADMIN_B.email,
    actorRole: 'super_admin',
    targetUid: SUPER_ADMIN_A.uid,
    targetEmail: SUPER_ADMIN_A.email,
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A, SUPER_ADMIN_B],
  });
  assert.equal(crossAdminEditOwner.allowed, false);
  assert.match(crossAdminEditOwner.reason ?? '', /primary owner/i);

  const duplicateOwnerEmailUid = validateAdminAccountMutation({
    actorUid: SUPER_ADMIN_B.uid,
    actorEmail: SUPER_ADMIN_B.email,
    actorRole: 'super_admin',
    targetUid: 'uid-spoof-999',
    targetEmail: SUPER_ADMIN_A.email,
    nextRole: 'super_admin',
    nextActive: true,
    action: 'upsert',
    existingAdmins: [SUPER_ADMIN_A, SUPER_ADMIN_B],
  });
  assert.equal(duplicateOwnerEmailUid.allowed, false);
});

