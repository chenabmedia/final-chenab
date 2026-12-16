import { useMemo, useState } from 'react';
import { CreditCard, Search, ShieldCheck } from 'lucide-react';
import { updatePaymentTransactionRecord } from '../../lib/adminApi';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import { getActivePaymentGatewayStatus } from '../../lib/payments/paymentGateway';
import type {
  PaymentReconciliationStatus,
  PaymentTransactionRecord,
  PaymentTransactionStatus,
} from '../../types/media';

interface PaymentManagementSectionProps {
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  paymentTransactions: PaymentTransactionRecord[];
  onRefreshWorkspace: () => Promise<void>;
}

const RECONCILIATION_STATUSES: PaymentReconciliationStatus[] = [
  'unreconciled',
  'matched',
  'mismatch',
  'resolved',
];

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function PaymentManagementSection({
  getToken,
  actor,
  paymentTransactions,
  onRefreshWorkspace,
}: PaymentManagementSectionProps) {
  const canManagePayments = actor.role === 'super_admin' || actor.role === 'admin';
  const gatewayStatus = useMemo(() => getActivePaymentGatewayStatus(), []);

  const [reconFilter, setReconFilter] = useState<'all' | PaymentReconciliationStatus>('all');
  const [search, setSearch] = useState('');
  const [draftRecon, setDraftRecon] = useState<Record<string, PaymentReconciliationStatus>>({});
  const [draftRefundStatus, setDraftRefundStatus] = useState<
    Record<string, '' | 'refund_requested' | 'refunded'>
  >({});
  const [draftRefundRef, setDraftRefundRef] = useState<Record<string, string>>({});
  const [draftRefundReason, setDraftRefundReason] = useState<Record<string, string>>({});
  const [draftRefundNotes, setDraftRefundNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return paymentTransactions.filter((tx) => {
      if (reconFilter !== 'all' && tx.reconciliationStatus !== reconFilter) return false;
      if (!q) return true;
      return (
        tx.orderReferenceId.toLowerCase().includes(q) ||
        tx.providerOrderId.toLowerCase().includes(q) ||
        tx.providerPaymentId.toLowerCase().includes(q) ||
        tx.customerEmail.toLowerCase().includes(q) ||
        (tx.refundReferenceId ?? '').toLowerCase().includes(q)
      );
    });
  }, [paymentTransactions, reconFilter, search]);

  const summary = useMemo(() => {
    const capturedAmountInr = paymentTransactions
      .filter((tx) => tx.status === 'captured')
      .reduce((sum, tx) => sum + (Number(tx.amountInr) || 0), 0);
    const needsAttention = paymentTransactions.filter(
      (tx) => tx.reconciliationStatus === 'unreconciled' || tx.reconciliationStatus === 'mismatch'
    ).length;
    const refundedCount = paymentTransactions.filter(
      (tx) => tx.status === 'refund_requested' || tx.status === 'refunded'
    ).length;
    return {
      total: paymentTransactions.length,
      capturedAmountInr,
      needsAttention,
      refundedCount,
    };
  }, [paymentTransactions]);

  const handleSaveTransaction = async (tx: PaymentTransactionRecord) => {
    if (!canManagePayments) return;
    setBusyId(tx.id);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');

      const nextRecon = draftRecon[tx.id] ?? tx.reconciliationStatus;
      const refundOverride = draftRefundStatus[tx.id] ?? '';
      const nextStatus: Extract<PaymentTransactionStatus, 'refund_requested' | 'refunded'> | undefined =
        refundOverride === 'refund_requested' || refundOverride === 'refunded'
          ? refundOverride
          : undefined;

      await updatePaymentTransactionRecord(token, actor, {
        id: tx.id,
        reconciliationStatus: nextRecon,
        ...(nextStatus ? { status: nextStatus } : {}),
        refundReferenceId: draftRefundRef[tx.id] ?? tx.refundReferenceId ?? '',
        refundReason: draftRefundReason[tx.id] ?? tx.refundReason ?? '',
        refundNotes: draftRefundNotes[tx.id] ?? tx.refundNotes ?? '',
      });
      await onRefreshWorkspace();
      setNotice(`Updated payment ledger entry ${tx.orderReferenceId} (${nextRecon}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update payment transaction.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
            Ledger &amp; Reconciliation · Firestore paymentTransactions
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">
            Payment Management
          </h1>
          <p className="mt-2 text-sm text-[#999999]">
            Monitor payment gateway integration readiness and reconcile recorded payment and refund
            references. No card or UPI credentials are stored or collected here.
          </p>
        </div>
        <p className="shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-[#CCCCCC]">
          {paymentTransactions.length}{' '}
          {paymentTransactions.length === 1 ? 'transaction' : 'transactions'}
        </p>
      </div>

      {/* Read-Only Gateway Status Banner */}
      <div className="border border-[#242424] bg-[#0D0D0D] p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#CCCCCC]" aria-hidden="true" />
            <div>
              <p className="font-mono text-[11px] tracking-[0.14em] text-[#F5F5F5] uppercase">
                Payment Gateway Readiness:{' '}
                {gatewayStatus.configured
                  ? `${gatewayStatus.providerLabel} (Backend Activation Required)`
                  : 'Provider Not Selected / Checkout Disabled'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#999999]">
                {gatewayStatus.message} Refund updates recorded below update Firestore accounting
                status only and do not initiate live gateway API payouts.
              </p>
            </div>
          </div>
          <span className="shrink-0 self-start border border-[#2E2E2E] px-2.5 py-1 font-mono text-[10px] tracking-[0.12em] text-[#CCCCCC] uppercase">
            {gatewayStatus.mode}
          </span>
        </div>
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="border border-[#222222] bg-[#0D0D0D] p-4">
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
            Captured Total
          </p>
          <p className="mt-2 font-display text-2xl font-medium tabular-nums text-[#F5F5F5]">
            {formatInr(summary.capturedAmountInr)}
          </p>
          <p className="mt-1 font-mono text-[11px] text-[#777777]">
            {summary.total} recorded {summary.total === 1 ? 'entry' : 'entries'}
          </p>
        </div>
        <div className="border border-[#222222] bg-[#0D0D0D] p-4">
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
            Unreconciled / Mismatch
          </p>
          <p className="mt-2 font-display text-2xl font-medium tabular-nums text-[#F5F5F5]">
            {summary.needsAttention}
          </p>
        </div>
        <div className="border border-[#222222] bg-[#0D0D0D] p-4">
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
            Refund Tracking
          </p>
          <p className="mt-2 font-display text-2xl font-medium tabular-nums text-[#F5F5F5]">
            {summary.refundedCount}
          </p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="group"
          aria-label="Filter payments by reconciliation status"
          className="flex flex-wrap gap-1.5"
        >
          {(['all', ...RECONCILIATION_STATUSES] as const).map((status) => {
            const active = reconFilter === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                onClick={() => setReconFilter(status)}
                className={`min-h-[36px] px-3 py-1.5 font-mono text-[11px] tracking-[0.12em] uppercase transition-colors ${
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
          <label htmlFor="payments-search" className="sr-only">
            Search payment transactions
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
            aria-hidden="true"
          />
          <input
            id="payments-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order ref, provider ID, email..."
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

      {!canManagePayments && paymentTransactions.length > 0 ? (
        <p className="border border-[#242424] bg-[#0D0D0D] px-4 py-3 text-xs text-[#999999]">
          Signed in as <span className="font-mono text-[#F5F5F5]">{actor.role}</span>. Viewing
          ledger read-only; <span className="font-mono text-[#F5F5F5]">admin</span> or{' '}
          <span className="font-mono text-[#F5F5F5]">super_admin</span> role is required to update
          reconciliation or refund tracking.
        </p>
      ) : null}

      {filteredTransactions.length === 0 ? (
        <div className="border border-[#222222] bg-[#0D0D0D] p-12 text-center">
          <CreditCard className="mx-auto h-5 w-5 text-[#777777]" aria-hidden="true" />
          <p className="mt-3 font-display text-base text-[#F5F5F5]">
            {paymentTransactions.length === 0
              ? 'No payment transactions recorded yet.'
              : 'No payment transactions match your filters.'}
          </p>
          <p className="mt-1.5 text-xs text-[#888888]">
            {paymentTransactions.length === 0
              ? 'Transactions appear here once live checkout is activated and payment records exist in Firestore.'
              : 'Reset your reconciliation filter or search query.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredTransactions.map((tx) => {
            const currentRecon = draftRecon[tx.id] ?? tx.reconciliationStatus;
            const currentRefundOverride =
              draftRefundStatus[tx.id] ??
              (tx.status === 'refund_requested' || tx.status === 'refunded' ? tx.status : '');
            const currentRefundRef = draftRefundRef[tx.id] ?? tx.refundReferenceId ?? '';
            const currentRefundReason = draftRefundReason[tx.id] ?? tx.refundReason ?? '';
            const currentRefundNotes = draftRefundNotes[tx.id] ?? tx.refundNotes ?? '';
            const isBusy = busyId === tx.id;

            return (
              <article
                key={tx.id}
                className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                      Order {tx.orderReferenceId} · Status:{' '}
                      <span className="text-[#F5F5F5]">{tx.status}</span> · Reconciliation:{' '}
                      <span className="text-[#F5F5F5]">{tx.reconciliationStatus}</span>
                    </p>
                    <h2 className="mt-1.5 font-mono text-sm text-[#F5F5F5] break-all">
                      {tx.providerPaymentId || tx.providerOrderId || tx.id}
                    </h2>
                    <p className="mt-1 text-xs text-[#AAAAAA]">
                      {tx.customerEmail} · Provider: {tx.provider}
                      {tx.providerOrderId ? ` · Order ID: ${tx.providerOrderId}` : ''}
                    </p>
                  </div>

                  <div className="shrink-0 text-left sm:text-right">
                    <p className="font-display text-xl font-medium tabular-nums text-[#F5F5F5]">
                      {formatInr(tx.amountInr)}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-[#777777]">
                      {tx.createdAt ? new Date(tx.createdAt).toLocaleString('en-IN') : '—'}
                    </p>
                  </div>
                </div>

                {canManagePayments ? (
                  <div className="grid grid-cols-1 gap-4 border-t border-[#1D1D1D] pt-4 sm:grid-cols-2 lg:grid-cols-12">
                    <div className="lg:col-span-3">
                      <label
                        htmlFor={`tx-recon-${tx.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Reconciliation
                      </label>
                      <select
                        id={`tx-recon-${tx.id}`}
                        value={currentRecon}
                        onChange={(e) =>
                          setDraftRecon((prev) => ({
                            ...prev,
                            [tx.id]: e.target.value as PaymentReconciliationStatus,
                          }))
                        }
                        className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-2.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      >
                        {RECONCILIATION_STATUSES.map((st) => (
                          <option key={st} value={st} className="bg-[#0A0A0A]">
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="lg:col-span-3">
                      <label
                        htmlFor={`tx-refund-status-${tx.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Refund Tracking
                      </label>
                      <select
                        id={`tx-refund-status-${tx.id}`}
                        value={currentRefundOverride}
                        onChange={(e) =>
                          setDraftRefundStatus((prev) => ({
                            ...prev,
                            [tx.id]: e.target.value as '' | 'refund_requested' | 'refunded',
                          }))
                        }
                        className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-2.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      >
                        <option value="" className="bg-[#0A0A0A]">
                          Keep current ({tx.status})
                        </option>
                        <option value="refund_requested" className="bg-[#0A0A0A]">
                          refund_requested
                        </option>
                        <option value="refunded" className="bg-[#0A0A0A]">
                          refunded
                        </option>
                      </select>
                    </div>

                    <div className="lg:col-span-3">
                      <label
                        htmlFor={`tx-refund-ref-${tx.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Refund Ref ID
                      </label>
                      <input
                        id={`tx-refund-ref-${tx.id}`}
                        type="text"
                        value={currentRefundRef}
                        onChange={(e) =>
                          setDraftRefundRef((prev) => ({ ...prev, [tx.id]: e.target.value }))
                        }
                        placeholder="rfnd_..."
                        className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-2.5 font-mono text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div className="lg:col-span-3">
                      <label
                        htmlFor={`tx-refund-reason-${tx.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Refund Reason
                      </label>
                      <input
                        id={`tx-refund-reason-${tx.id}`}
                        type="text"
                        value={currentRefundReason}
                        onChange={(e) =>
                          setDraftRefundReason((prev) => ({ ...prev, [tx.id]: e.target.value }))
                        }
                        placeholder="Duplicate / Cancelled show"
                        className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-2.5 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2 lg:col-span-9">
                      <label
                        htmlFor={`tx-refund-notes-${tx.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Internal Audit Notes
                      </label>
                      <input
                        id={`tx-refund-notes-${tx.id}`}
                        type="text"
                        value={currentRefundNotes}
                        onChange={(e) =>
                          setDraftRefundNotes((prev) => ({ ...prev, [tx.id]: e.target.value }))
                        }
                        placeholder="Notes on settlement, bank reference, or customer resolution..."
                        className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-end sm:col-span-2 lg:col-span-3 lg:justify-end">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveTransaction(tx)}
                        className="min-h-[36px] w-full lg:w-auto bg-[#F5F5F5] px-4 py-2 text-[11px] font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
                      >
                        {isBusy ? 'Saving...' : 'Save Ledger'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
