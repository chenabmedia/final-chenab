import type { CmsState } from '../types/media';
import {
  isSampleArtist,
  isSampleEvent,
  isSampleImageReference,
  isSampleRelease,
} from './migrationFilter';
import { normalizeConvenienceFeeConfig } from './ticketPricing';

const EMPTY_TICKETED_EVENT: CmsState['ticketedEvent'] = {
  id: '',
  title: '',
  subtitle: '',
  date: '',
  doorsOpen: '',
  venueName: '',
  venueAddress: '',
  ageRestriction: '',
  posterImage: '',
  bookingNotes: [],
  categories: [],
  isSamplePlaceholder: false,
};

export function createEmptyTicketedEvent(): CmsState['ticketedEvent'] {
  return {
    ...EMPTY_TICKETED_EVENT,
    bookingNotes: [],
    categories: [],
  };
}

export function createEmptyPublishedCmsState(): CmsState {
  return {
    homepageHero: {
      mediaId: '',
      imageUrl: '',
      alt: '',
    },
    aboutVisual: {
      mediaId: '',
      imageUrl: '',
      alt: '',
      caption: '',
    },
    promotionalGraphics: [],
    releases: [],
    artists: [],
    events: [],
    ticketedEvent: {
      ...EMPTY_TICKETED_EVENT,
      bookingNotes: [],
      categories: [],
    },
    publishStatus: 'published',
    updatedAt: '',
  };
}

export function sanitizePublishedCmsForPublic(raw: CmsState | null | undefined): CmsState {
  if (!raw || typeof raw !== 'object') {
    return createEmptyPublishedCmsState();
  }

  const heroIsSample = isSampleImageReference(raw.homepageHero?.mediaId, raw.homepageHero?.imageUrl);
  const aboutIsSample = isSampleImageReference(raw.aboutVisual?.mediaId, raw.aboutVisual?.imageUrl);
  const ticketedIsHidden =
    !raw.ticketedEvent ||
    raw.ticketedEvent.isSamplePlaceholder === true ||
    raw.ticketedEvent.showStatus === 'Archive' ||
    /^chenab-live-sample-/i.test(raw.ticketedEvent.id ?? '') ||
    isSampleImageReference(raw.ticketedEvent.posterMediaId, raw.ticketedEvent.posterImage);

  return {
    homepageHero: heroIsSample
      ? { mediaId: '', imageUrl: '', alt: '' }
      : {
          mediaId: raw.homepageHero?.mediaId ?? '',
          imageUrl: raw.homepageHero?.imageUrl ?? '',
          alt: raw.homepageHero?.alt ?? '',
        },
    aboutVisual: aboutIsSample
      ? { mediaId: '', imageUrl: '', alt: '', caption: '' }
      : {
          mediaId: raw.aboutVisual?.mediaId ?? '',
          imageUrl: raw.aboutVisual?.imageUrl ?? '',
          alt: raw.aboutVisual?.alt ?? '',
          caption: raw.aboutVisual?.caption ?? '',
        },
    promotionalGraphics: (raw.promotionalGraphics ?? []).filter(
      (promo) => !isSampleImageReference(promo.mediaId, promo.imageUrl) && promo.id !== 'promo-01'
    ),
    releases: (raw.releases ?? []).filter(
      (release) =>
        release.publishStatus !== 'draft' &&
        release.publishStatus !== 'archived' &&
        !isSampleRelease(release) &&
        !isSampleImageReference(release.coverMediaId, release.coverImage)
    ),
    artists: (raw.artists ?? []).filter(
      (artist) =>
        artist.publishStatus !== 'draft' &&
        artist.publishStatus !== 'archived' &&
        !isSampleArtist(artist) &&
        !isSampleImageReference(artist.portraitMediaId, artist.portraitImage)
    ),
    events: (raw.events ?? []).filter(
      (ev) =>
        ev.publishStatus !== 'draft' &&
        ev.publishStatus !== 'archived' &&
        !isSampleEvent(ev) &&
        !isSampleImageReference(ev.posterMediaId, ev.posterImage)
    ),
    ticketedEvent: ticketedIsHidden
      ? { ...EMPTY_TICKETED_EVENT, bookingNotes: [], categories: [] }
      : {
          ...raw.ticketedEvent,
          bookingNotes: Array.isArray(raw.ticketedEvent.bookingNotes)
            ? raw.ticketedEvent.bookingNotes
            : [],
          categories: Array.isArray(raw.ticketedEvent.categories)
            ? raw.ticketedEvent.categories
            : [],
          ...(raw.ticketedEvent.convenienceFee !== undefined
            ? { convenienceFee: normalizeConvenienceFeeConfig(raw.ticketedEvent.convenienceFee) }
            : {}),
        },
    ...(raw.homepageContent ? { homepageContent: raw.homepageContent } : {}),
    ...(raw.aboutContent ? { aboutContent: raw.aboutContent } : {}),
    ...(raw.siteSettings ? { siteSettings: raw.siteSettings } : {}),
    publishStatus: 'published',
    publishedAt: raw.publishedAt,
    updatedBy: raw.updatedBy,
    updatedAt: raw.updatedAt ?? '',
  };
}
