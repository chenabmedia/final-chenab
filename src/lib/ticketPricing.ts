import type {
  ConvenienceFeeApplication,
  ConvenienceFeeConfig,
  ConvenienceFeeType,
  TicketCategory,
} from '../types/domain';

export type { ConvenienceFeeApplication, ConvenienceFeeConfig, ConvenienceFeeType };

export const MAX_FIXED_CONVENIENCE_FEE_INR = 10_000;
export const MAX_PERCENT_CONVENIENCE_FEE = 100;

export const DEFAULT_CONVENIENCE_FEE_CONFIG: ConvenienceFeeConfig = {
  enabled: true,
  type: 'fixed',
  value: 10,
  application: 'per_ticket',
};

export const FEE_DISABLED_CONFIG: ConvenienceFeeConfig = {
  enabled: false,
  type: 'fixed',
  value: 0,
  application: 'per_ticket',
};

/**
 * Editable default tier presets offered inside the CHENAB Admin Portal.
 * Never silently injected as fake public prices on the checkout page.
 */
export const DEFAULT_TICKET_TIER_PRESETS: ReadonlyArray<{
  id: string;
  name: string;
  description: string;
  priceInr: number;
  availableQuantity: number;
  maxPerOrder: number;
}> = [
  {
    id: 'standard',
    name: 'Standard',
    description: 'General admission entry pass.',
    priceInr: 149,
    availableQuantity: 100,
    maxPerOrder: 10,
  },
  {
    id: 'premium',
    name: 'Premium',
    description: 'Preferred viewing section entry pass.',
    priceInr: 249,
    availableQuantity: 50,
    maxPerOrder: 10,
  },
  {
    id: 'vip',
    name: 'VIP',
    description: 'Priority entry and VIP access pass.',
    priceInr: 329,
    availableQuantity: 25,
    maxPerOrder: 6,
  },
];

export interface TicketPricingBreakdown {
  unitPriceInr: number;
  unitPricePaise: number;
  quantity: number;
  subtotalInr: number;
  subtotalPaise: number;
  convenienceFeeEnabled: boolean;
  convenienceFeeType: ConvenienceFeeType;
  convenienceFeeApplication: ConvenienceFeeApplication;
  convenienceFeeValue: number;
  convenienceFeePerUnitPaise: number;
  convenienceFeePaise: number;
  convenienceFeeInr: number;
  totalAmountPaise: number;
  totalAmountInr: number;
  currency: 'INR';
}

export function inrToPaise(amountInr: number): number {
  return Math.round(Number(amountInr) * 100);
}

export function paiseToInr(paise: number): number {
  return Math.round(Number(paise)) / 100;
}

export function roundInrTwoDecimals(amountInr: number): number {
  return paiseToInr(inrToPaise(amountInr));
}

export function isValidConvenienceFeeType(value: unknown): value is ConvenienceFeeType {
  return value === 'fixed' || value === 'percentage';
}

export function isValidConvenienceFeeApplication(
  value: unknown
): value is ConvenienceFeeApplication {
  return value === 'per_ticket' || value === 'per_booking';
}

/**
 * Normalizes a persisted or missing convenience fee configuration.
 * When missing on older Firestore documents, defaults to CHENAB's standard
 * enabled ₹10 fixed fee per ticket.
 */
export function normalizeConvenienceFeeConfig(raw: unknown): ConvenienceFeeConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_CONVENIENCE_FEE_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_CONVENIENCE_FEE_CONFIG.enabled;
  const type: ConvenienceFeeType = isValidConvenienceFeeType(obj.type)
    ? obj.type
    : DEFAULT_CONVENIENCE_FEE_CONFIG.type;
  const application: ConvenienceFeeApplication = isValidConvenienceFeeApplication(obj.application)
    ? obj.application
    : DEFAULT_CONVENIENCE_FEE_CONFIG.application;

  const parsedValue = Number(obj.value);
  const maxVal = type === 'percentage' ? MAX_PERCENT_CONVENIENCE_FEE : MAX_FIXED_CONVENIENCE_FEE_INR;
  const value =
    Number.isFinite(parsedValue) && parsedValue >= 0
      ? Math.min(maxVal, roundInrTwoDecimals(parsedValue))
      : DEFAULT_CONVENIENCE_FEE_CONFIG.value;

  return {
    enabled,
    type,
    value,
    application,
  };
}

/**
 * Performs all ticket pricing and convenience fee calculations strictly in
 * integer paise to prevent IEEE-754 floating-point precision drift.
 */
export function calculateTicketPricingPaise(input: {
  unitPriceInr: number;
  quantity: number;
  feeConfig?: ConvenienceFeeConfig | null;
}): TicketPricingBreakdown {
  const safeQuantity = Math.max(0, Math.floor(Number(input.quantity) || 0));
  const unitPricePaise = Math.max(0, inrToPaise(input.unitPriceInr));
  const subtotalPaise = unitPricePaise * safeQuantity;
  const fee =
    input.feeConfig !== undefined && input.feeConfig !== null
      ? normalizeConvenienceFeeConfig(input.feeConfig)
      : { ...DEFAULT_CONVENIENCE_FEE_CONFIG };

  let convenienceFeePerUnitPaise = 0;
  let convenienceFeePaise = 0;

  if (fee.enabled && fee.value > 0 && safeQuantity > 0) {
    if (fee.type === 'fixed') {
      const fixedPaise = inrToPaise(fee.value);
      if (fee.application === 'per_ticket') {
        convenienceFeePerUnitPaise = fixedPaise;
        convenienceFeePaise = fixedPaise * safeQuantity;
      } else {
        convenienceFeePaise = fixedPaise;
      }
    } else {
      // Percentage value converted to integer basis points (1% = 100 bps, 0.01% = 1 bp)
      const rateBps = Math.round(fee.value * 100);
      if (fee.application === 'per_ticket') {
        convenienceFeePerUnitPaise = Math.round((unitPricePaise * rateBps) / 10_000);
        convenienceFeePaise = convenienceFeePerUnitPaise * safeQuantity;
      } else {
        convenienceFeePaise = Math.round((subtotalPaise * rateBps) / 10_000);
      }
    }
  }

  const totalAmountPaise = subtotalPaise + convenienceFeePaise;

  return {
    unitPriceInr: paiseToInr(unitPricePaise),
    unitPricePaise,
    quantity: safeQuantity,
    subtotalInr: paiseToInr(subtotalPaise),
    subtotalPaise,
    convenienceFeeEnabled: fee.enabled,
    convenienceFeeType: fee.type,
    convenienceFeeApplication: fee.application,
    convenienceFeeValue: fee.value,
    convenienceFeePerUnitPaise,
    convenienceFeePaise,
    convenienceFeeInr: paiseToInr(convenienceFeePaise),
    totalAmountPaise,
    totalAmountInr: paiseToInr(totalAmountPaise),
    currency: 'INR',
  };
}

export function formatInrExact(amount: number): string {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) return '₹0';
  const paise = Math.round(numeric * 100);
  const hasDecimals = paise % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

export function formatConvenienceFeeLabel(config: ConvenienceFeeConfig): string {
  if (!config.enabled) return 'Disabled';
  const scope = config.application === 'per_ticket' ? 'per ticket' : 'per booking';
  if (config.type === 'percentage') {
    return `${config.value}% ${scope}`;
  }
  return `${formatInrExact(config.value)} ${scope}`;
}

export function buildDefaultTicketCategories(): TicketCategory[] {
  return DEFAULT_TICKET_TIER_PRESETS.map((preset) => ({ ...preset }));
}
