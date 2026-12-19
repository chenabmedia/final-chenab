import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Plus, ShieldCheck } from 'lucide-react';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { resolveApiUrl } from '../lib/apiUrl';
import { useCms } from '../lib/cmsContext';
import {
  openCashfreeCheckout,
  saveTicketSession,
} from '../lib/payments/cashfreeSdk';
import {
  buildProviderNeutralOrderIntent,
  fetchServerPaymentConfig,
  getActivePaymentGatewayStatus,
  type ServerPaymentConfig,
  type TicketPaymentOrderIntent,
} from '../lib/payments/paymentGateway';
import { Link, useRouter } from '../lib/router';
import {
  formatConvenienceFeeLabel,
  normalizeConvenienceFeeConfig,
} from '../lib/ticketPricing';
import {
  calculateTicketOrder,
  createReferenceCode,
  formatInr,
  validateTicketBooking,
  type ValidationErrors,
} from '../lib/validation';
import type { TicketBookingInput } from '../types/domain';

interface PreparedReservation {
  referenceId: string;
  intent: TicketPaymentOrderIntent;
  categoryName: string;
  subtotalInr: number;
  convenienceFeeInr: number;
  totalAmountInr: number;
}

export function TicketPage() {
  const { cms } = useCms();
  const { navigate } = useRouter();
  const event = cms.ticketedEvent;
  const categories = event?.categories ?? [];
  const hasPublishedEvent =
    Boolean(event?.title?.trim()) &&
    event?.showStatus !== 'Archive' &&
    categories.length > 0;
  const fallbackGatewayStatus = useMemo(() => getActivePaymentGatewayStatus(), []);
  const [serverConfig, setServerConfig] = useState<ServerPaymentConfig | null>(null);

  const [booking, setBooking] = useState<TicketBookingInput>({
    categoryId: categories[0]?.id ?? '',
    quantity: 1,
    attendeeName: '',
    attendeeEmail: '',
    attendeePhone: '',
  });
  const [errors, setErrors] = useState<ValidationErrors<TicketBookingInput>>({});
  const [reservation, setReservation] = useState<PreparedReservation | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchServerPaymentConfig().then((cfg) => {
      if (active && cfg) setServerConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  const isLiveCashfreeEnabled = Boolean(
    serverConfig?.provider === 'cashfree' && serverConfig.checkoutEnabled
  );
  const effectiveMessage = serverConfig?.message ?? fallbackGatewayStatus.message;

  useEffect(() => {
    if (categories.length === 0) return;
    setBooking((prev) => {
      if (categories.some((item) => item.id === prev.categoryId)) {
        return prev;
      }
      return { ...prev, categoryId: categories[0].id, quantity: 1 };
    });
  }, [categories]);

  const selectedCategory =
    categories.find((item) => item.id === booking.categoryId) ?? categories[0];

  const maxAllowedForTier = selectedCategory
    ? Math.max(1, Math.min(selectedCategory.maxPerOrder, selectedCategory.availableQuantity))
    : 1;

  const convenienceFeeConfig = useMemo(
    () => normalizeConvenienceFeeConfig(event?.convenienceFee),
    [event?.convenienceFee]
  );

  const summary = useMemo(
    () =>
      calculateTicketOrder(
        categories,
        booking.categoryId,
        booking.quantity,
        convenienceFeeConfig
      ),
    [categories, booking.categoryId, booking.quantity, convenienceFeeConfig]
  );

  const handleSelectCategory = (categoryId: string) => {
    const nextCategory = categories.find((item) => item.id === categoryId);
    const nextMax = nextCategory
      ? Math.max(1, Math.min(nextCategory.maxPerOrder, nextCategory.availableQuantity))
      : 1;
    setBooking((prev) => ({
      ...prev,
      categoryId,
      quantity: Math.max(1, Math.min(prev.quantity, nextMax)),
    }));
    setReservation(null);
    setCheckoutError(null);
    idempotencyKeyRef.current = null;
  };

  const handleStepQuantity = (delta: number) => {
    setBooking((prev) => ({
      ...prev,
      quantity: Math.max(1, Math.min(maxAllowedForTier, prev.quantity + delta)),
    }));
    setReservation(null);
    setCheckoutError(null);
    idempotencyKeyRef.current = null;
  };

  const updateAttendeeField = (
    field: 'attendeeName' | 'attendeeEmail' | 'attendeePhone',
    value: string
  ) => {
    setBooking((prev) => ({ ...prev, [field]: value }));
    idempotencyKeyRef.current = null;
    setCheckoutError(null);
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleCheckoutIntent = async (formEvent: React.FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    const validationErrors = validateTicketBooking(booking, categories);
    if (Object.keys(validationErrors).length > 0 || !summary) {
      setErrors(validationErrors);
      return;
    }

    setErrors({});
    setCheckoutError(null);

    if (!isLiveCashfreeEnabled || !serverConfig) {
      const intent = buildProviderNeutralOrderIntent(
        event.id,
        booking,
        summary,
        serverConfig?.provider ?? fallbackGatewayStatus.provider
      );
      setReservation({
        referenceId: createReferenceCode('CHN-TKT'),
        intent,
        categoryName: summary.categoryName,
        subtotalInr: summary.subtotalInr,
        convenienceFeeInr: summary.convenienceFeeInr ?? 0,
        totalAmountInr: summary.totalAmountInr ?? summary.subtotalInr,
      });
      return;
    }

    setCheckoutBusy(true);
    try {
      if (!idempotencyKeyRef.current) {
        const rand =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
        idempotencyKeyRef.current = `chk_${rand}`;
      }

      const response = await fetch(resolveApiUrl('/api/tickets/create-order'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          eventId: event.id,
          categoryId: booking.categoryId,
          quantity: booking.quantity,
          attendeeName: booking.attendeeName.trim(),
          attendeeEmail: booking.attendeeEmail.trim(),
          attendeePhone: booking.attendeePhone.trim(),
          idempotencyKey: idempotencyKeyRef.current,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        orderId?: string;
        referenceId?: string;
        paymentSessionId?: string;
        environment?: 'sandbox' | 'production';
        statusToken?: string;
        error?: string;
      };

      if (!response.ok || !data.ok || !data.orderId || !data.paymentSessionId || !data.statusToken) {
        throw new Error(data.error || 'Unable to start Cashfree checkout.');
      }

      saveTicketSession({
        orderId: data.orderId,
        referenceId: data.referenceId || data.orderId,
        statusToken: data.statusToken,
      });

      await openCashfreeCheckout({
        paymentSessionId: data.paymentSessionId,
        environment: data.environment ?? serverConfig.environment,
        redirectTarget: '_modal',
      });

      // Always navigate to status page for strict server-side Cashfree verification
      navigate(`/ticket/status?order_id=${encodeURIComponent(data.orderId)}`);
    } catch (err) {
      setCheckoutError(
        err instanceof Error
          ? err.message
          : 'Unable to initialize payment checkout. Please try again.'
      );
    } finally {
      setCheckoutBusy(false);
    }
  };

  if (!hasPublishedEvent || !selectedCategory) {
    return (
      <>
        <PageHeader
          kicker="Tickets"
          title="Event Tickets"
          description="Ticket categories, venue details, and entry information for CHENAB Media live events."
          meta="No active ticketed event"
        />

        <section className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10 lg:py-20">
          <div className="border-t border-[#222222] pt-10">
            <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">
              No tickets are currently on sale.
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#888888]">
              Ticket allocations and entry requirements open here when an official show is announced.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                href="/events"
                className="inline-flex min-h-[46px] items-center bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              >
                View Events
              </Link>
              <Link
                href="/refund-policy"
                className="inline-flex min-h-[46px] items-center border border-[#2E2E2E] px-5 py-3 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors hover:border-[#F5F5F5]"
              >
                Refund Policy
              </Link>
            </div>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        kicker="Tickets"
        title={event.title}
        description={event.subtitle}
        meta={[event.showStatus, event.date, event.venueName].filter(Boolean).join(' · ')}
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Event Poster + Details + Policies */}
          <div className="lg:col-span-5">
            <MediaFrame
              src={event.posterImage}
              alt={`${event.title} event poster`}
              aspectClass="aspect-[3/4]"
              priority
            />

            {event.description?.trim() ? (
              <p className="mt-6 text-sm leading-relaxed text-[#CCCCCC]">{event.description}</p>
            ) : null}

            <dl className="mt-8 divide-y divide-[#222222] border-t border-b border-[#222222] text-sm">
              <div className="py-4">
                <dt className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                  Schedule
                </dt>
                <dd className="mt-1.5 text-[#F5F5F5]">{event.date}</dd>
                <dd className="mt-0.5 font-mono text-xs text-[#999999]">{event.doorsOpen}</dd>
              </div>
              <div className="py-4">
                <dt className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                  Venue
                </dt>
                <dd className="mt-1.5 text-[#F5F5F5]">{event.venueName}</dd>
                <dd className="mt-0.5 text-xs text-[#999999]">{event.venueAddress}</dd>
              </div>
              <div className="py-4">
                <dt className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                  Entry Requirement
                </dt>
                <dd className="mt-1.5 text-[#CCCCCC]">{event.ageRestriction}</dd>
              </div>
            </dl>

            <div className="mt-8 border border-[#222222] bg-[#0D0D0D] p-5">
              <p className="font-mono text-[11px] tracking-[0.16em] text-[#999999] uppercase">
                Booking Information
              </p>
              <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#999999]">
                {event.bookingNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Right Column: Ticket Tiers + Attendee Booking + Provider-Independent Checkout Readiness */}
          <div className="lg:col-span-7">
            {/* Step 1: Ticket Categories */}
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                01. Select Ticket Category
              </p>
              <div
                role="radiogroup"
                aria-label="Ticket categories"
                className="mt-5 space-y-3"
              >
                {event.categories.map((tier) => {
                  const selected = tier.id === booking.categoryId;
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleSelectCategory(tier.id)}
                      className={`w-full border p-5 text-left transition-colors duration-150 ${
                        selected
                          ? 'border-[#F5F5F5] bg-[#141414]'
                          : 'border-[#242424] bg-[#0C0C0C] hover:border-[#4A4A4A]'
                      }`}
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
                        <div>
                          <span className="font-display text-lg font-medium text-[#F5F5F5]">
                            {tier.name}
                          </span>
                          <p className="mt-1 text-xs text-[#999999]">{tier.description}</p>
                        </div>
                        <div className="sm:text-right shrink-0">
                          <p className="font-mono text-base font-medium tabular-nums text-[#F5F5F5]">
                            {formatInr(tier.priceInr)}
                          </p>
                          <p className="mt-1 font-mono text-[11px] tabular-nums text-[#888888]">
                            {tier.availableQuantity} available · Max {tier.maxPerOrder} / order
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Quantity */}
            <div className="mt-10 border-t border-[#222222] pt-8">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                    02. Ticket Quantity
                  </p>
                  <p className="mt-1 text-xs text-[#888888]">
                    {selectedCategory.name} · {formatInr(selectedCategory.priceInr)} each
                  </p>
                </div>

                <div className="inline-flex items-center border border-[#2A2A2A] bg-[#0C0C0C]">
                  <button
                    type="button"
                    onClick={() => handleStepQuantity(-1)}
                    disabled={booking.quantity <= 1}
                    aria-label="Decrease ticket quantity"
                    className="inline-flex h-11 w-11 items-center justify-center text-[#F5F5F5] transition-colors hover:bg-[#1A1A1A] disabled:opacity-35"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span
                    data-testid="ticket-quantity-value"
                    className="w-12 text-center font-mono text-sm tabular-nums text-[#F5F5F5]"
                  >
                    {booking.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleStepQuantity(1)}
                    disabled={booking.quantity >= maxAllowedForTier}
                    aria-label="Increase ticket quantity"
                    className="inline-flex h-11 w-11 items-center justify-center text-[#F5F5F5] transition-colors hover:bg-[#1A1A1A] disabled:opacity-35"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {/* Step 3: Attendee Booking Details (No Payment Card Details Collected) */}
            <form
              onSubmit={handleCheckoutIntent}
              noValidate
              className="mt-10 border-t border-[#222222] pt-8"
            >
              <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                03. Attendee Details
              </p>
              <p className="mt-1.5 text-xs text-[#888888]">
                Used for digital QR ticket issuance once online checkout is active. No payment
                details are collected on this page.
              </p>

              <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="ticket-attendee-name"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Attendee Full Name *
                  </label>
                  <input
                    id="ticket-attendee-name"
                    type="text"
                    required
                    value={booking.attendeeName}
                    onChange={(event) => updateAttendeeField('attendeeName', event.target.value)}
                    aria-invalid={Boolean(errors.attendeeName)}
                    aria-describedby={errors.attendeeName ? 'ticket-name-error' : undefined}
                    placeholder="Full name as on Government ID"
                    className="mt-2 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.attendeeName ? (
                    <p id="ticket-name-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.attendeeName}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="ticket-attendee-email"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Email Address *
                  </label>
                  <input
                    id="ticket-attendee-email"
                    type="email"
                    required
                    value={booking.attendeeEmail}
                    onChange={(event) => updateAttendeeField('attendeeEmail', event.target.value)}
                    aria-invalid={Boolean(errors.attendeeEmail)}
                    aria-describedby={errors.attendeeEmail ? 'ticket-email-error' : undefined}
                    placeholder="you@example.com"
                    className="mt-2 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.attendeeEmail ? (
                    <p id="ticket-email-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.attendeeEmail}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="ticket-attendee-phone"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Mobile Number *
                  </label>
                  <input
                    id="ticket-attendee-phone"
                    type="tel"
                    required
                    value={booking.attendeePhone}
                    onChange={(event) => updateAttendeeField('attendeePhone', event.target.value)}
                    aria-invalid={Boolean(errors.attendeePhone)}
                    aria-describedby={errors.attendeePhone ? 'ticket-phone-error' : undefined}
                    placeholder="+91 98XXXXXXXX"
                    className="mt-2 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.attendeePhone ? (
                    <p id="ticket-phone-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.attendeePhone}
                    </p>
                  ) : null}
                </div>
              </div>

              {/* Order Summary Box */}
              {summary ? (
                <div className="mt-8 border border-[#262626] bg-[#0E0E0E] p-6">
                  <dl className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#999999]">Ticket Category</dt>
                      <dd className="text-[#F5F5F5]" data-testid="ticket-summary-category">
                        {summary.categoryName}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#999999]">Quantity</dt>
                      <dd className="font-mono tabular-nums text-[#F5F5F5]" data-testid="ticket-summary-quantity">
                        {summary.quantity}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#999999]">Individual Ticket Price</dt>
                      <dd className="font-mono tabular-nums text-[#F5F5F5]" data-testid="ticket-summary-unit-price">
                        {formatInr(summary.unitPriceInr)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#999999]">Subtotal</dt>
                      <dd className="font-mono tabular-nums text-[#F5F5F5]" data-testid="ticket-summary-subtotal">
                        {formatInr(summary.subtotalInr)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#999999]">
                        Convenience Fee{' '}
                        <span className="font-mono text-[11px] text-[#777777]">
                          ({formatConvenienceFeeLabel(convenienceFeeConfig)})
                        </span>
                      </dt>
                      <dd className="font-mono tabular-nums text-[#F5F5F5]" data-testid="ticket-summary-fee">
                        {formatInr(summary.convenienceFeeInr ?? 0)}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-4 border-t border-[#262626] pt-3">
                      <dt className="font-mono text-xs tracking-[0.14em] text-[#CCCCCC] uppercase">
                        Total Payable
                      </dt>
                      <dd
                        data-testid="ticket-order-total"
                        className="font-mono text-xl font-medium tabular-nums text-[#F5F5F5]"
                      >
                        {formatInr(summary.totalAmountInr ?? summary.subtotalInr)}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-4 flex items-start gap-2.5 border-t border-[#222222] pt-4 text-xs text-[#888888]">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#CCCCCC]" aria-hidden="true" />
                    <p>
                      {effectiveMessage}
                      {isLiveCashfreeEnabled && serverConfig?.environment === 'sandbox'
                        ? ' Test mode only.'
                        : ''}
                    </p>
                  </div>

                  {checkoutError ? (
                    <p
                      role="alert"
                      className="mt-4 border border-[#3A3A3A] bg-[#141414] px-4 py-3 text-xs text-[#F5F5F5]"
                    >
                      {checkoutError}
                    </p>
                  ) : null}

                  <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="submit"
                      disabled={checkoutBusy}
                      className="inline-flex min-h-[48px] items-center justify-center bg-[#F5F5F5] px-7 py-3 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {checkoutBusy
                        ? 'Opening Checkout...'
                        : isLiveCashfreeEnabled
                          ? serverConfig?.environment === 'sandbox'
                            ? 'Pay via Cashfree (Sandbox)'
                            : 'Proceed to Payment'
                          : 'Proceed to Checkout'}
                    </button>

                    <p className="text-[11px] text-[#777777]">
                      Subject to{' '}
                      <Link
                        href="/refund-policy"
                        className="text-[#CCCCCC] underline decoration-[#3A3A3A] underline-offset-4 hover:text-[#F5F5F5]"
                      >
                        Refund Policy
                      </Link>{' '}
                      &amp;{' '}
                      <Link
                        href="/terms"
                        className="text-[#CCCCCC] underline decoration-[#3A3A3A] underline-offset-4 hover:text-[#F5F5F5]"
                      >
                        Terms
                      </Link>
                      .
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Honest Checkout Gateway Readiness State */}
              {reservation ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-6 border border-[#3A3A3A] bg-[#121212] p-6"
                >
                  <div className="flex items-center gap-2 text-[#F5F5F5]">
                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <p className="font-mono text-xs tracking-[0.16em] uppercase">
                      Booking Summary Prepared · {reservation.referenceId}
                    </p>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-[#CCCCCC]">
                    Prepared for <span className="text-[#F5F5F5]">{reservation.intent.attendeeName}</span>{' '}
                    — {reservation.intent.quantity} × {reservation.categoryName} (Subtotal{' '}
                    <span className="font-mono tabular-nums text-[#F5F5F5]">
                      {formatInr(reservation.subtotalInr)}
                    </span>
                    {reservation.convenienceFeeInr > 0 ? (
                      <>
                        {' '}+ Convenience Fee{' '}
                        <span className="font-mono tabular-nums text-[#F5F5F5]">
                          {formatInr(reservation.convenienceFeeInr)}
                        </span>
                      </>
                    ) : null}{' '}
                    = Total{' '}
                    <span className="font-mono tabular-nums text-[#F5F5F5]">
                      {formatInr(reservation.totalAmountInr)}
                    </span>
                    ).
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-[#888888]">
                    Online checkout is disabled until CHENAB Media selects an approved payment
                    gateway and completes merchant verification. No payment has been charged and no
                    card or UPI details were collected. Once ticketing opens for official dates,
                    checkout will issue your digital QR pass by email.
                  </p>
                </div>
              ) : null}
            </form>
          </div>
        </div>
      </section>
    </>
  );
}
