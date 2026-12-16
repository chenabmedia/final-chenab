import { useMemo, useState } from 'react';
import { Search, Ticket } from 'lucide-react';
import { updateTicketOrderRecord } from '../../lib/adminApi';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type { TicketOrderRecord, TicketOrderStatus } from '../../types/media';

interface TicketManagementSectionProps {
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  ticketOrders: TicketOrderRecord[];
  onRefreshWorkspace: () => Promise<void>;
}

const ORDER_STATUSES: TicketOrderStatus[] = [
  'pending',
  'confirmed',
  'checked_in',
  'cancelled',
  'refunded',
];

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function TicketManagementSection({
  getToken,
  actor,
  ticketOrders,
  onRefreshWorkspace,
}: TicketManagementSectionProps) {
  const canManageOrders = actor.role === 'super_admin' || actor.role === 'admin';
  const [statusFilter, setStatusFilter] = useState<'all' | TicketOrderStatus>('all');
  const [search, setSearch] = useState('');
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [draftStatuses, setDraftStatuses] = useState<Record<string, TicketOrderStatus>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ticketOrders.filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (!q) return true;
      return (
        order.referenceId.toLowerCase().includes(q) ||
        order.attendeeName.toLowerCase().includes(q) ||
        order.attendeeEmail.toLowerCase().includes(q) ||
        order.eventTitle.toLowerCase().includes(q) ||
        order.categoryName.toLowerCase().includes(q)
      );
    });
  }, [ticketOrders, statusFilter, search]);

  const counts = useMemo(() => {
    const confirmedOrCheckedIn = ticketOrders.filter(
      (o) => o.status === 'confirmed' || o.status === 'checked_in'
    ).length;
    const cancelledOrRefunded = ticketOrders.filter(
      (o) => o.status === 'cancelled' || o.status === 'refunded'
    ).length;
    const totalPasses = ticketOrders.reduce((sum, o) => sum + (Number(o.quantity) || 0), 0);
    return {
      total: ticketOrders.length,
      confirmedOrCheckedIn,
      cancelledOrRefunded,
      totalPasses,
    };
  }, [ticketOrders]);

  const handleSaveOrder = async (order: TicketOrderRecord) => {
    if (!canManageOrders) return;
    setBusyId(order.id);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const nextStatus = draftStatuses[order.id] ?? order.status;
      const nextNotes = draftNotes[order.id] ?? order.internalNotes ?? '';
      await updateTicketOrderRecord(token, actor, {
        id: order.id,
        status: nextStatus,
        internalNotes: nextNotes,
      });
      await onRefreshWorkspace();
      setNotice(`Updated ticket order ${order.referenceId} (${nextStatus}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update ticket order.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
            Box Office Operations · Firestore ticketOrders
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">
            Ticket Management
          </h1>
          <p className="mt-2 text-sm text-[#999999]">
            Inspect live ticket orders, attendee details, check-in status, and cancellation notes.
            Only genuine Firestore records are displayed here.
          </p>
        </div>
        <p className="shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-[#CCCCCC]">
          {ticketOrders.length} {ticketOrders.length === 1 ? 'order' : 'orders'}
        </p>
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="border border-[#222222] bg-[#0D0D0D] p-4">
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
            Total Orders
          </p>
          <p className="mt-2 font-display text-2xl font-medium tabular-nums text-[#F5F5F5]">
            {counts.total}
          </p>
          <p className="mt-1 font-mono text-[11px] text-[#777777]">
            {counts.totalPasses} total passes
          </p>
        </div>
        <div className="border border-[#222222] bg-[#0D0D0D] p-4">
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
            Confirmed / Checked-In
          </p>
          <p className="mt-2 font-display text-2xl font-medium tabular-nums text-[#F5F5F5]">
            {counts.confirmedOrCheckedIn}
          </p>
        </div>
        <div className="border border-[#222222] bg-[#0D0D0D] p-4">
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
            Cancelled / Refunded
          </p>
          <p className="mt-2 font-display text-2xl font-medium tabular-nums text-[#F5F5F5]">
            {counts.cancelledOrRefunded}
          </p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div role="group" aria-label="Filter ticket orders by status" className="flex flex-wrap gap-1.5">
          {(['all', ...ORDER_STATUSES] as const).map((status) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(status)}
                className={`min-h-[36px] px-3 py-1.5 font-mono text-[11px] tracking-[0.12em] uppercase transition-colors ${
                  active
                    ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                    : 'border border-[#242424] bg-[#0D0D0D] text-[#999999] hover:text-[#F5F5F5]'
                }`}
              >
                {status.replace('_', ' ')}
              </button>
            );
          })}
        </div>

        <div className="relative sm:w-72">
          <label htmlFor="tickets-search" className="sr-only">
            Search ticket orders
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
            aria-hidden="true"
          />
          <input
            id="tickets-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reference, attendee, event..."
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

      {!canManageOrders && ticketOrders.length > 0 ? (
        <p className="border border-[#242424] bg-[#0D0D0D] px-4 py-3 text-xs text-[#999999]">
          Signed in as <span className="font-mono text-[#F5F5F5]">{actor.role}</span>. Viewing
          orders read-only; <span className="font-mono text-[#F5F5F5]">admin</span> or{' '}
          <span className="font-mono text-[#F5F5F5]">super_admin</span> role is required to modify
          ticket status or internal notes.
        </p>
      ) : null}

      {filteredOrders.length === 0 ? (
        <div className="border border-[#222222] bg-[#0D0D0D] p-12 text-center">
          <Ticket className="mx-auto h-5 w-5 text-[#777777]" aria-hidden="true" />
          <p className="mt-3 font-display text-base text-[#F5F5F5]">
            {ticketOrders.length === 0
              ? 'No ticket orders recorded yet.'
              : 'No ticket orders match your filters.'}
          </p>
          <p className="mt-1.5 text-xs text-[#888888]">
            {ticketOrders.length === 0
              ? 'Completed orders from /ticket will appear here once public ticket checkout is active and orders are written to Firestore.'
              : 'Clear or adjust your status filter and search query.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((order) => {
            const currentStatus = draftStatuses[order.id] ?? order.status;
            const currentNotes = draftNotes[order.id] ?? order.internalNotes ?? '';
            const isBusy = busyId === order.id;

            return (
              <article
                key={order.id}
                className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                      {order.referenceId} ·{' '}
                      <span className="text-[#F5F5F5]">{order.status.replace('_', ' ')}</span> ·
                      Payment: {order.paymentStatus}
                    </p>
                    <h2 className="mt-1.5 font-display text-xl font-medium text-[#F5F5F5]">
                      {order.eventTitle || order.eventId}
                    </h2>
                    <p className="mt-1 text-xs text-[#CCCCCC]">
                      {order.attendeeName} · {order.attendeeEmail}
                      {order.attendeePhone ? ` · ${order.attendeePhone}` : ''}
                    </p>
                  </div>

                  <div className="shrink-0 text-left sm:text-right">
                    <p className="font-display text-xl font-medium tabular-nums text-[#F5F5F5]">
                      {formatInr(order.totalAmountInr)}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-[#888888]">
                      {order.categoryName} × {order.quantity} ({formatInr(order.unitPriceInr)} each)
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-6 gap-y-1 font-mono text-[11px] text-[#777777]">
                  <span>
                    Created:{' '}
                    {order.createdAt ? new Date(order.createdAt).toLocaleString('en-IN') : '—'}
                  </span>
                  {order.paymentTransactionId ? (
                    <span>Transaction: {order.paymentTransactionId}</span>
                  ) : null}
                  {order.updatedBy ? <span>Last updated by: {order.updatedBy}</span> : null}
                </div>

                {canManageOrders ? (
                  <div className="grid grid-cols-1 gap-4 border-t border-[#1D1D1D] pt-4 lg:grid-cols-12">
                    <div className="lg:col-span-3">
                      <label
                        htmlFor={`order-status-${order.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Order Status
                      </label>
                      <select
                        id={`order-status-${order.id}`}
                        value={currentStatus}
                        onChange={(e) =>
                          setDraftStatuses((prev) => ({
                            ...prev,
                            [order.id]: e.target.value as TicketOrderStatus,
                          }))
                        }
                        className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-2.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      >
                        {ORDER_STATUSES.map((st) => (
                          <option key={st} value={st} className="bg-[#0A0A0A]">
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="lg:col-span-6">
                      <label
                        htmlFor={`order-notes-${order.id}`}
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                      >
                        Internal Box Office Notes
                      </label>
                      <input
                        id={`order-notes-${order.id}`}
                        type="text"
                        value={currentNotes}
                        onChange={(e) =>
                          setDraftNotes((prev) => ({ ...prev, [order.id]: e.target.value }))
                        }
                        placeholder="Add entry check-in or cancellation notes..."
                        className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-end lg:col-span-3 lg:justify-end">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveOrder(order)}
                        className="min-h-[36px] w-full lg:w-auto bg-[#F5F5F5] px-4 py-2 text-[11px] font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
                      >
                        {isBusy ? 'Saving...' : 'Update Order'}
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
