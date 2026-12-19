import type {
  ArtistProfile,
  DemoSubmissionInput,
  EventItem,
  ReleaseItem,
  TicketedEvent,
} from './domain';

export const MEDIA_CATEGORIES = [
  'Artist photographs',
  'Release artwork',
  'Event posters',
  'Homepage banners',
  'Promotional graphics',
  'General media',
] as const;

export type MediaCategory = (typeof MEDIA_CATEGORIES)[number];

export type AssociatedEntityType =
  | 'none'
  | 'artist'
  | 'release'
  | 'event'
  | 'homepage'
  | 'about'
  | 'promo';

export type PublishStatus = 'draft' | 'published' | 'archived';

export type AdminRole = 'super_admin' | 'admin' | 'editor';

export type DemoReviewStatus = 'new' | 'reviewing' | 'shortlisted' | 'archived';

export type TicketOrderStatus = 'pending' | 'confirmed' | 'checked_in' | 'cancelled' | 'refunded';

export type PaymentTransactionStatus =
  | 'pending'
  | 'authorized'
  | 'captured'
  | 'failed'
  | 'refund_requested'
  | 'refunded';

export type PaymentReconciliationStatus =
  | 'unreconciled'
  | 'matched'
  | 'mismatch'
  | 'resolved';

export interface MediaItem {
  id: string;
  imagekitFileId: string;
  originalFilename: string;
  displayName: string;
  url: string;
  thumbnailUrl: string;
  fileType: string;
  fileSize: number;
  width: number;
  height: number;
  category: MediaCategory;
  folder: string;
  associatedEntityType: AssociatedEntityType;
  associatedEntityId: string;
  uploadedAt: string;
  uploadedBy: string;
  uploadedByUid?: string;
  storageProvider: 'imagekit' | 'local-preview';
}

export interface CmsRelease extends ReleaseItem {
  coverMediaId?: string;
  publishStatus?: PublishStatus;
  sortOrder?: number;
}

export interface CmsArtist extends ArtistProfile {
  portraitMediaId?: string;
  publishStatus?: PublishStatus;
  sortOrder?: number;
}

export interface CmsEvent extends EventItem {
  posterMediaId?: string;
  publishStatus?: PublishStatus;
  sortOrder?: number;
}

export interface CmsTicketedEvent extends TicketedEvent {
  posterMediaId?: string;
}

export interface CmsPromoGraphic {
  id: string;
  title: string;
  subtitle: string;
  mediaId: string;
  imageUrl: string;
  linkPath: string;
}

export interface CmsHomepageContent {
  kicker?: string;
  headline?: string;
  subtitle?: string;
  primaryCtaLabel?: string;
  secondaryCtaLabel?: string;
  aboutHeading?: string;
  aboutLead?: string;
  aboutBody?: string;
  demoHeading?: string;
  demoBody?: string;
}

export interface CmsAboutPillar {
  index: string;
  title: string;
  body: string;
}

export interface CmsAboutContent {
  headline?: string;
  description?: string;
  leadParagraph?: string;
  bodyParagraph?: string;
  pillars?: CmsAboutPillar[];
}

export interface CmsSiteSettings {
  brandName?: string;
  tagline?: string;
  location?: string;
  contactEmail?: string;
  instagramUrl?: string;
  youtubeUrl?: string;
  spotifyUrl?: string;
}

export interface CmsState {
  homepageHero: {
    mediaId: string;
    imageUrl: string;
    alt: string;
  };
  aboutVisual: {
    mediaId: string;
    imageUrl: string;
    alt: string;
    caption: string;
  };
  promotionalGraphics: CmsPromoGraphic[];
  releases: CmsRelease[];
  artists: CmsArtist[];
  events: CmsEvent[];
  ticketedEvent: CmsTicketedEvent;
  homepageContent?: CmsHomepageContent;
  aboutContent?: CmsAboutContent;
  siteSettings?: CmsSiteSettings;
  publishStatus?: PublishStatus;
  publishedAt?: string;
  updatedBy?: string;
  updatedAt: string;
}

export interface AdminAccount {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  active: boolean;
  addedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: AdminRole | string;
  summary: string;
  createdAt: string;
}

export interface DemoSubmissionEntry extends DemoSubmissionInput {
  id: string;
  referenceId: string;
  reviewStatus: DemoReviewStatus;
  reviewerNotes?: string;
  submittedAt: string;
  createdAt: string;
}

export type IssuedTicketStatus = 'valid' | 'checked_in' | 'cancelled' | 'refunded';

export interface IssuedTicketRecord {
  id: string;
  orderId: string;
  orderReferenceId: string;
  paymentTransactionId: string;
  eventId: string;
  eventTitle: string;
  eventDate?: string;
  venueName?: string;
  categoryId: string;
  categoryName: string;
  seatNumber: number;
  attendeeName: string;
  attendeeEmail: string;
  status: IssuedTicketStatus;
  checkedInAt?: string;
  checkedInBy?: string;
  refundedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TicketOrderRecord {
  id: string;
  referenceId: string;
  idempotencyKey?: string;
  eventId: string;
  eventTitle: string;
  categoryId: string;
  categoryName: string;
  quantity: number;
  unitPriceInr: number;
  unitPricePaise?: number;
  subtotalInr?: number;
  subtotalPaise?: number;
  convenienceFeeEnabled?: boolean;
  convenienceFeeType?: 'fixed' | 'percentage';
  convenienceFeeApplication?: 'per_ticket' | 'per_booking';
  convenienceFeeValue?: number;
  convenienceFeeInr?: number;
  convenienceFeePaise?: number;
  totalAmountInr: number;
  totalAmountPaise?: number;
  currency: 'INR';
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
  status: TicketOrderStatus;
  paymentStatus: PaymentTransactionStatus;
  paymentTransactionId?: string;
  paymentSessionId?: string;
  provider?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  reservationExpiresAt?: string;
  inventoryReleased?: boolean;
  ticketIds?: string[];
  emailSentAt?: string;
  emailMessageId?: string;
  emailDeliveryStatus?: 'pending' | 'sent' | 'failed' | 'skipped';
  failureReason?: string;
  internalNotes?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface PaymentTransactionRecord {
  id: string;
  orderId: string;
  orderReferenceId: string;
  provider: string;
  providerOrderId: string;
  providerPaymentId: string;
  paymentSessionId?: string;
  cashfreeEnv?: 'sandbox' | 'production';
  ticketSubtotalInr?: number;
  ticketSubtotalPaise?: number;
  convenienceFeeInr?: number;
  convenienceFeePaise?: number;
  amountInr: number;
  amountPaise?: number;
  cashfreeProcessingFeeInr?: number;
  netSettlementInr?: number;
  currency: 'INR';
  status: PaymentTransactionStatus;
  reconciliationStatus: PaymentReconciliationStatus;
  refundReferenceId?: string;
  refundStatus?: string;
  refundAmountInr?: number;
  refundReason?: string;
  refundNotes?: string;
  lastVerifiedAt?: string;
  failureReason?: string;
  customerEmail: string;
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface MigrationCounts {
  sitePages: number;
  artists: number;
  releases: number;
  events: number;
  mediaLibrary: number;
  admins: number;
}

export interface MigrationSummary {
  migrated: boolean;
  via: 'admin-sdk' | 'client-sdk';
  created: MigrationCounts;
  skipped: MigrationCounts;
  excludedSamples: {
    artists: number;
    releases: number;
    events: number;
    mediaLibrary: number;
    sitePagesExcluded: boolean;
  };
  sourceFound: {
    localCmsFile: boolean;
    localMediaFile: boolean;
  };
}

export interface MigrationDryRunReport {
  dryRun: true;
  via: 'admin-sdk' | 'client-sdk';
  projectId: string;
  firestoreDatabaseId: string;
  sourceFound: {
    localCmsFile: boolean;
    localMediaFile: boolean;
    sampleCatalogExcluded: true;
  };
  wouldCreate: {
    sitePages: string[];
    artists: string[];
    releases: string[];
    events: string[];
    mediaLibrary: string[];
    admins: string[];
  };
  wouldSkipExisting: {
    sitePages: string[];
    artists: string[];
    releases: string[];
    events: string[];
    mediaLibrary: string[];
    admins: string[];
  };
  excludedSampleIds: {
    artists: string[];
    releases: string[];
    events: string[];
    mediaLibrary: string[];
    sitePagesExcluded: boolean;
  };
  totalWouldCreate: number;
  hasAuthenticCatalogData: boolean;
}

export interface AdminAuthStatus {
  projectId: string;
  firestoreDatabaseId: string;
  runtimeMode?: 'production' | 'preview';
  clientFallbackAllowed?: boolean;
  authenticated: boolean;
  authorized: boolean;
  uid?: string;
  email?: string;
  adminLabel?: string;
  role?: AdminRole;
  imagekitConfigured: boolean;
  imagekitEndpointHost?: string;
  adminSdkFirestoreReady: boolean;
  adminSdkFirestoreError?: string;
}
