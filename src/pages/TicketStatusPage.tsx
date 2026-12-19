import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Ticket,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { resolveApiUrl } from '../lib/apiUrl';
import {
  loadTicketSession,
  openCashfreeCheckout,
  type CashfreeCheckoutMode,
} from '../lib/payments/cashfreeSdk';
import { Link } from '../lib/router';
import { formatInr } from '../lib/validation';

interface VerifiedOrderResponse {
  ok: boolean;
  orderId: string;
  referenceId: string;
  status: 'pending' | 'confirmed' | 'checked_in' | 'cancelled' | 'refunded';
  paymentStatus: 'pending' | 'captured' | 'failed' | 'refund_requested' | 'refunded';
  eventTitle: string;
  categoryName: string;
  quantity: number;
  unitPriceInr?: number;
  subtotalInr?: number;
  convenienceFeeEnabled?: boolean;
  convenienceFeeType?: 'fixed' | 'percentage';
  convenienceFeeApplication?: 'per_ticket' | 'per_booking';
  convenienceFeeValue?: number;
  convenienceFeeInr?: number;
  totalAmountInr: number;
  currency: 'INR';
  attendeeName: string;
  attendeeEmail: string;
  ticketIds: string[];
  emailDeliveryStatus?: 'pending' | 'sent' | 'failed';
  failureReason?: string;
  reservationExpiresAt?: string;
  environment: CashfreeCheckoutMode;
  canRetry: boolean;
}

export function TicketStatusPage() {
  const [orderId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('order_id')?.trim() ?? '';
  });

  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [order, setOrder] = useState<VerifiedOrderResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const verifyOrder = useCallback(async () => {
    if (!orderId) {
      setLoading(false);
      setError('Missing booking order reference in URL.');
      return;
    }

    const session = loadTicketSession(orderId);
    if (!session) {
      setLoading(false);
      setError(
        'This browser does not hold the verification token for this booking. If your payment succeeded, check your email for your confirmed QR passes.'
      );
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await fetch(resolveApiUrl('/api/tickets/verify-order'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          statusToken: session.statusToken,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as Partial<VerifiedOrderResponse> & {
        error?: string;
      };
      if (!response.ok || !data.ok) {
        throw new Error(data.error || 'Could not verify booking payment status.');
      }
      setOrder(data as VerifiedOrderResponse);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to verify payment status right now. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void verifyOrder();
  }, [verifyOrder]);

  const handleRetryPayment = async () => {
    const session = loadTicketSession(orderId);
    if (!session) {
      setError('Booking verification token unavailable. Please start a new booking.');
      return;
    }

    setRetrying(true);
    setError(null);
    try {
      const response = await fetch(resolveApiUrl('/api/tickets/retry-order'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          statusToken: session.statusToken,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        paymentSessionId?: string;
        environment?: CashfreeCheckoutMode;
        error?: string;
        code?: string;
      };

      if (!response.ok || !data.paymentSessionId) {
        if (data.code === 'ORDER_ALREADY_PAID') {
          await verifyOrder();
          return;
        }
        throw new Error(data.error || 'Unable to restart Cashfree payment session.');
      }

      await openCashfreeCheckout({
        paymentSessionId: data.paymentSessionId,
        environment: data.environment ?? 'sandbox',
        redirectTarget: '_modal',
      });
      await verifyOrder();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to open Cashfree checkout for retry.'
      );
    } finally {
      setRetrying(false);
    }
  };

  const isConfirmed = order?.status === 'confirmed' || order?.status === 'checked_in';
  const isRefunded = order?.status === 'refunded';
  const isFailed = order?.status === 'cancelled';

  return (
    <>
      <PageHeader
        kicker="Tickets · Verification"
        title={
          loading
            ? 'Verifying Booking'
            : isConfirmed
              ? 'Booking Confirmed'
              : isRefunded
                ? 'Booking Refunded'
                : isFailed
                  ? 'Payment Incomplete'
                  : 'Payment Pending'
        }
        description="Every booking is verified directly with Cashfree on our server before digital QR passes are issued."
        meta={order ? `${order.referenceId} · ${order.environment === 'sandbox' ? 'Sandbox Mode' : 'Verified'}` : undefined}
      />

      <section className="mx-auto max-w-[780px] px-6 py-16 lg:px-10 lg:py-24">
        {loading ? (
          <div
            role="status"
            className="border border-[#242424] bg-[#0D0D0D] p-10 text-center"
          >
            <RefreshCw className="mx-auto h-5 w-5 animate-spin text-[#CCCCCC]" aria-hidden="true" />
            <p className="mt-4 font-display text-lg text-[#F5F5F5]">
              Verifying payment with Cashfree...
            </p>
            <p className="mt-2 text-xs text-[#888888]">
              Do not close this page. Tickets are issued only after server-side confirmation.
            </p>
          </div>
        ) : null}

        {!loading && error ? (
          <div role="alert" className="border border-[#3A3A3A] bg-[#121212] p-8 space-y-5">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
              <div>
                <h2 className="font-display text-xl text-[#F5F5F5]">
                  Unable to Confirm Status
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#CCCCCC]">{error}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              {orderId ? (
                <button
                  type="button"
                  onClick={() => void verifyOrder()}
                  className="inline-flex min-h-[44px] items-center gap-2 bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Re-check Status
                </button>
              ) : null}
              <Link
                href="/ticket"
                className="inline-flex min-h-[44px] items-center border border-[#2E2E2E] px-5 py-2.5 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5]"
              >
                Back to Tickets
              </Link>
            </div>
          </div>
        ) : null}

        {!loading && !error && order ? (
          <div className="border border-[#242424] bg-[#0D0D0D] p-8 space-y-6">
            {order.environment === 'sandbox' ? (
              <p className="border border-[#2E2E2E] bg-[#141414] px-4 py-2.5 font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase">
                Cashfree Sandbox Mode · Test booking (no real money charged)
              </p>
            ) : null}

            <div className="flex items-start gap-3">
              {isConfirmed ? (
                <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
              ) : isFailed || isRefunded ? (
                <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
              ) : (
                <Clock className="mt-0.5 h-6 w-6 shrink-0 text-[#CCCCCC]" aria-hidden="true" />
              )}
              <div>
                <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">
                  {isConfirmed
                    ? 'Your tickets are confirmed.'
                    : isRefunded
                      ? 'This booking has been refunded.'
                      : isFailed
                        ? 'Payment was not completed.'
                        : 'Payment is awaiting confirmation.'}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#AAAAAA]">
                  {isConfirmed
                    ? order.emailDeliveryStatus === 'sent'
                      ? `Digital QR entry passes have been emailed to ${order.attendeeEmail}.`
                      : order.emailDeliveryStatus === 'failed'
                        ? `Your booking is confirmed, but email delivery to ${order.attendeeEmail} could not finish yet. Contact support@chenabmedia.in with reference ${order.referenceId}.`
                        : `Your booking is confirmed. Passes are being dispatched to ${order.attendeeEmail}.`
                    : isRefunded
                      ? 'All tickets issued for this booking have been invalidated and cannot be used for venue entry.'
                      : isFailed
                        ? order.failureReason ||
                          'No payment was captured and your reserved seats were released.'
                        : 'Cashfree has not finalized this transaction yet. Click Re-check Status in a few moments.'}
                </p>
              </div>
            </div>

            <dl className="divide-y divide-[#1E1E1E] border-t border-b border-[#1E1E1E] text-sm">
              <div className="flex justify-between gap-4 py-3">
                <dt className="text-[#888888]">Booking Reference</dt>
                <dd className="font-mono text-[#F5F5F5]">{order.referenceId}</dd>
              </div>
              <div className="flex justify-between gap-4 py-3">
                <dt className="text-[#888888]">Event</dt>
                <dd className="text-right text-[#F5F5F5]">{order.eventTitle}</dd>
              </div>
              <div className="flex justify-between gap-4 py-3">
                <dt className="text-[#888888]">Tickets</dt>
                <dd className="text-right text-[#F5F5F5]">
                  {order.categoryName} × {order.quantity}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-3">
                <dt className="text-[#888888]">Attendee</dt>
                <dd className="text-right text-[#F5F5F5]">{order.attendeeName}</dd>
              </div>
              {typeof order.subtotalInr === 'number' ? (
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-[#888888]">Ticket Subtotal</dt>
                  <dd className="font-mono tabular-nums text-[#F5F5F5]">
                    {formatInr(order.subtotalInr)}
                  </dd>
                </div>
              ) : null}
              {typeof order.convenienceFeeInr === 'number' && order.convenienceFeeInr > 0 ? (
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-[#888888]">Convenience Fee</dt>
                  <dd className="font-mono tabular-nums text-[#F5F5F5]">
                    {formatInr(order.convenienceFeeInr)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-4 py-3">
                <dt className="text-[#888888]">Total Amount</dt>
                <dd className="font-mono tabular-nums text-[#F5F5F5]">
                  {formatInr(order.totalAmountInr)}
                </dd>
              </div>
            </dl>

            {isConfirmed && order.ticketIds.length > 0 ? (
              <div>
                <p className="font-mono text-[11px] tracking-[0.16em] text-[#888888] uppercase">
                  Issued Pass IDs ({order.ticketIds.length})
                </p>
                <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {order.ticketIds.map((ticketId) => (
                    <li
                      key={ticketId}
                      className="flex items-center gap-2 border border-[#242424] bg-[#111111] px-3.5 py-2.5 font-mono text-xs text-[#F5F5F5]"
                    >
                      <Ticket className="h-3.5 w-3.5 shrink-0 text-[#999999]" aria-hidden="true" />
                      {ticketId}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {order.canRetry ? (
                <button
                  type="button"
                  disabled={retrying}
                  onClick={() => void handleRetryPayment()}
                  className="inline-flex min-h-[46px] items-center justify-center bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
                >
                  {retrying ? 'Opening Cashfree...' : 'Retry Payment'}
                </button>
              ) : null}

              {!isConfirmed && !isRefunded ? (
                <button
                  type="button"
                  onClick={() => void verifyOrder()}
                  className="inline-flex min-h-[46px] items-center gap-2 border border-[#2E2E2E] px-5 py-3 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Re-check Status
                </button>
              ) : null}

              <Link
                href="/events"
                className="inline-flex min-h-[46px] items-center border border-[#2E2E2E] px-5 py-3 text-xs font-medium tracking-[0.14em] text-[#CCCCCC] uppercase hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
              >
                View Events
              </Link>
            </div>
          </div>
        ) : null}
      </section>
    </>
  );
}
