export type ReleaseType = 'Single' | 'EP' | 'Album';

export interface ReleaseTrack {
  number: string;
  title: string;
  duration: string;
}

export interface ReleaseItem {
  id: string;
  catalogNumber: string;
  title: string;
  artistName: string;
  artistSlug: string;
  featuredArtists?: string[];
  featuredArtistSlugs?: string[];
  releaseType: ReleaseType;
  releaseDate: string;
  streamingUrl: string;
  streamingLabel: string;
  coverImage?: string;
  artworkPlate?: 'plate-01' | 'plate-02' | 'plate-03' | 'plate-04';
  notes: string;
  credits?: string;
  tracks: ReleaseTrack[];
  isSamplePlaceholder?: boolean;
}

export interface ArtistProfile {
  id: string;
  slug: string;
  name: string;
  discipline: string;
  origin: string;
  portraitImage?: string;
  portraitPlate?: 'studio-01' | 'studio-02' | 'studio-03';
  bio: string;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    youtube?: string;
  };
  isSamplePlaceholder?: boolean;
}

export type EventStatus = 'Announced' | 'Tickets Pending' | 'Tickets Live' | 'Archive';

export interface EventItem {
  id: string;
  slug: string;
  title: string;
  date: string;
  time: string;
  venue: string;
  city: string;
  status: EventStatus;
  posterImage?: string;
  description: string;
  ticketPath: string;
  lineupNote: string;
  isSamplePlaceholder?: boolean;
}

export type ConvenienceFeeType = 'fixed' | 'percentage';

export type ConvenienceFeeApplication = 'per_ticket' | 'per_booking';

export interface ConvenienceFeeConfig {
  enabled: boolean;
  type: ConvenienceFeeType;
  value: number;
  application: ConvenienceFeeApplication;
}

export interface TicketCategory {
  id: string;
  name: string;
  description: string;
  priceInr: number;
  availableQuantity: number;
  maxPerOrder: number;
}

export interface TicketedEvent {
  id: string;
  title: string;
  subtitle: string;
  associatedEventId?: string;
  description?: string;
  showStatus?: EventStatus;
  date: string;
  doorsOpen: string;
  venueName: string;
  venueAddress: string;
  ageRestriction: string;
  posterImage: string;
  bookingNotes: string[];
  categories: TicketCategory[];
  convenienceFee?: ConvenienceFeeConfig;
  isSamplePlaceholder?: boolean;
}

export interface DemoSubmissionInput {
  artistName: string;
  email: string;
  location: string;
  projectTitle: string;
  streamingLink: string;
  genreOrStyle: string;
  notes: string;
  rightsConfirmed: boolean;
}

export interface DemoSubmissionRecord extends DemoSubmissionInput {
  referenceId: string;
  submittedAt: string;
}

export interface ContactInquiryInput {
  name: string;
  email: string;
  department: 'General' | 'Press & Media' | 'Booking & Events' | 'Demos & A&R' | 'Business & Legal';
  subject: string;
  message: string;
}

export interface ContactInquiryRecord extends ContactInquiryInput {
  referenceId: string;
  submittedAt: string;
}

export interface TicketBookingInput {
  categoryId: string;
  quantity: number;
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
}

export interface TicketOrderSummary {
  categoryName: string;
  unitPriceInr: number;
  quantity: number;
  subtotalInr: number;
  convenienceFeeEnabled?: boolean;
  convenienceFeeType?: ConvenienceFeeType;
  convenienceFeeApplication?: ConvenienceFeeApplication;
  convenienceFeeValue?: number;
  convenienceFeeInr?: number;
  totalAmountInr?: number;
  totalAmountPaise?: number;
  currency: 'INR';
}

/**
 * Future Expansion Domain Contracts
 * Prepared for upcoming artist dashboards, admin operations,
 * contracts, royalty statements, QR ticket validation, and provider-independent online checkout.
 */
export interface FutureArtistAccount {
  accountId: string;
  artistId: string;
  role: 'artist' | 'manager' | 'admin';
  verified: boolean;
}

export interface FutureRoyaltyStatement {
  statementId: string;
  artistId: string;
  periodLabel: string;
  grossAmountInr: number;
  netPayableInr: number;
  status: 'draft' | 'issued' | 'paid';
}

export interface FutureDigitalAgreement {
  contractId: string;
  artistId: string;
  agreementType: 'distribution' | 'recording' | 'publishing' | 'event';
  signedAt?: string;
}

export interface FutureTicketValidationPayload {
  ticketCode: string;
  eventId: string;
  categoryId: string;
  issuedTo: string;
  signatureHash: string;
}
