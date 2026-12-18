import type { AdminAccount, AdminRole } from '../types/media';

export const BOOTSTRAPPED_SUPER_ADMIN_EMAIL = 'shahtohid722@gmail.com';
export const SOLE_SUPER_ADMIN_EMAIL = BOOTSTRAPPED_SUPER_ADMIN_EMAIL;
export const SOLE_SUPER_ADMIN_UID = 'fiXJZKa3MoZ4hnB6dEXTUWcOyM43';

export function isPrimaryOwnerEmail(email: string | undefined | null): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === SOLE_SUPER_ADMIN_EMAIL;
}

export function isPrimaryOwnerUid(uid: string | undefined | null): boolean {
  return typeof uid === 'string' && uid.trim() === SOLE_SUPER_ADMIN_UID;
}


export interface AdminMutationCheckInput {
  actorUid: string;
  actorEmail: string;
  actorRole: AdminRole;
  targetUid: string;
  targetEmail: string;
  nextRole?: AdminRole;
  nextActive?: boolean;
  action: 'upsert' | 'delete';
  existingAdmins: Pick<AdminAccount, 'uid' | 'email' | 'role' | 'active'>[];
  /**
   * Retained only for backward compatibility with existing call signatures.
   * Non-owner values are ignored so environment overrides cannot alter primary ownership.
   */
  bootstrappedEmail?: string;
}

export interface AdminMutationCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Enforces strict RBAC & sole super_admin ownership invariants on the trusted backend:
 * 1. Only the verified primary owner (shahtohid722@gmail.com) holding super_admin may mutate admin accounts.
 * 2. No other account can be created as or promoted to super_admin; other users may hold admin or editor roles only.
 * 3. The primary owner's identity (UID, email, super_admin role, active state) is immutable
 *    and cannot be modified, demoted, suspended, replaced, or deleted.
 * 4. No duplicate admin record may claim the primary owner's email under a different UID,
 *    and an existing admin's bound email address cannot be reassigned.
 * 5. No caller can override the primary owner identity via bootstrappedEmail/env inputs.
 */
export function validateAdminAccountMutation(
  input: AdminMutationCheckInput
): AdminMutationCheckResult {
  const ownerEmail = SOLE_SUPER_ADMIN_EMAIL;
  const actorEmail = input.actorEmail.trim().toLowerCase();

  if (input.actorRole !== 'super_admin' || actorEmail !== ownerEmail) {
    return {
      allowed: false,
      reason:
        'Only the designated primary owner super_admin account can create, update, or remove administrator accounts.',
    };
  }

  const existingTarget = input.existingAdmins.find((a) => a.uid === input.targetUid);
  const existingTargetEmail = existingTarget?.email.trim().toLowerCase();
  const incomingEmail = input.targetEmail.trim().toLowerCase();
  const effectiveTargetEmail = existingTargetEmail ?? incomingEmail;
  const isSelf = input.targetUid === input.actorUid;
  const isTargetOwner =
    effectiveTargetEmail === ownerEmail || incomingEmail === ownerEmail;

  if (input.action === 'delete') {
    if (isSelf) {
      return {
        allowed: false,
        reason: 'You cannot delete your own administrator account.',
      };
    }
    if (isTargetOwner) {
      return {
        allowed: false,
        reason: 'The primary owner super_admin account is protected from deletion.',
      };
    }
    return { allowed: true };
  }

  // action === 'upsert'
  const nextRole = input.nextRole ?? 'editor';
  const nextActive = input.nextActive !== false;

  if (existingTargetEmail && incomingEmail && incomingEmail !== existingTargetEmail) {
    return {
      allowed: false,
      reason: 'An administrator account email cannot be changed after creation.',
    };
  }

  if (
    incomingEmail === ownerEmail &&
    input.existingAdmins.some(
      (a) => a.email.trim().toLowerCase() === ownerEmail && a.uid !== input.targetUid
    )
  ) {
    return {
      allowed: false,
      reason: 'The primary owner identity is already bound to its verified Firebase UID.',
    };
  }

  if (isSelf && (nextRole !== 'super_admin' || !nextActive)) {
    return {
      allowed: false,
      reason: 'You cannot demote or suspend the primary owner super_admin account.',
    };
  }

  if (isTargetOwner && (nextRole !== 'super_admin' || !nextActive)) {
    return {
      allowed: false,
      reason: 'The primary owner super_admin account cannot be demoted or suspended.',
    };
  }

  if (!isTargetOwner && nextRole === 'super_admin') {
    return {
      allowed: false,
      reason:
        'Only the designated primary owner account may hold the super_admin role. Assign admin or editor instead.',
    };
  }

  return { allowed: true };
}

