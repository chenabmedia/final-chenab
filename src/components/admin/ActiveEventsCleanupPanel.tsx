import { useCallback, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import {
  applyActiveEventsCleanupApi,
  previewActiveEventsCleanupApi,
  type ActiveEventsCleanupPlan,
  type ActiveEventsCleanupResult,
  type CleanupActionKind,
} from '../../lib/adminApi';
import type { ShowDependentRecordsSummary } from '../../lib/cmsShowHelpers';

interface ActiveEventsCleanupPanelProps {
  getToken: () => Promise<string | null>;
  onCleanupApplied: (result: ActiveEventsCleanupResult) => Promise<void> | void;
}

const ACTION_BADGE_CLASS: Record<CleanupActionKind | 'deleted' | 'archived' | 'skipped', string> = {
  delete: 'border-[#555555] bg-[#1A1A1A] text-[#F5F5F5]',
  deleted: 'border-[#555555] bg-[#1A1A1A] text-[#F5F5F5]',
  archive: 'border-[#3A3A3A] bg-[#F5F5F5] text-[#0A0A0A]',
  archived: 'border-[#3A3A3A] bg-[#F5F5F5] text-[#0A0A0A]',
  skip: 'border-[#262626] bg-[#0D0D0D] text-[#777777]',
  skipped: 'border-[#262626] bg-[#0D0D0D] text-[#777777]',
};

function DependencyCounts({ deps }: { deps: ShowDependentRecordsSummary }) {
  const items = [
    { label: 'Orders', count: deps.ticketOrders },
    { label: 'Payments', count: deps.paymentTransactions },
    { label: 'Tickets', count: deps.issuedTickets },
    { label: 'Refunds', count: deps.refunds },
    { label: 'Check-ins', count: deps.checkIns },
  ];

  return (
    <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
      {items.map((item) => (
        <div
          key={item.label}
          className={`rounded-md border px-2 py-1.5 ${
            item.count > 0
              ? 'border-[#3D3D3D] bg-[#161616] text-[#F5F5F5]'
              : 'border-[#1E1E1E] bg-[#0B0B0B] text-[#666666]'
          }`}
        >
          <p className="font-mono text-[9px] tracking-[0.08em] uppercase">{item.label}</p>
          <p className="mt-0.5 font-mono text-xs font-semibold">{item.count}</p>
        </div>
      ))}
    </div>
  );
}

export function ActiveEventsCleanupPanel({
  getToken,
  onCleanupApplied,
}: ActiveEventsCleanupPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [applying, setApplying] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [plan, setPlan] = useState<ActiveEventsCleanupPlan | null>(null);
  const [result, setResult] = useState<ActiveEventsCleanupResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = useCallback(
    async (draftFlag: boolean) => {
      setLoadingPreview(true);
      setError(null);
      setConfirmed(false);
      setResult(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        const nextPlan = await previewActiveEventsCleanupApi(token, {
          includeDrafts: draftFlag,
        });
        setPlan(nextPlan);
      } catch (err) {
        setPlan(null);
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load cleanup preview from the backend.'
        );
      } finally {
        setLoadingPreview(false);
      }
    },
    [getToken]
  );

  const handleOpen = () => {
    setIsOpen(true);
    void loadPreview(includeDrafts);
  };

  const handleClose = () => {
    if (applying) return;
    setIsOpen(false);
    setConfirmed(false);
    setError(null);
  };

  const handleToggleDrafts = (checked: boolean) => {
    setIncludeDrafts(checked);
    setConfirmed(false);
    void loadPreview(checked);
  };

  const handleApply = async () => {
    if (!plan || !confirmed || applying) return;
    setApplying(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const applied = await applyActiveEventsCleanupApi(token, {
        includeDrafts: plan.includeDrafts,
        projectId: plan.projectId,
        confirmed: true,
      });
      setResult(applied);
      setConfirmed(false);
      await onCleanupApplied(applied);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to execute active events & shows cleanup.'
      );
    } finally {
      setApplying(false);
    }
  };

  const totalActions = plan
    ? plan.counts.showToDelete +
      plan.counts.showToArchive +
      plan.counts.eventsToDelete +
      plan.counts.eventsToArchive
    : 0;

  if (!isOpen) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-[#242424] bg-[#0C0C0C] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase">
            Bulk Lifecycle Action
          </p>
          <p className="text-xs text-[#CCCCCC]">
            Preview all active events &amp; shows, check ticket/payment history, then safely archive or delete in one step.
          </p>
        </div>
        <button
          type="button"
          onClick={handleOpen}
          className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-lg border border-[#383838] bg-[#141414] px-4 py-2 text-xs font-semibold tracking-[0.08em] text-[#F5F5F5] uppercase transition-colors hover:border-[#F5F5F5] hover:bg-[#1E1E1E]"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Remove All Active Events &amp; Shows</span>
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="Remove All Active Events and Shows"
      className="space-y-5 rounded-xl border border-[#3A3A3A] bg-[#0B0B0B] p-4 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3 border-b border-[#1F1F1F] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
            <h2 className="font-display text-lg font-medium text-[#F5F5F5]">
              Remove All Active Events &amp; Shows
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-[#999999]">
            Server-side Firebase Admin operation. Shows and events with ticket or payment history are archived and unpublished; only records with zero dependencies are permanently deleted.
          </p>
        </div>
        <button
          type="button"
          disabled={applying}
          onClick={handleClose}
          aria-label="Close cleanup panel"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#2A2A2A] bg-[#111111] text-[#BBBBBB] hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[#555555] bg-[#181818] px-4 py-3 text-xs leading-relaxed text-[#F5F5F5]"
        >
          {error}
        </div>
      ) : null}

      {result ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-[#3D3D3D] bg-[#121212] p-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
              <p className="font-mono text-[11px] font-semibold tracking-[0.12em] text-[#F5F5F5] uppercase">
                Cleanup Completion Report
              </p>
            </div>
            <p className="mt-1.5 font-mono text-[10px] text-[#999999]">
              Project: {result.projectId} · Database: {result.databaseId} ·{' '}
              {new Date(result.executedAt).toLocaleString()}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-[#2A2A2A] bg-[#0B0B0B] p-3">
                <p className="font-mono text-[9px] text-[#888888] uppercase">Deleted</p>
                <p className="mt-1 font-display text-2xl font-medium text-[#F5F5F5]">
                  {result.summary.deleted}
                </p>
              </div>
              <div className="rounded-lg border border-[#2A2A2A] bg-[#0B0B0B] p-3">
                <p className="font-mono text-[9px] text-[#888888] uppercase">Archived</p>
                <p className="mt-1 font-display text-2xl font-medium text-[#F5F5F5]">
                  {result.summary.archived}
                </p>
              </div>
              <div className="rounded-lg border border-[#2A2A2A] bg-[#0B0B0B] p-3">
                <p className="font-mono text-[9px] text-[#888888] uppercase">Skipped</p>
                <p className="mt-1 font-display text-2xl font-medium text-[#AAAAAA]">
                  {result.summary.skipped}
                </p>
              </div>
              <div className="rounded-lg border border-[#2A2A2A] bg-[#0B0B0B] p-3">
                <p className="font-mono text-[9px] text-[#888888] uppercase">Records Preserved</p>
                <p className="mt-1 font-display text-2xl font-medium text-[#F5F5F5]">
                  {result.summary.ordersPreserved +
                    result.summary.paymentsPreserved +
                    result.summary.issuedTicketsPreserved +
                    result.summary.refundsPreserved +
                    result.summary.checkInsPreserved}
                </p>
              </div>
            </div>
            <p className="mt-3 text-[11px] text-[#999999]">
              Orders preserved: {result.summary.ordersPreserved} · Payments:{' '}
              {result.summary.paymentsPreserved} · Tickets:{' '}
              {result.summary.issuedTicketsPreserved} · Refunds:{' '}
              {result.summary.refundsPreserved} · Check-ins:{' '}
              {result.summary.checkInsPreserved}
            </p>
          </div>

          <div className="space-y-2">
            <p className="font-mono text-[10px] tracking-[0.12em] text-[#999999] uppercase">
              Affected Records ({result.executed.length})
            </p>
            {result.executed.length === 0 ? (
              <p className="rounded-lg border border-[#202020] bg-[#0E0E0E] p-4 text-xs text-[#AAAAAA]">
                No active events or shows required changes. Everything is already clean or archived.
              </p>
            ) : (
              result.executed.map((item) => (
                <div
                  key={`${item.target}-${item.id}`}
                  className="rounded-lg border border-[#242424] bg-[#0E0E0E] p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-display text-sm font-medium text-[#F5F5F5]">
                        {item.title}
                      </p>
                      <p className="mt-0.5 break-all font-mono text-[10px] text-[#888888]">
                        {item.target === 'ticketedEvent' ? 'Featured Show' : 'Event'} · ID: {item.id}
                      </p>
                    </div>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${ACTION_BADGE_CLASS[item.action]}`}
                    >
                      {item.action}
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-[10px] text-[#AAAAAA]">
                    Status: {item.previousStatus} → {item.finalStatus}
                  </p>
                  {item.reason ? (
                    <p className="mt-1 text-xs text-[#999999]">{item.reason}</p>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <div className="flex flex-wrap gap-2 border-t border-[#1F1F1F] pt-4">
            <button
              type="button"
              onClick={() => void loadPreview(includeDrafts)}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-[#2F2F2F] bg-[#121212] px-4 py-2 font-mono text-[11px] uppercase text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run New Preview</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[42px] rounded-lg bg-[#F5F5F5] px-5 py-2 font-mono text-[11px] font-semibold uppercase text-[#0A0A0A]"
            >
              Close Report
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-lg border border-[#222222] bg-[#0F0F0F] p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex min-h-[36px] cursor-pointer items-center gap-2.5 text-xs text-[#DDDDDD]">
              <input
                type="checkbox"
                checked={includeDrafts}
                disabled={loadingPreview || applying}
                onChange={(e) => handleToggleDrafts(e.target.checked)}
                className="h-4 w-4 rounded border-[#444444] bg-[#0A0A0A] accent-[#F5F5F5]"
              />
              <span>Include draft events (non-archived)</span>
            </label>
            <button
              type="button"
              disabled={loadingPreview || applying}
              onClick={() => void loadPreview(includeDrafts)}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[#2E2E2E] bg-[#141414] px-3.5 py-1.5 font-mono text-[10px] uppercase text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${loadingPreview ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{loadingPreview ? 'Scanning...' : 'Refresh Preview'}</span>
            </button>
          </div>

          {loadingPreview && !plan ? (
            <div className="rounded-lg border border-[#222222] bg-[#0E0E0E] p-8 text-center">
              <p className="font-mono text-xs text-[#AAAAAA]">
                Inspecting live events, shows, ticket orders, payments, issued tickets, refunds, and check-ins...
              </p>
            </div>
          ) : plan ? (
            <>
              <div className="rounded-lg border border-[#242424] bg-[#0E0E0E] p-3.5 font-mono text-[10px] text-[#999999]">
                Target: <span className="text-[#F5F5F5]">{plan.projectId}</span> · Database:{' '}
                <span className="text-[#F5F5F5]">{plan.databaseId}</span> · Previewed:{' '}
                {new Date(plan.generatedAt).toLocaleString()}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-[#2A2A2A] bg-[#101010] p-3">
                  <p className="font-mono text-[9px] text-[#888888] uppercase">Will Delete</p>
                  <p className="mt-1 font-display text-2xl font-medium text-[#F5F5F5]">
                    {plan.counts.showToDelete + plan.counts.eventsToDelete}
                  </p>
                </div>
                <div className="rounded-lg border border-[#2A2A2A] bg-[#101010] p-3">
                  <p className="font-mono text-[9px] text-[#888888] uppercase">Will Archive</p>
                  <p className="mt-1 font-display text-2xl font-medium text-[#F5F5F5]">
                    {plan.counts.showToArchive + plan.counts.eventsToArchive}
                  </p>
                </div>
                <div className="rounded-lg border border-[#2A2A2A] bg-[#101010] p-3">
                  <p className="font-mono text-[9px] text-[#888888] uppercase">Will Skip</p>
                  <p className="mt-1 font-display text-2xl font-medium text-[#999999]">
                    {plan.counts.eventsSkipped}
                  </p>
                </div>
                <div className="rounded-lg border border-[#2A2A2A] bg-[#101010] p-3">
                  <p className="font-mono text-[9px] text-[#888888] uppercase">Linked Records</p>
                  <p className="mt-1 font-display text-2xl font-medium text-[#F5F5F5]">
                    {plan.counts.totalOrdersAffected +
                      plan.counts.totalPaymentsAffected +
                      plan.counts.totalIssuedTicketsAffected +
                      plan.counts.totalRefundsAffected +
                      plan.counts.totalCheckInsAffected}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                <p className="font-mono text-[10px] tracking-[0.12em] text-[#999999] uppercase">
                  Preview Details (Read-Only)
                </p>

                {plan.ticketedShow ? (
                  <div className="rounded-lg border border-[#2E2E2E] bg-[#111111] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-display text-base font-medium text-[#F5F5F5]">
                          {plan.ticketedShow.title}
                        </p>
                        <p className="mt-0.5 break-all font-mono text-[10px] text-[#888888]">
                          Featured Show · IDs: {plan.ticketedShow.showIds.join(', ') || 'none'}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-[#777777]">
                          Draft: {plan.ticketedShow.draftStatus ?? 'none'} · Published:{' '}
                          {plan.ticketedShow.publishedStatus ?? 'none'}
                        </p>
                      </div>
                      <span
                        className={`rounded-md border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${ACTION_BADGE_CLASS[plan.ticketedShow.action]}`}
                      >
                        {plan.ticketedShow.action === 'archive' ? 'Archive Show' : 'Delete Show'}
                      </span>
                    </div>
                    <DependencyCounts deps={plan.ticketedShow.dependencies} />
                    <p className="mt-2.5 text-xs text-[#AAAAAA]">{plan.ticketedShow.reason}</p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-[#202020] bg-[#0D0D0D] p-3.5 text-xs text-[#888888]">
                    Featured Ticketed Show: no active show found.
                  </div>
                )}

                {plan.events.length === 0 ? (
                  <div className="rounded-lg border border-[#202020] bg-[#0D0D0D] p-3.5 text-xs text-[#888888]">
                    Events collection: 0 documents found.
                  </div>
                ) : (
                  plan.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-[#242424] bg-[#0E0E0E] p-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-medium text-[#F5F5F5]">
                            {ev.title}
                          </p>
                          <p className="mt-0.5 break-all font-mono text-[10px] text-[#888888]">
                            Event · ID: {ev.id} · Visibility: {ev.publishStatus}
                            {ev.status ? ` (${ev.status})` : ''}
                          </p>
                        </div>
                        <span
                          className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${ACTION_BADGE_CLASS[ev.action]}`}
                        >
                          {ev.action === 'archive'
                            ? 'Archive & Unpublish'
                            : ev.action === 'delete'
                              ? 'Delete'
                              : 'Skip'}
                        </span>
                      </div>
                      {ev.action !== 'skip' ? <DependencyCounts deps={ev.dependencies} /> : null}
                      <p className="mt-2 text-xs text-[#999999]">{ev.reason}</p>
                    </div>
                  ))
                )}
              </div>

              {totalActions === 0 ? (
                <div className="rounded-lg border border-[#262626] bg-[#101010] px-4 py-3 text-xs text-[#CCCCCC]">
                  No active events or shows need removal. All existing records are already archived or empty.
                </div>
              ) : (
                <div className="space-y-4 rounded-lg border border-[#333333] bg-[#111111] p-4">
                  <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[#E5E5E5]">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={applying}
                      onChange={(e) => setConfirmed(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#555555] bg-[#0A0A0A] accent-[#F5F5F5]"
                    />
                    <span>
                      I have reviewed this preview for{' '}
                      <strong className="font-mono text-[#F5F5F5]">{plan.projectId}</strong> and
                      confirm removing all active events &amp; shows. All orders, payments, issued
                      tickets, refunds, check-ins, and audit logs will be preserved.
                    </span>
                  </label>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                    <button
                      type="button"
                      disabled={applying}
                      onClick={handleClose}
                      className="min-h-[44px] rounded-lg border border-[#2E2E2E] px-5 py-2 font-mono text-[11px] uppercase text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!confirmed || applying || loadingPreview}
                      onClick={() => void handleApply()}
                      className="min-h-[44px] rounded-lg bg-[#F5F5F5] px-5 py-2 font-mono text-[11px] font-semibold tracking-[0.08em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {applying ? 'Applying Cleanup...' : 'Confirm & Apply Cleanup'}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
