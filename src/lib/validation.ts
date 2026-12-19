import type {
  ContactInquiryInput,
  ConvenienceFeeConfig,
  DemoSubmissionInput,
  ReleaseItem,
  ReleaseType,
  TicketBookingInput,
  TicketCategory,
  TicketOrderSummary,
} from '../types/domain';
import { calculateTicketPricingPaise, formatInrExact } from './ticketPricing';

export type ValidationErrors<T> = Partial<Record<keyof T, string>>;

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_PATTERN = /^[+\d][\d\s-]{8,16}$/;

export function isValidEmailAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 5 || trimmed.length > 160) return false;
  return EMAIL_PATTERN.test(trimmed);
}

export function isValidHttpUrl(value: string): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1200 || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function validateDemoSubmission(
  input: DemoSubmissionInput
): ValidationErrors<DemoSubmissionInput> {
  const errors: ValidationErrors<DemoSubmissionInput> = {};

  if (!input.artistName.trim() || input.artistName.trim().length < 2) {
    errors.artistName = 'Enter your artist or project name.';
  }

  if (!EMAIL_PATTERN.test(input.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }

  if (!input.location.trim()) {
    errors.location = 'Enter your city or region.';
  }

  if (!input.projectTitle.trim()) {
    errors.projectTitle = 'Enter the track or project title.';
  }

  if (!isValidHttpUrl(input.streamingLink)) {
    errors.streamingLink = 'Provide a valid streaming link starting with https://.';
  }

  if (!input.genreOrStyle.trim()) {
    errors.genreOrStyle = 'Describe your sound or genre briefly.';
  }

  if (!input.rightsConfirmed) {
    errors.rightsConfirmed = 'Confirm that you hold rights to the submitted material.';
  }

  return errors;
}

export function validateContactInquiry(
  input: ContactInquiryInput
): ValidationErrors<ContactInquiryInput> {
  const errors: ValidationErrors<ContactInquiryInput> = {};

  if (!input.name.trim() || input.name.trim().length < 2) {
    errors.name = 'Enter your full name.';
  }

  if (!EMAIL_PATTERN.test(input.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }

  if (!input.subject.trim() || input.subject.trim().length < 3) {
    errors.subject = 'Enter a short subject line.';
  }

  if (!input.message.trim() || input.message.trim().length < 15) {
    errors.message = 'Provide at least 15 characters so we can route your inquiry properly.';
  }

  return errors;
}

export function filterReleases(
  releases: ReleaseItem[],
  selectedType: 'All' | ReleaseType,
  searchQuery: string
): ReleaseItem[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return releases.filter((release) => {
    const matchesType = selectedType === 'All' || release.releaseType === selectedType;
    if (!matchesType) return false;

    if (!normalizedQuery) return true;

    return (
      release.title.toLowerCase().includes(normalizedQuery) ||
      release.artistName.toLowerCase().includes(normalizedQuery) ||
      (release.featuredArtists?.some((name) => name.toLowerCase().includes(normalizedQuery)) ??
        false) ||
      release.catalogNumber.toLowerCase().includes(normalizedQuery) ||
      release.releaseType.toLowerCase().includes(normalizedQuery)
    );
  });
}

export function calculateTicketOrder(
  categories: TicketCategory[],
  categoryId: string,
  requestedQuantity: number,
  feeConfig?: ConvenienceFeeConfig | null
): TicketOrderSummary | null {
  const category = categories.find((item) => item.id === categoryId);
  if (!category) return null;

  const maxAllowed = Math.min(category.maxPerOrder, category.availableQuantity);
  if (maxAllowed <= 0) return null;

  const safeQuantity = Math.max(1, Math.min(Math.floor(requestedQuantity), maxAllowed));
  const breakdown = calculateTicketPricingPaise({
    unitPriceInr: category.priceInr,
    quantity: safeQuantity,
    feeConfig,
  });

  return {
    categoryName: category.name,
    unitPriceInr: breakdown.unitPriceInr,
    quantity: breakdown.quantity,
    subtotalInr: breakdown.subtotalInr,
    convenienceFeeEnabled: breakdown.convenienceFeeEnabled,
    convenienceFeeType: breakdown.convenienceFeeType,
    convenienceFeeApplication: breakdown.convenienceFeeApplication,
    convenienceFeeValue: breakdown.convenienceFeeValue,
    convenienceFeeInr: breakdown.convenienceFeeInr,
    totalAmountInr: breakdown.totalAmountInr,
    totalAmountPaise: breakdown.totalAmountPaise,
    currency: 'INR',
  };
}

export function validateTicketBooking(
  input: TicketBookingInput,
  categories: TicketCategory[]
): ValidationErrors<TicketBookingInput> {
  const errors: ValidationErrors<TicketBookingInput> = {};
  const category = categories.find((item) => item.id === input.categoryId);

  if (!category) {
    errors.categoryId = 'Select an available ticket category.';
  } else {
    const maxAllowed = Math.min(category.maxPerOrder, category.availableQuantity);
    if (input.quantity < 1 || input.quantity > maxAllowed) {
      errors.quantity = `Select between 1 and ${maxAllowed} tickets for this category.`;
    }
  }

  if (!input.attendeeName.trim() || input.attendeeName.trim().length < 2) {
    errors.attendeeName = 'Enter the attendee full name (matches photo ID).';
  }

  if (!EMAIL_PATTERN.test(input.attendeeEmail.trim())) {
    errors.attendeeEmail = 'Enter a valid email address for ticket delivery.';
  }

  if (!PHONE_PATTERN.test(input.attendeePhone.trim())) {
    errors.attendeePhone = 'Enter a valid phone number (10+ digits).';
  }

  return errors;
}

export function formatInr(amount: number): string {
  return formatInrExact(amount);
}

export function createReferenceCode(prefix: 'CHN-DEMO' | 'CHN-MSG' | 'CHN-TKT'): string {
  const segment = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = Date.now().toString().slice(-4);
  return `${prefix}-${stamp}${segment}`;
}
