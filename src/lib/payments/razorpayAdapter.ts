import type { TicketBookingInput, TicketOrderSummary } from '../../types/domain';

/**
 * Separated Razorpay Integration Layer
 *
 * Intentionally decoupled from UI components so live Razorpay Checkout can be
 * connected once CHENAB Media merchant KYC and server-side order creation API
 * routes are enabled.
 *
 * Security notes:
 * - Only the public Razorpay Key ID (VITE_RAZORPAY_KEY_ID) belongs in client env.
 * - Razorpay Key Secret MUST remain strictly server-side (e.g. Cloudflare Worker /
 *   Vercel Serverless Function) for order creation and webhook signature verification.
 * - Never collect or store payment instrument details in browser state or localStorage.
 */

export interface PaymentGatewayStatus {
  provider: 'razorpay';
  configured: boolean;
  mode: 'merchant-pending' | 'ready';
  message: string;
}

export interface RazorpayOrderIntent {
  eventId: string;
  categoryId: string;
  quantity: number;
  amountSubunitsPaise: number;
  currency: 'INR';
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
}

export function getRazorpayGatewayStatus(publicKeyId?: string): PaymentGatewayStatus {
  const key = (publicKeyId ?? readPublicKeyId()).trim();

  if (key.length > 0 && key.startsWith('rzp_')) {
    return {
      provider: 'razorpay',
      configured: true,
      mode: 'ready',
      message: 'Razorpay public key detected. Connect your backend /api/tickets/create-order endpoint to launch checkout.',
    };
  }

  return {
    provider: 'razorpay',
    configured: false,
    mode: 'merchant-pending',
    message:
      'Online checkout via Razorpay will activate after merchant verification. No payment is processed or stored here.',
  };
}

export function buildRazorpayOrderIntent(
  eventId: string,
  booking: TicketBookingInput,
  summary: TicketOrderSummary
): RazorpayOrderIntent {
  return {
    eventId,
    categoryId: booking.categoryId,
    quantity: summary.quantity,
    amountSubunitsPaise: summary.subtotalInr * 100,
    currency: 'INR',
    attendeeName: booking.attendeeName.trim(),
    attendeeEmail: booking.attendeeEmail.trim(),
    attendeePhone: booking.attendeePhone.trim(),
  };
}

function readPublicKeyId(): string {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return meta.env?.VITE_RAZORPAY_KEY_ID ?? '';
  } catch {
    return '';
  }
}
