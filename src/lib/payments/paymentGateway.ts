import type { TicketBookingInput, TicketOrderSummary } from '../../types/domain';

/**
 * Provider-Independent Payment Gateway Interface
 *
 * Intentionally decoupled from any single payment processor so CHENAB Media can
 * connect an approved gateway once merchant onboarding, bank verification, and
 * server-side checkout routes are explicitly enabled.
 *
 * Security invariants:
 * - No secret keys or webhook secrets may ever exist in client code or VITE_* env vars.
 * - No card, bank, or UPI instrument details are collected or stored in browser state.
 * - Authoritative pricing, inventory locks, and signature verification run strictly server-side.
 */

export type PaymentGatewayMode = 'approval-pending' | 'configured';

export type PaymentProviderId = string;

export interface PaymentGatewayStatus {
  provider: PaymentProviderId | null;
  providerLabel: string;
  configured: boolean;
  checkoutEnabled: boolean;
  mode: PaymentGatewayMode;
  message: string;
}

export interface TicketPaymentOrderIntent {
  provider: PaymentProviderId | null;
  eventId: string;
  categoryId: string;
  quantity: number;
  amountInr: number;
  amountSubunitsPaise: number;
  currency: 'INR';
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
}

export interface PaymentGatewayClientConfig {
  provider?: string;
  checkoutEnabled?: boolean;
}

export interface PaymentGatewayAdapter {
  readonly providerId: PaymentProviderId;
  readonly displayName: string;
  getStatus(config?: PaymentGatewayClientConfig): PaymentGatewayStatus;
  buildOrderIntent(
    eventId: string,
    booking: TicketBookingInput,
    summary: TicketOrderSummary
  ): TicketPaymentOrderIntent;
}

export class UnselectedPaymentGatewayAdapter implements PaymentGatewayAdapter {
  readonly providerId = 'unselected';
  readonly displayName = 'Not yet selected';

  getStatus(): PaymentGatewayStatus {
    return {
      provider: null,
      providerLabel: this.displayName,
      configured: false,
      checkoutEnabled: false,
      mode: 'approval-pending',
      message:
        'Online ticketing checkout is disabled until an approved payment gateway and merchant verification are completed. No payment is processed or stored here.',
    };
  }

  buildOrderIntent(
    eventId: string,
    booking: TicketBookingInput,
    summary: TicketOrderSummary
  ): TicketPaymentOrderIntent {
    return buildProviderNeutralOrderIntent(eventId, booking, summary, null);
  }
}

export const unselectedPaymentGatewayAdapter = new UnselectedPaymentGatewayAdapter();

export function buildProviderNeutralOrderIntent(
  eventId: string,
  booking: TicketBookingInput,
  summary: TicketOrderSummary,
  provider: PaymentProviderId | null = null
): TicketPaymentOrderIntent {
  const payableInr =
    summary.totalAmountInr !== undefined ? summary.totalAmountInr : summary.subtotalInr;
  const payablePaise =
    summary.totalAmountPaise !== undefined
      ? summary.totalAmountPaise
      : Math.round(payableInr * 100);
  return {
    provider,
    eventId,
    categoryId: booking.categoryId,
    quantity: summary.quantity,
    amountInr: payableInr,
    amountSubunitsPaise: payablePaise,
    currency: 'INR',
    attendeeName: booking.attendeeName.trim(),
    attendeeEmail: booking.attendeeEmail.trim(),
    attendeePhone: booking.attendeePhone.trim(),
  };
}

export function getActivePaymentGatewayStatus(
  config?: PaymentGatewayClientConfig
): PaymentGatewayStatus {
  const envConfig = config ?? readClientPaymentConfig();
  const provider = (envConfig.provider ?? '').trim().toLowerCase();

  // Live checkout stays disabled unless an approved provider and explicit flag are configured.
  if (provider.length > 0 && envConfig.checkoutEnabled === true) {
    return {
      provider,
      providerLabel: provider,
      configured: true,
      checkoutEnabled: false, // Server route activation is still required before live capture.
      mode: 'configured',
      message: `Payment provider "${provider}" is configured in read-only mode awaiting backend checkout activation.`,
    };
  }

  return unselectedPaymentGatewayAdapter.getStatus();
}

function readClientPaymentConfig(): PaymentGatewayClientConfig {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return {
      provider: meta.env?.VITE_PAYMENT_PROVIDER ?? '',
      checkoutEnabled: meta.env?.VITE_PAYMENT_CHECKOUT_ENABLED === 'true',
    };
  } catch {
    return {
      provider: '',
      checkoutEnabled: false,
    };
  }
}

export interface ServerPaymentConfig {
  provider: 'cashfree' | null;
  environment: 'sandbox' | 'production';
  configured: boolean;
  checkoutEnabled: boolean;
  mode: PaymentGatewayMode;
  message: string;
}

export async function fetchServerPaymentConfig(): Promise<ServerPaymentConfig | null> {
  try {
    const { resolveApiUrl } = await import('../apiUrl');
    const response = await fetch(resolveApiUrl('/api/tickets/config'), {
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as Partial<ServerPaymentConfig>;
    return {
      provider: data.provider === 'cashfree' ? 'cashfree' : null,
      environment: data.environment === 'production' ? 'production' : 'sandbox',
      configured: Boolean(data.configured),
      checkoutEnabled: Boolean(data.checkoutEnabled),
      mode: data.mode === 'configured' ? 'configured' : 'approval-pending',
      message:
        typeof data.message === 'string' && data.message.trim()
          ? data.message
          : unselectedPaymentGatewayAdapter.getStatus().message,
    };
  } catch {
    return null;
  }
}

