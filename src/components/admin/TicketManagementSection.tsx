import { useEffect, useMemo, useState } from 'react';
import { QrCode, Search, Settings2, Ticket } from 'lucide-react';
import {
  fetchIssuedTicketsForOrder,
  saveTicketedShowRecord,
  updateTicketOrderRecord,
  verifyTicketQrCode,
  type QrVerifyResponse,
} from '../../lib/adminApi';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import {
  buildDefaultTicketCategories,
  calculateTicketPricingPaise,
  formatConvenienceFeeLabel,
  formatInrExact,
  MAX_FIXED_CONVENIENCE_FEE_INR,
  MAX_PERCENT_CONVENIENCE_FEE,
  normalizeConvenienceFeeConfig,
  roundInrTwoDecimals,
  type ConvenienceFeeApplication,
  type ConvenienceFeeConfig,
  type ConvenienceFeeType,
} from '../../lib/ticketPricing';
import type { TicketCategory } from '../../types/domain';
import type {
  CmsState,
  CmsTicketedEvent,
  IssuedTicketRecord,
  TicketOrderRecord,
  TicketOrderStatus,
} from '../../types/media';

interface TicketManagementSectionProps {
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  cms: CmsState;
  ticketOrders: TicketOrderRecord[];
  onShowSaved: (
    nextCms: CmsState,
    meta: { showTitle: string; publishStatus: 'draft' | 'published' }
  ) => Promise<void>;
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
  return formatInrExact(amount);
}

function cloneCategories(categories: TicketCategory[]): TicketCategory[] {
  return (categories ?? []).map((cat) => ({ ...cat }));
}

export function TicketManagementSection({
  getToken,
  actor,
  cms,
  ticketOrders,
  onShowSaved,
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

  // Pricing & Convenience Fee configuration state (persisted via PUT /api/admin/cms/show)
  const [pricingCategories, setPricingCategories] = useState<TicketCategory[]>(() =>
    cloneCategories(cms.ticketedEvent?.categories ?? [])
  );
  const [feeConfig, setFeeConfig] = useState<ConvenienceFeeConfig>(() =>
    normalizeConvenienceFeeConfig(cms.ticketedEvent?.convenienceFee)
  );
  const [pricingBusy, setPricingBusy] = useState(false);
  const [pricingNotice, setPricingNotice] = useState<string | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);

  useEffect(() => {
    setPricingCategories(cloneCategories(cms.ticketedEvent?.categories ?? []));
    setFeeConfig(normalizeConvenienceFeeConfig(cms.ticketedEvent?.convenienceFee));
  }, [cms.ticketedEvent]);

  const [qrInput, setQrInput] = useState('');
  const [qrBusy, setQrBusy] = useState(false);
  const [qrResult, setQrResult] = useState<QrVerifyResponse | null>(null);
  const [expandedIssued, setExpandedIssued] = useState<Record<string, IssuedTicketRecord[]>>({});
  const [loadingIssuedId, setLoadingIssuedId] = useState<string | null>(null);

  const handleApplyDefaultTiers = () => {
    const defaults = buildDefaultTicketCategories();
    const existingByKey = new Map<string, TicketCategory>();
    for (const cat of pricingCategories) {
      existingByKey.set(cat.id.toLowerCase(), cat);
      existingByKey.set(cat.name.toLowerCase(), cat);
    }
    const merged: TicketCategory[] = defaults.map((preset) => {
      const existing =
        existingByKey.get(preset.id.toLowerCase()) ??
        existingByKey.get(preset.name.toLowerCase());
      return existing
        ? { ...existing, priceInr: preset.priceInr }
        : { ...preset };
    });
    for (const cat of pricingCategories) {
      const alreadyIncluded = merged.some((m) => m.id === cat.id);
      if (!alreadyIncluded) merged.push(cat);
    }
    setPricingCategories(merged);
    setPricingNotice('Loaded default tier prices (Standard ₹149, Premium ₹249, VIP ₹329). Save to apply.');
    setPricingError(null);
  };

  const handleCategoryPriceChange = (id: string, rawValue: string) => {
    const parsed = rawValue === '' ? 0 : Number(rawValue);
    const safePrice =
      Number.isFinite(parsed) && parsed >= 0
        ? Math.min(1_000_000, roundInrTwoDecimals(parsed))
        : 0;
    setPricingCategories((prev) =>
      prev.map((cat) => (cat.id === id ? { ...cat, priceInr: safePrice } : cat))
    );
    setPricingNotice(null);
    setPricingError(null);
  };

  const handleSavePricingConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageOrders) return;
    setPricingNotice(null);
    setPricingError(null);

    if (!cms.ticketedEvent?.id?.trim() || !cms.ticketedEvent?.title?.trim()) {
      setPricingError(
        'Configure a ticketed show ID and title under Events → Shows & Tickets before saving ticket pricing.'
      );
      return;
    }

    const maxFeeVal =
      feeConfig.type === 'percentage' ? MAX_PERCENT_CONVENIENCE_FEE : MAX_FIXED_CONVENIENCE_FEE_INR;
    if (!Number.isFinite(feeConfig.value) || feeConfig.value < 0 || feeConfig.value > maxFeeVal) {
      setPricingError(
        feeConfig.type === 'percentage'
          ? `Percentage fee must be between 0% and ${MAX_PERCENT_CONVENIENCE_FEE}%.`
          : `Fixed fee must be between ₹0 and ₹${MAX_FIXED_CONVENIENCE_FEE_INR}.`
      );
      return;
    }

    const invalidCat = pricingCategories.find(
      (cat) => !Number.isFinite(cat.priceInr) || cat.priceInr <= 0
    );
    if (invalidCat) {
      setPricingError(`Enter a valid price greater than ₹0 for "${invalidCat.name}".`);
      return;
    }

    const nextShow: CmsTicketedEvent = {
      ...cms.ticketedEvent,
      categories: pricingCategories.map((cat) => ({
        ...cat,
        priceInr: roundInrTwoDecimals(cat.priceInr),
      })),
      convenienceFee: {
        enabled: feeConfig.enabled,
        type: feeConfig.type,
        value: roundInrTwoDecimals(feeConfig.value),
        application: feeConfig.application,
      },
    };

    setPricingBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const saved = await saveTicketedShowRecord(token, actor, {
        ticketedEvent: nextShow,
        mode: 'publish',
      });
      await onShowSaved(
        {
          ...cms,
          ticketedEvent: saved.ticketedEvent,
        },
        {
          showTitle: saved.ticketedEvent.title,
          publishStatus: saved.publishStatus,
        }
      );
      setPricingNotice(
        `Saved live ticket pricing & convenience fee (${formatConvenienceFeeLabel(nextShow.convenienceFee!)}).`
      );
    } catch (err) {
      setPricingError(
        err instanceof Error ? err.message : 'Failed to save ticket pricing configuration.'
      );
    } finally {
      setPricingBusy(false);
    }
  };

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

  const handleQrAction = async (checkIn: boolean) => {
    if (!qrInput.trim()) return;
    setQrBusy(true);
    setQrResult(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const result = await verifyTicketQrCode(token, { qrToken: qrInput.trim(), checkIn });
      setQrResult(result);
      if (result.ok && checkIn) {
        setQrInput('');
      }
    } catch (err) {
      setQrResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify QR code.',
      });
    } finally {
      setQrBusy(false);
    }
  };

  const handleToggleIssued = async (orderId: string) => {
    if (expandedIssued[orderId]) {
      setExpandedIssued((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      return;
    }
    setLoadingIssuedId(orderId);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const tickets = await fetchIssuedTicketsForOrder(token, orderId);
      setExpandedIssued((prev) => ({ ...prev, [orderId]: tickets }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load issued passes.');
    } finally {
      setLoadingIssuedId(null);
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

      {/* Ticket Pricing & Convenience Fee Configuration */}
      <form
        onSubmit={handleSavePricingConfig}
        noValidate
        className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-6"
      >
        <div className="flex flex-col gap-3 border-b border-[#1E1E1E] pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-[#CCCCCC]" aria-hidden="true" />
              <h2 className="font-mono text-[11px] tracking-[0.16em] text-[#F5F5F5] uppercase">
                Ticket Pricing &amp; Convenience Fee
              </h2>
            </div>
            <p className="mt-1.5 text-xs text-[#888888]">
              Stored in Firestore (<span className="font-mono text-[#CCCCCC]">sitePages/published.ticketedEvent</span>).
              CHENAB Media convenience fee is recorded separately from Cashfree processing charges.
            </p>
          </div>
          {canManageOrders ? (
            <button
              type="button"
              onClick={handleApplyDefaultTiers}
              className="shrink-0 min-h-[36px] border border-[#2E2E2E] px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] text-[#CCCCCC] uppercase transition-colors hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
            >
              Apply Default Tiers (₹149 / ₹249 / ₹329)
            </button>
          ) : null}
        </div>

        {/* Tier Prices */}
        <div>
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
            Ticket Category Prices (INR)
          </p>
          {pricingCategories.length === 0 ? (
            <p className="mt-3 border border-[#222222] bg-[#0A0A0A] px-4 py-3 text-xs text-[#888888]">
              No ticket categories configured yet. Click{' '}
              <span className="text-[#F5F5F5]">Apply Default Tiers</span> to load Standard (₹149),
              Premium (₹249), and VIP (₹329), or manage tiers in Events → Shows &amp; Tickets.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pricingCategories.map((cat) => (
                <div key={cat.id} className="border border-[#222222] bg-[#0A0A0A] p-4">
                  <label
                    htmlFor={`tier-price-${cat.id}`}
                    className="block font-mono text-[11px] tracking-[0.12em] text-[#F5F5F5] uppercase"
                  >
                    {cat.name}
                  </label>
                  <p className="mt-0.5 text-[11px] text-[#777777]">
                    {cat.availableQuantity} available · Max {cat.maxPerOrder}/order
                  </p>
                  <div className="mt-3 flex items-center border border-[#2A2A2A] bg-[#0D0D0D]">
                    <span className="px-3 font-mono text-xs text-[#888888]">₹</span>
                    <input
                      id={`tier-price-${cat.id}`}
                      type="number"
                      min="1"
                      max="1000000"
                      step="0.01"
                      disabled={!canManageOrders}
                      value={cat.priceInr}
                      onChange={(e) => handleCategoryPriceChange(cat.id, e.target.value)}
                      className="h-9 w-full bg-transparent pr-3 font-mono text-sm tabular-nums text-[#F5F5F5] focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Convenience Fee Controls */}
        <div className="border-t border-[#1E1E1E] pt-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-mono text-[10px] tracking-[0.14em] text-[#F5F5F5] uppercase">
                Convenience Fee Configuration
              </p>
              <p className="mt-1 text-xs text-[#888888]">
                Active rule:{' '}
                <span className="font-mono text-[#CCCCCC]">
                  {formatConvenienceFeeLabel(feeConfig)}
                </span>
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#F5F5F5]">
              <input
                type="checkbox"
                checked={feeConfig.enabled}
                disabled={!canManageOrders}
                onChange={(e) => {
                  setFeeConfig((prev) => ({ ...prev, enabled: e.target.checked }));
                  setPricingNotice(null);
                }}
                className="h-4 w-4 accent-[#F5F5F5]"
              />
              <span className="font-mono text-[11px] uppercase tracking-[0.1em]">
                {feeConfig.enabled ? 'Enabled' : 'Disabled'}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="fee-type-select"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
              >
                Fee Calculation Type
              </label>
              <select
                id="fee-type-select"
                disabled={!canManageOrders}
                value={feeConfig.type}
                onChange={(e) => {
                  const nextType = e.target.value as ConvenienceFeeType;
                  setFeeConfig((prev) => ({
                    ...prev,
                    type: nextType,
                    value:
                      nextType === 'percentage' && prev.value > 100 ? 10 : prev.value,
                  }));
                  setPricingNotice(null);
                }}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none disabled:opacity-60"
              >
                <option value="fixed" className="bg-[#0A0A0A]">
                  Fixed Amount (₹)
                </option>
                <option value="percentage" className="bg-[#0A0A0A]">
                  Percentage (%)
                </option>
              </select>
            </div>

            <div>
              <label
                htmlFor="fee-value-input"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
              >
                {feeConfig.type === 'percentage' ? 'Fee Percentage (%)' : 'Fee Amount (₹)'}
              </label>
              <input
                id="fee-value-input"
                type="number"
                min="0"
                max={feeConfig.type === 'percentage' ? MAX_PERCENT_CONVENIENCE_FEE : MAX_FIXED_CONVENIENCE_FEE_INR}
                step="0.01"
                disabled={!canManageOrders}
                value={feeConfig.value}
                onChange={(e) => {
                  const raw = e.target.value === '' ? 0 : Number(e.target.value);
                  setFeeConfig((prev) => ({
                    ...prev,
                    value: Number.isFinite(raw) && raw >= 0 ? raw : 0,
                  }));
                  setPricingNotice(null);
                }}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-sm tabular-nums text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none disabled:opacity-60"
              />
            </div>

            <div>
              <label
                htmlFor="fee-application-select"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
              >
                Apply Fee
              </label>
              <select
                id="fee-application-select"
                disabled={!canManageOrders}
                value={feeConfig.application}
                onChange={(e) => {
                  setFeeConfig((prev) => ({
                    ...prev,
                    application: e.target.value as ConvenienceFeeApplication,
                  }));
                  setPricingNotice(null);
                }}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none disabled:opacity-60"
              >
                <option value="per_ticket" className="bg-[#0A0A0A]">
                  Per Ticket
                </option>
                <option value="per_booking" className="bg-[#0A0A0A]">
                  Per Booking
                </option>
              </select>
            </div>
          </div>
        </div>

        {/* Live Checkout Amount Preview */}
        {pricingCategories.length > 0 ? (
          <div className="border-t border-[#1E1E1E] pt-5">
            <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
              Checkout Preview (Before Saving)
            </p>
            <div className="mt-3 overflow-x-auto border border-[#222222] bg-[#0A0A0A]">
              <table className="w-full min-w-[480px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#222222] font-mono text-[10px] tracking-[0.12em] text-[#888888] uppercase">
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">Ticket Price</th>
                    <th className="px-4 py-2.5 text-right">Fee (1 Ticket)</th>
                    <th className="px-4 py-2.5 text-right">Total (1 Ticket)</th>
                    <th className="px-4 py-2.5 text-right">Total (2 Tickets)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A1A1A]">
                  {pricingCategories.map((cat) => {
                    const one = calculateTicketPricingPaise({
                      unitPriceInr: cat.priceInr,
                      quantity: 1,
                      feeConfig,
                    });
                    const two = calculateTicketPricingPaise({
                      unitPriceInr: cat.priceInr,
                      quantity: 2,
                      feeConfig,
                    });
                    return (
                      <tr key={cat.id}>
                        <td className="px-4 py-2.5 font-medium text-[#F5F5F5]">{cat.name}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#CCCCCC]">
                          {formatInrExact(one.unitPriceInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#CCCCCC]">
                          {formatInrExact(one.convenienceFeeInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-medium tabular-nums text-[#F5F5F5]">
                          {formatInrExact(one.totalAmountInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#AAAAAA]">
                          {formatInrExact(two.totalAmountInr)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {pricingNotice ? (
          <p role="status" className="border border-[#2D2D2D] bg-[#111111] px-4 py-3 text-xs text-[#E5E5E5]">
            {pricingNotice}
          </p>
        ) : null}
        {pricingError ? (
          <p role="alert" className="border border-[#3A3A3A] bg-[#141414] px-4 py-3 text-xs text-[#F5F5F5]">
            {pricingError}
          </p>
        ) : null}

        {canManageOrders ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[11px] text-[#777777]">
              Price changes apply only to new bookings. Historical orders keep their saved pricing snapshot.
            </p>
            <button
              type="submit"
              disabled={pricingBusy || pricingCategories.length === 0}
              className="min-h-[40px] shrink-0 bg-[#F5F5F5] px-5 py-2 text-[11px] font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
            >
              {pricingBusy ? 'Saving...' : 'Save Pricing & Fee Settings'}
            </button>
          </div>
        ) : null}
      </form>

      {/* QR Ticket Check-In Scanner Input */}
      <div className="border border-[#242424] bg-[#0D0D0D] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 text-[#CCCCCC]" aria-hidden="true" />
          <h2 className="font-mono text-[11px] tracking-[0.16em] text-[#F5F5F5] uppercase">
            Venue QR Ticket Verification &amp; Check-In
          </h2>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <label htmlFor="admin-qr-input" className="sr-only">
            QR Ticket Token
          </label>
          <input
            id="admin-qr-input"
            type="text"
            value={qrInput}
            onChange={(e) => setQrInput(e.target.value)}
            placeholder="Scan or paste QR ticket token (chn_tkt_...)"
            className="h-10 flex-1 border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
          />
          <button
            type="button"
            disabled={qrBusy || !qrInput.trim()}
            onClick={() => void handleQrAction(false)}
            className="min-h-[40px] border border-[#2E2E2E] px-4 py-2 text-[11px] font-medium tracking-[0.12em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5] disabled:opacity-50"
          >
            Verify Only
          </button>
          <button
            type="button"
            disabled={qrBusy || !qrInput.trim()}
            onClick={() => void handleQrAction(true)}
            className="min-h-[40px] bg-[#F5F5F5] px-5 py-2 text-[11px] font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
          >
            {qrBusy ? 'Checking...' : 'Check In'}
          </button>
        </div>
        {qrResult ? (
          <div
            role={qrResult.ok ? 'status' : 'alert'}
            className="border border-[#333333] bg-[#121212] px-4 py-3 text-xs text-[#F5F5F5] space-y-1"
          >
            <p className="font-mono uppercase tracking-[0.12em]">
              {qrResult.ok
                ? qrResult.action === 'checked_in'
                  ? 'Valid — Checked In'
                  : 'Valid Ticket (Not Checked In)'
                : `Rejected — ${qrResult.code || 'INVALID'}`}
            </p>
            {qrResult.error ? <p className="text-[#CCCCCC]">{qrResult.error}</p> : null}
            {qrResult.ticket ? (
              <p className="text-[#AAAAAA]">
                {qrResult.ticket.id} · {qrResult.ticket.attendeeName} ·{' '}
                {qrResult.ticket.categoryName} (Seat {qrResult.ticket.seatNumber}) · Status:{' '}
                <span className="font-mono text-[#F5F5F5]">{qrResult.ticket.status}</span>
              </p>
            ) : null}
          </div>
        ) : null}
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
                    {typeof order.convenienceFeeInr === 'number' && order.convenienceFeeInr > 0 ? (
                      <p className="mt-0.5 font-mono text-[11px] text-[#777777]">
                        Subtotal {formatInr(order.subtotalInr ?? order.unitPriceInr * order.quantity)} + Fee {formatInr(order.convenienceFeeInr)}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 font-mono text-[11px] text-[#777777]">
                  <span>
                    Created:{' '}
                    {order.createdAt ? new Date(order.createdAt).toLocaleString('en-IN') : '—'}
                  </span>
                  {order.paymentTransactionId ? (
                    <span>Transaction: {order.paymentTransactionId}</span>
                  ) : null}
                  {order.emailDeliveryStatus ? (
                    <span>Email: {order.emailDeliveryStatus}</span>
                  ) : null}
                  {order.updatedBy ? <span>Last updated by: {order.updatedBy}</span> : null}
                  {order.ticketIds && order.ticketIds.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleToggleIssued(order.id)}
                      className="text-[#CCCCCC] underline underline-offset-4 hover:text-[#F5F5F5]"
                    >
                      {loadingIssuedId === order.id
                        ? 'Loading passes...'
                        : expandedIssued[order.id]
                          ? 'Hide issued passes'
                          : `View ${order.ticketIds.length} issued pass(es)`}
                    </button>
                  ) : null}
                </div>

                {expandedIssued[order.id] ? (
                  <ul className="grid grid-cols-1 gap-2 border-t border-[#1D1D1D] pt-3 sm:grid-cols-2">
                    {expandedIssued[order.id].map((t) => (
                      <li
                        key={t.id}
                        className="border border-[#242424] bg-[#111111] px-3 py-2 font-mono text-[11px] text-[#CCCCCC]"
                      >
                        <span className="text-[#F5F5F5]">{t.id}</span> · Seat {t.seatNumber} ·{' '}
                        <span className="uppercase">{t.status}</span>
                        {t.checkedInAt ? ` (${new Date(t.checkedInAt).toLocaleTimeString('en-IN')})` : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}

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
