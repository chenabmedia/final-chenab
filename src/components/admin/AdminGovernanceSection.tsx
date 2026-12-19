import React, { useMemo, useState } from 'react';
import { ExternalLink, Search, Shield, Trash2, UserPlus } from 'lucide-react';
import {
  bootstrapSuperAdminAccount,
  removeAdminAccount,
  reviewDemoSubmission,
  saveAdminAccount,
} from '../../lib/adminApi';
import { BOOTSTRAPPED_SUPER_ADMIN_EMAIL } from '../../lib/adminRbac';
import { FIREBASE_PROJECT_ID } from '../../lib/firebase';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type {
  AdminAccount,
  AdminRole,
  AuditLogEntry,
  DemoReviewStatus,
  DemoSubmissionEntry,
} from '../../types/media';

export type GovernanceTab = 'demos' | 'admins' | 'audit';

interface AdminGovernanceSectionProps {
  tab: GovernanceTab;
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  demoSubmissions: DemoSubmissionEntry[];
  admins: AdminAccount[];
  auditLogs: AuditLogEntry[];
  onRefreshWorkspace: () => Promise<void>;
}

const DEMO_STATUSES: DemoReviewStatus[] = ['new', 'reviewing', 'shortlisted', 'archived'];

export function AdminGovernanceSection({
  tab,
  getToken,
  actor,
  demoSubmissions,
  admins,
  auditLogs,
  onRefreshWorkspace,
}: AdminGovernanceSectionProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | DemoReviewStatus>('all');
  const [demoSearch, setDemoSearch] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [notifyArtistEmail, setNotifyArtistEmail] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Admin account form (Super Admin only)
  const [newUid, setNewUid] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRole, setNewRole] = useState<AdminRole>('editor');
  const [savingAdmin, setSavingAdmin] = useState(false);

  const filteredDemos = useMemo(() => {
    const q = demoSearch.trim().toLowerCase();
    return demoSubmissions.filter((item) => {
      if (statusFilter !== 'all' && item.reviewStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        item.artistName.toLowerCase().includes(q) ||
        item.projectTitle.toLowerCase().includes(q) ||
        item.referenceId.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.genreOrStyle.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q)
      );
    });
  }, [demoSubmissions, statusFilter, demoSearch]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (entry) =>
        entry.action.toLowerCase().includes(q) ||
        entry.actorEmail.toLowerCase().includes(q) ||
        String(entry.actorRole).toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.resourceType.toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const handleUpdateDemo = async (item: DemoSubmissionEntry, nextStatus: DemoReviewStatus) => {
    setBusyId(item.id);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const notes = draftNotes[item.id] ?? item.reviewerNotes ?? '';
      const sendEmail =
        notifyArtistEmail[item.id] === true &&
        (nextStatus === 'shortlisted' || nextStatus === 'archived');
      const updateRes = await reviewDemoSubmission(token, actor, {
        id: item.id,
        reviewStatus: nextStatus,
        reviewerNotes: notes,
        sendEmail,
      });
      await onRefreshWorkspace();
      const emailSuffix = sendEmail
        ? updateRes.emailSent
          ? ' Artist email sent.'
          : ` Email not sent${updateRes.emailReason ? ` (${updateRes.emailReason})` : ''}.`
        : '';
      setNotice(`Updated ${item.referenceId} to "${nextStatus}".${emailSuffix}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update demo submission.');
    } finally {
      setBusyId(null);
    }
  };

  const canManageAdmins =
    actor.role === 'super_admin' &&
    actor.email.trim().toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL;

  const handleAddOrUpdateAdmin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManageAdmins) return;
    setSavingAdmin(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await saveAdminAccount(token, actor, {
        uid: newUid.trim(),
        email: newEmail.trim().toLowerCase(),
        displayName: newDisplayName.trim() || newEmail.trim(),
        role: newRole === 'admin' ? 'admin' : 'editor',
        active: true,
      });
      setNewUid('');
      setNewEmail('');
      setNewDisplayName('');
      setNewRole('editor');
      await onRefreshWorkspace();
      setNotice('Administrator account saved to Firestore.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save administrator account.');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleToggleAdminActive = async (account: AdminAccount) => {
    if (!canManageAdmins) return;
    setBusyId(account.uid);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await saveAdminAccount(token, actor, {
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        active: !account.active,
      });
      await onRefreshWorkspace();
      setNotice(
        `${account.email} is now ${!account.active ? 'active' : 'deactivated'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update administrator status.');
    } finally {
      setBusyId(null);
    }
  };

  const [bootstrapping, setBootstrapping] = useState(false);

  const handleBootstrapSelf = async () => {
    if (actor.email.trim().toLowerCase() !== BOOTSTRAPPED_SUPER_ADMIN_EMAIL) return;
    setBootstrapping(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const result = await bootstrapSuperAdminAccount(token, actor);
      await onRefreshWorkspace();
      setNotice(
        result.status === 'created'
          ? `Created protected super_admin document in Firestore for ${result.email}.`
          : `Verified existing super_admin document for ${result.email}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Super admin bootstrap failed.');
    } finally {
      setBootstrapping(false);
    }
  };

  const handleRemoveAdmin = async (account: AdminAccount) => {
    if (
      !canManageAdmins ||
      account.uid === actor.uid ||
      account.email.toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL
    ) {
      return;
    }
    setBusyId(account.uid);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await removeAdminAccount(token, actor, account.uid);
      await onRefreshWorkspace();
      setNotice(`Removed administrator access for ${account.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove administrator.');
    } finally {
      setBusyId(null);
    }
  };

  if (tab === 'demos') {
    return (
      <div className="space-y-8">
        <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
              A&amp;R Intake · Firestore demoSubmissions
            </p>
            <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">
              Demo Submissions
            </h1>
            <p className="mt-2 text-sm text-[#999999]">
              Private artist demos submitted via /submit-demo. Accessible exclusively to authorized
              CHENAB administrators.
            </p>
          </div>
          <p className="font-mono text-xs tabular-nums text-[#CCCCCC]">
            {demoSubmissions.length} {demoSubmissions.length === 1 ? 'submission' : 'submissions'}
          </p>
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div role="group" aria-label="Filter demo submissions by status" className="flex flex-wrap gap-1.5">
            {(['all', ...DEMO_STATUSES] as const).map((status) => {
              const active = statusFilter === status;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(status)}
                  className={`min-h-[36px] px-3.5 py-1.5 font-mono text-[11px] tracking-[0.12em] uppercase transition-colors ${
                    active
                      ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                      : 'border border-[#242424] bg-[#0D0D0D] text-[#999999] hover:text-[#F5F5F5]'
                  }`}
                >
                  {status}
                </button>
              );
            })}
          </div>

          <div className="relative sm:w-72">
            <label htmlFor="demos-search" className="sr-only">
              Search demo submissions
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
              aria-hidden="true"
            />
            <input
              id="demos-search"
              type="search"
              value={demoSearch}
              onChange={(e) => setDemoSearch(e.target.value)}
              placeholder="Search artist, title, ref, genre..."
              className="h-10 w-full border border-[#262626] bg-[#0D0D0D] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#666666] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>
        </div>

        {notice ? (
          <p role="status" className="border border-[#2D2D2D] bg-[#111111] px-4 py-3 text-xs text-[#E5E5E5]">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="border border-[#3A3A3A] bg-[#141414] px-4 py-3 text-xs text-[#F5F5F5]">
            {error}
          </p>
        ) : null}

        {filteredDemos.length === 0 ? (
          <div className="border border-[#222222] bg-[#0D0D0D] p-12 text-center">
            <p className="font-display text-base text-[#F5F5F5]">No demo submissions yet.</p>
            <p className="mt-1.5 text-xs text-[#888888]">
              Artists submitting through /submit-demo will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredDemos.map((item) => {
              const notesVal = draftNotes[item.id] ?? item.reviewerNotes ?? '';
              const isBusy = busyId === item.id;
              return (
                <article
                  key={item.id}
                  className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                        {item.referenceId} · {item.submittedAt || item.createdAt} ·{' '}
                        <span className="text-[#F5F5F5]">{item.reviewStatus}</span>
                      </p>
                      <h2 className="mt-1.5 font-display text-xl font-medium text-[#F5F5F5]">
                        {item.projectTitle} — {item.artistName}
                      </h2>
                      <p className="mt-1 text-xs text-[#AAAAAA]">
                        {item.email} · {item.location} · {item.genreOrStyle}
                      </p>
                    </div>
                    <a
                      href={item.streamingLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[38px] items-center gap-2 border border-[#2E2E2E] px-3.5 py-2 font-mono text-[11px] tracking-[0.12em] text-[#F5F5F5] uppercase whitespace-nowrap hover:border-[#F5F5F5]"
                    >
                      <span>Open Stream</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>

                  {item.notes ? (
                    <p className="border-l-2 border-[#2A2A2A] pl-4 text-xs leading-relaxed text-[#CCCCCC]">
                      {item.notes}
                    </p>
                  ) : null}

                  <div className="grid grid-cols-1 gap-4 border-t border-[#1D1D1D] pt-4 lg:grid-cols-12">
                    <div className="lg:col-span-7">
                      <label
                        htmlFor={`demo-notes-${item.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Internal A&amp;R Notes
                      </label>
                      <input
                        id={`demo-notes-${item.id}`}
                        type="text"
                        value={notesVal}
                        onChange={(event) =>
                          setDraftNotes((prev) => ({ ...prev, [item.id]: event.target.value }))
                        }
                        placeholder="Add private listening notes..."
                        className="mt-1.5 h-9 w-full rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                      />
                      <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-[#AAAAAA]">
                        <input
                          type="checkbox"
                          checked={notifyArtistEmail[item.id] === true}
                          onChange={(event) =>
                            setNotifyArtistEmail((prev) => ({
                              ...prev,
                              [item.id]: event.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded border-[#444444] bg-[#0A0A0A] accent-[#F5F5F5]"
                        />
                        <span>Email artist update when selecting Shortlisted or Archived (Decline)</span>
                      </label>
                    </div>
                    <div className="flex flex-wrap items-end gap-2 lg:col-span-5 lg:justify-end">
                      {DEMO_STATUSES.map((status) => (
                        <button
                          key={status}
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleUpdateDemo(item, status)}
                          className={`min-h-[36px] px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] uppercase transition-colors disabled:opacity-50 ${
                            item.reviewStatus === status
                              ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                              : 'border border-[#2E2E2E] text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5]'
                          }`}
                        >
                          {status}
                        </button>
                      ))}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (tab === 'admins') {
    const isSuperAdmin = actor.role === 'super_admin';
    const isPrimaryOwner = actor.email.trim().toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL;
    const ownerDocExists = admins.some((a) => a.uid === actor.uid);

    return (
      <div className="space-y-8">
        <div className="border-b border-[#222222] pb-6">
          <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
            Access Control · Firestore admins
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">
            Administrators &amp; Roles
          </h1>
          <p className="mt-2 text-sm text-[#999999]">
            Public administrator registration and direct client-side role mutations are disabled. All
            role assignments, suspensions, and removals execute exclusively through the trusted
            backend (Firebase Admin SDK), with primary owner immutability and last-Super-Admin
            lockout protections enforced transactionally.
          </p>
        </div>

        {notice ? (
          <p role="status" className="border border-[#2D2D2D] bg-[#111111] px-4 py-3 text-xs text-[#E5E5E5]">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="border border-[#3A3A3A] bg-[#141414] px-4 py-3 text-xs text-[#F5F5F5]">
            {error}
          </p>
        ) : null}

        {isPrimaryOwner && !ownerDocExists ? (
          <div className="flex flex-col gap-4 border border-[#3A3A3A] bg-[#111111] p-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase">
                First-Time Super Admin Bootstrap
              </p>
              <p className="mt-1 text-xs text-[#999999]">
                Your verified owner account ({actor.email}) has no persistent document in{' '}
                <span className="font-mono text-[#F5F5F5]">admins/{actor.uid}</span> yet. Create it
                once (idempotent, non-destructive).
              </p>
            </div>
            <button
              type="button"
              disabled={bootstrapping}
              onClick={() => void handleBootstrapSelf()}
              className="inline-flex min-h-[42px] shrink-0 items-center bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
            >
              {bootstrapping ? 'Bootstrapping...' : 'Bootstrap Super Admin Doc'}
            </button>
          </div>
        ) : null}

        {canManageAdmins ? (
          <form
            onSubmit={handleAddOrUpdateAdmin}
            className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-5"
          >
            <div className="flex items-center gap-2 text-[#F5F5F5]">
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <h2 className="font-display text-lg font-medium">Authorize Administrator</h2>
            </div>
            <p className="text-xs text-[#888888]">
              Obtain the user&apos;s Firebase Authentication UID from Firebase Console (project{' '}
              {FIREBASE_PROJECT_ID} → Authentication → Users) and assign their role below.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="admin-uid"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Firebase Auth UID *
                </label>
                <input
                  id="admin-uid"
                  type="text"
                  required
                  value={newUid}
                  onChange={(event) => setNewUid(event.target.value)}
                  placeholder="e.g. 9xK2..."
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-email"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Google Email *
                </label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                  placeholder="team@chenabmedia.in"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-display-name"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Display Name
                </label>
                <input
                  id="admin-display-name"
                  type="text"
                  value={newDisplayName}
                  onChange={(event) => setNewDisplayName(event.target.value)}
                  placeholder="Label Manager"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-role"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Role
                </label>
                <select
                  id="admin-role"
                  value={newRole}
                  onChange={(event) => setNewRole(event.target.value as AdminRole)}
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                >
                  <option value="editor" className="bg-[#0A0A0A]">
                    editor (Drafts &amp; Uploads)
                  </option>
                  <option value="admin" className="bg-[#0A0A0A]">
                    admin (Publish &amp; Delete Media)
                  </option>
                </select>
                <p className="mt-1 font-mono text-[10px] text-[#777777]">
                  super_admin is locked exclusively to {BOOTSTRAPPED_SUPER_ADMIN_EMAIL}.
                </p>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingAdmin}
              className="inline-flex min-h-[42px] items-center bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
            >
              {savingAdmin ? 'Saving...' : 'Save Administrator'}
            </button>
          </form>
        ) : (
          <div className="border border-[#242424] bg-[#0D0D0D] p-5 text-xs text-[#999999]">
            Signed in with role <span className="font-mono text-[#F5F5F5]">{actor.role}</span>.
            Only the primary owner (<span className="font-mono text-[#F5F5F5]">{BOOTSTRAPPED_SUPER_ADMIN_EMAIL}</span>) can add or
            modify administrator permissions.
          </div>
        )}

        <div className="border border-[#222222] bg-[#0D0D0D] divide-y divide-[#1D1D1D]">
          {admins.length === 0 ? (
            <div className="p-8 text-xs text-[#888888]">
              {actor.role === 'editor'
                ? 'Administrator roster details are restricted to Admin and Super Admin accounts.'
                : 'No administrator documents found in Firestore yet. Run Non-Destructive Migration in Settings to create your initial Super Admin document.'}
            </div>
          ) : (
            admins.map((account) => {
              const isSelf = account.uid === actor.uid;
              const isProtectedOwner =
                account.email.trim().toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL;
              return (
                <div
                  key={account.uid}
                  className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Shield className="h-3.5 w-3.5 text-[#CCCCCC]" aria-hidden="true" />
                      <p className="font-display text-base font-medium text-[#F5F5F5] truncate">
                        {account.displayName || account.email}
                      </p>
                      <span className="border border-[#2E2E2E] px-2 py-0.5 font-mono text-[10px] uppercase text-[#CCCCCC]">
                        {account.role}
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[#888888]">
                        {account.active ? 'Active' : 'Suspended'}
                      </span>
                      {isProtectedOwner ? (
                        <span className="font-mono text-[10px] uppercase text-[#AAAAAA]">
                          · Lockout Protected
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[#888888] truncate">
                      {account.email} · UID: {account.uid}
                    </p>
                  </div>

                  {canManageAdmins && !isSelf && !isProtectedOwner ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === account.uid}
                        onClick={() => handleToggleAdminActive(account)}
                        className="min-h-[36px] border border-[#2E2E2E] px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5] disabled:opacity-50"
                      >
                        {account.active ? 'Suspend' : 'Reactivate'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === account.uid}
                        onClick={() => handleRemoveAdmin(account)}
                        aria-label={`Remove admin ${account.email}`}
                        className="inline-flex min-h-[36px] items-center gap-1 border border-[#2E2E2E] px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] text-[#999999] uppercase hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // Audit Logs tab
  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
            Immutable Governance Log · Firestore auditLogs
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">Audit Logs</h1>
          <p className="mt-2 text-sm text-[#999999]">
            Append-only history of CMS drafts, live publishes, ImageKit uploads, replacements,
            deletions, ticketing, payment updates, and role updates. Audit entries cannot be edited
            or deleted.
          </p>
        </div>
        <div className="flex flex-col items-start gap-3 sm:items-end">
          <p className="font-mono text-xs tabular-nums text-[#CCCCCC]">
            {filteredAuditLogs.length} of {auditLogs.length}{' '}
            {auditLogs.length === 1 ? 'entry' : 'entries'}
          </p>
          <div className="relative w-full sm:w-72">
            <label htmlFor="audit-search" className="sr-only">
              Search audit logs
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
              aria-hidden="true"
            />
            <input
              id="audit-search"
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search action, actor, summary..."
              className="h-10 w-full border border-[#262626] bg-[#0D0D0D] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#666666] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {filteredAuditLogs.length === 0 ? (
        <div className="border border-[#222222] bg-[#0D0D0D] p-12 text-center">
          <p className="font-display text-base text-[#F5F5F5]">
            {auditLogs.length === 0
              ? 'No audit log entries recorded yet.'
              : 'No audit log entries match your search.'}
          </p>
          <p className="mt-1.5 text-xs text-[#888888]">
            {auditLogs.length === 0
              ? 'Actions performed inside the Admin Portal are automatically written here.'
              : 'Clear or refine your search filter.'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Card Layout */}
          <div className="space-y-3 md:hidden">
            {filteredAuditLogs.map((entry) => (
              <article
                key={entry.id}
                className="border border-[#222222] bg-[#0D0D0D] p-4 space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-[#F5F5F5] break-all">
                    {entry.action}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-[#888888]">
                    {entry.createdAt
                      ? new Date(entry.createdAt).toLocaleString('en-IN', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '—'}
                  </span>
                </div>
                <p className="text-[#CCCCCC] leading-relaxed">{entry.summary}</p>
                <p className="font-mono text-[10px] text-[#888888] break-all">
                  {entry.actorEmail} ({entry.actorRole})
                </p>
              </article>
            ))}
          </div>

          {/* Desktop Table Layout */}
          <div className="hidden md:block overflow-x-auto border border-[#222222] bg-[#0D0D0D]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#222222] bg-[#111111] font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C1C1C]">
                {filteredAuditLogs.map((entry) => (
                  <tr key={entry.id} className="align-top">
                    <td className="px-4 py-3 font-mono text-[11px] text-[#888888] whitespace-nowrap">
                      {entry.createdAt
                        ? new Date(entry.createdAt).toLocaleString('en-IN', {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#F5F5F5] whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#AAAAAA] whitespace-nowrap">
                      {entry.actorEmail} ({entry.actorRole})
                    </td>
                    <td className="px-4 py-3 text-[#CCCCCC]">{entry.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
