import type { AdminAccount, AdminRole } from '../types/media';

export const BOOTSTRAPPED_SUPER_ADMIN_EMAIL = 'shahtohid722@gmail.com';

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
  bootstrappedEmail?: string;
}

export interface AdminMutationCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Enforces strict RBAC & anti-lockout invariants on the trusted backend:
 * 1. Only super_admin may mutate admin accounts.
 * 2. The bootstrapped primary owner's identity (UID, email, super_admin role, active state) is immutable
 *    and cannot be modified, demoted, suspended, or deleted by any administrator.
 * 3. No duplicate admin record may claim the primary owner's email under a different UID,
 *    and an existing admin's bound email address cannot be reassigned.
 * 4. No super_admin can demote, suspend, or delete their own account.
 * 5. At least one active super_admin must always remain in the admins registry.
 */
export function validateAdminAccountMutation(
  input: AdminMutationCheckInput
): AdminMutationCheckResult {
  if (input.actorRole !== 'super_admin') {
    return {
      allowed: false,
      reason: 'Only a super_admin can create, update, or remove administrator accounts.',
    };
  }

  const bootstrapEmail = (input.bootstrappedEmail ?? BOOTSTRAPPED_SUPER_ADMIN_EMAIL)
    .trim()
    .toLowerCase();
  const actorEmail = input.actorEmail.trim().toLowerCase();
  const existingTarget = input.existingAdmins.find((a) => a.uid === input.targetUid);
  const existingTargetEmail = existingTarget?.email.trim().toLowerCase();
  const incomingEmail = input.targetEmail.trim().toLowerCase();
  const effectiveTargetEmail = existingTargetEmail ?? incomingEmail;
  const isSelf = input.targetUid === input.actorUid;
  const isTargetBootstrapped =
    Boolean(bootstrapEmail) &&
    (effectiveTargetEmail === bootstrapEmail || incomingEmail === bootstrapEmail);

  if (input.action === 'delete') {
    if (isSelf) {
      return {
        allowed: false,
        reason: 'You cannot delete your own administrator account.',
      };
    }
    if (isTargetBootstrapped) {
      return {
        allowed: false,
        reason: 'The bootstrapped primary super_admin account is protected from deletion.',
      };
    }
    if (existingTarget?.role === 'super_admin' && existingTarget.active) {
      const remainingSuperAdmins = input.existingAdmins.filter(
        (a) => a.uid !== input.targetUid && a.role === 'super_admin' && a.active
      );
      if (remainingSuperAdmins.length === 0) {
        return {
          allowed: false,
          reason: 'Cannot delete the last active super_admin account.',
        };
      }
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
    Boolean(bootstrapEmail) &&
    incomingEmail === bootstrapEmail &&
    input.existingAdmins.some(
      (a) => a.email.trim().toLowerCase() === bootstrapEmail && a.uid !== input.targetUid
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
      reason: 'You cannot demote or suspend your own super_admin account.',
    };
  }

  if (isTargetBootstrapped && (nextRole !== 'super_admin' || !nextActive)) {
    return {
      allowed: false,
      reason:
        'The bootstrapped primary super_admin account cannot be demoted or suspended.',
    };
  }

  if (isTargetBootstrapped && actorEmail !== bootstrapEmail) {
    return {
      allowed: false,
      reason:
        'Only the verified primary owner can initialize their own super_admin record; other admins cannot alter the bootstrapped primary super_admin.',
    };
  }

  if (
    existingTarget?.role === 'super_admin' &&
    existingTarget.active &&
    (nextRole !== 'super_admin' || !nextActive)
  ) {
    const otherActiveSuperAdmins = input.existingAdmins.filter(
      (a) => a.uid !== input.targetUid && a.role === 'super_admin' && a.active
    );
    if (otherActiveSuperAdmins.length === 0) {
      return {
        allowed: false,
        reason: 'Cannot demote or suspend the last active super_admin account.',
      };
    }
  }

  return { allowed: true };
}

