import type {
  CmsArtist,
  CmsEvent,
  CmsPromoGraphic,
  CmsRelease,
  CmsState,
  MediaItem,
} from '../types/media';

const SAMPLE_ARTIST_ID_RE = /^sample-artist-/i;
const SAMPLE_ARTIST_SLUG_RE = /^placeholder-artist-/i;
const SAMPLE_RELEASE_ID_RE = /^sample-release-/i;
const SAMPLE_EVENT_ID_RE = /^sample-event-/i;
const SAMPLE_MEDIA_ID_RE = /^media-seed-/i;
const SAMPLE_IMAGEKIT_ID_RE = /^seed_/i;
const SAMPLE_TICKETED_ID_RE = /^chenab-live-sample-/i;
const SAMPLE_ASSET_PATH_RE = /^\/src\/assets\/images\//i;

export function isSampleArtist(artist: Partial<CmsArtist> | null | undefined): boolean {
  if (!artist || !artist.id) return true;
  if (artist.isSamplePlaceholder === true) return true;
  if (SAMPLE_ARTIST_ID_RE.test(artist.id)) return true;
  if (artist.slug && SAMPLE_ARTIST_SLUG_RE.test(artist.slug)) return true;
  if (typeof artist.name === 'string' && /placeholder artist/i.test(artist.name)) return true;
  return false;
}

export function isSampleRelease(release: Partial<CmsRelease> | null | undefined): boolean {
  if (!release || !release.id) return true;
  if (release.isSamplePlaceholder === true) return true;
  if (SAMPLE_RELEASE_ID_RE.test(release.id)) return true;
  if (typeof release.title === 'string' && /^sample release\b/i.test(release.title.trim())) {
    return true;
  }
  return false;
}

export function isSampleEvent(ev: Partial<CmsEvent> | null | undefined): boolean {
  if (!ev || !ev.id) return true;
  if (ev.isSamplePlaceholder === true) return true;
  if (SAMPLE_EVENT_ID_RE.test(ev.id)) return true;
  if (typeof ev.title === 'string' && /\(sample\)/i.test(ev.title)) return true;
  return false;
}

export function isSampleMediaItem(item: Partial<MediaItem> | null | undefined): boolean {
  if (!item || !item.id) return true;
  if (SAMPLE_MEDIA_ID_RE.test(item.id)) return true;
  if (item.imagekitFileId && SAMPLE_IMAGEKIT_ID_RE.test(item.imagekitFileId)) return true;
  if (typeof item.uploadedBy === 'string' && item.uploadedBy.trim() === 'CHENAB System Seed') {
    return true;
  }
  if (typeof item.url === 'string' && SAMPLE_ASSET_PATH_RE.test(item.url.trim())) {
    return true;
  }
  return false;
}

export function isSampleImageReference(mediaId?: string, imageUrl?: string): boolean {
  if (mediaId && SAMPLE_MEDIA_ID_RE.test(mediaId)) return true;
  if (imageUrl && SAMPLE_ASSET_PATH_RE.test(imageUrl.trim())) return true;
  return false;
}

export interface AuthenticSitePagesDraft {
  homepageHero: CmsState['homepageHero'];
  aboutVisual: CmsState['aboutVisual'];
  promotionalGraphics: CmsPromoGraphic[];
  ticketedEvent: CmsState['ticketedEvent'];
}

export interface FilteredMigrationPlan {
  sitePagesDraft: AuthenticSitePagesDraft | null;
  artists: CmsArtist[];
  releases: CmsRelease[];
  events: CmsEvent[];
  mediaItems: MediaItem[];
  excludedSampleIds: {
    artists: string[];
    releases: string[];
    events: string[];
    mediaLibrary: string[];
    sitePagesExcluded: boolean;
  };
  hasAuthenticContent: boolean;
}

/**
 * Strictly removes all sample, placeholder, and seed records from a migration source.
 * Never imports sampleCatalog.ts placeholder entities or seed media into Firestore,
 * and never auto-publishes sitePages/published.
 */
export function filterAuthenticMigrationRecords(input: {
  cms: CmsState | null;
  mediaItems: MediaItem[];
}): FilteredMigrationPlan {
  const excludedArtists: string[] = [];
  const excludedReleases: string[] = [];
  const excludedEvents: string[] = [];
  const excludedMedia: string[] = [];

  const artists: CmsArtist[] = [];
  for (const artist of input.cms?.artists ?? []) {
    if (isSampleArtist(artist)) {
      if (artist?.id) excludedArtists.push(artist.id);
      continue;
    }
    const cleanPortrait = isSampleImageReference(artist.portraitMediaId, artist.portraitImage);
    artists.push({
      ...artist,
      portraitMediaId: cleanPortrait ? undefined : artist.portraitMediaId,
      portraitImage: cleanPortrait ? undefined : artist.portraitImage,
      publishStatus: artist.publishStatus === 'published' ? 'published' : 'draft',
    });
  }

  const releases: CmsRelease[] = [];
  for (const release of input.cms?.releases ?? []) {
    if (isSampleRelease(release)) {
      if (release?.id) excludedReleases.push(release.id);
      continue;
    }
    const cleanCover = isSampleImageReference(release.coverMediaId, release.coverImage);
    releases.push({
      ...release,
      coverMediaId: cleanCover ? undefined : release.coverMediaId,
      coverImage: cleanCover ? undefined : release.coverImage,
      publishStatus: release.publishStatus === 'published' ? 'published' : 'draft',
    });
  }

  const events: CmsEvent[] = [];
  for (const ev of input.cms?.events ?? []) {
    if (isSampleEvent(ev)) {
      if (ev?.id) excludedEvents.push(ev.id);
      continue;
    }
    const cleanPoster = isSampleImageReference(ev.posterMediaId, ev.posterImage);
    events.push({
      ...ev,
      posterMediaId: cleanPoster ? undefined : ev.posterMediaId,
      posterImage: cleanPoster ? undefined : ev.posterImage,
      publishStatus: ev.publishStatus === 'published' ? 'published' : 'draft',
    });
  }

  const mediaItems: MediaItem[] = [];
  for (const item of input.mediaItems ?? []) {
    if (isSampleMediaItem(item)) {
      if (item?.id) excludedMedia.push(item.id);
      continue;
    }
    mediaItems.push(item);
  }

  // Evaluate whether sitePages contains any genuine non-sample visual configuration
  let sitePagesDraft: AuthenticSitePagesDraft | null = null;
  let sitePagesExcluded = false;

  if (input.cms) {
    const heroIsSample = isSampleImageReference(
      input.cms.homepageHero?.mediaId,
      input.cms.homepageHero?.imageUrl
    );
    const aboutIsSample = isSampleImageReference(
      input.cms.aboutVisual?.mediaId,
      input.cms.aboutVisual?.imageUrl
    );
    const authenticPromos = (input.cms.promotionalGraphics ?? []).filter(
      (promo) => !isSampleImageReference(promo.mediaId, promo.imageUrl) && promo.id !== 'promo-01'
    );
    const ticketedIsSample =
      !input.cms.ticketedEvent ||
      input.cms.ticketedEvent.isSamplePlaceholder === true ||
      SAMPLE_TICKETED_ID_RE.test(input.cms.ticketedEvent.id) ||
      isSampleImageReference(
        input.cms.ticketedEvent.posterMediaId,
        input.cms.ticketedEvent.posterImage
      );

    const hasRealSiteConfig =
      (!heroIsSample && Boolean(input.cms.homepageHero?.imageUrl)) ||
      (!aboutIsSample && Boolean(input.cms.aboutVisual?.imageUrl)) ||
      authenticPromos.length > 0 ||
      !ticketedIsSample;

    if (hasRealSiteConfig) {
      sitePagesDraft = {
        homepageHero: heroIsSample
          ? { mediaId: '', imageUrl: '', alt: input.cms.homepageHero?.alt ?? '' }
          : input.cms.homepageHero,
        aboutVisual: aboutIsSample
          ? {
              mediaId: '',
              imageUrl: '',
              alt: input.cms.aboutVisual?.alt ?? '',
              caption: input.cms.aboutVisual?.caption ?? '',
            }
          : input.cms.aboutVisual,
        promotionalGraphics: authenticPromos,
        ticketedEvent: ticketedIsSample
          ? {
              ...input.cms.ticketedEvent,
              posterMediaId: undefined,
              posterImage: '',
            }
          : input.cms.ticketedEvent,
      };
    } else {
      sitePagesExcluded = true;
    }
  }

  const hasAuthenticContent =
    sitePagesDraft !== null ||
    artists.length > 0 ||
    releases.length > 0 ||
    events.length > 0 ||
    mediaItems.length > 0;

  return {
    sitePagesDraft,
    artists,
    releases,
    events,
    mediaItems,
    excludedSampleIds: {
      artists: excludedArtists,
      releases: excludedReleases,
      events: excludedEvents,
      mediaLibrary: excludedMedia,
      sitePagesExcluded,
    },
    hasAuthenticContent,
  };
}

/**
 * Inspects a CMS payload before live publish and returns any placeholder/sample
 * record IDs or seed media references that must never be published as live CHENAB data.
 */
export function findSamplePlaceholderIdsInCms(cms: CmsState): string[] {
  const flagged: string[] = [];

  for (const artist of cms.artists ?? []) {
    if (isSampleArtist(artist)) {
      flagged.push(`artist:${artist.id || 'unknown'}`);
    }
  }
  for (const release of cms.releases ?? []) {
    if (isSampleRelease(release)) {
      flagged.push(`release:${release.id || 'unknown'}`);
    }
  }
  for (const ev of cms.events ?? []) {
    if (isSampleEvent(ev)) {
      flagged.push(`event:${ev.id || 'unknown'}`);
    }
  }
  if (isSampleImageReference(cms.homepageHero?.mediaId, cms.homepageHero?.imageUrl)) {
    flagged.push('sitePages:homepageHero(sample-media)');
  }
  if (isSampleImageReference(cms.aboutVisual?.mediaId, cms.aboutVisual?.imageUrl)) {
    flagged.push('sitePages:aboutVisual(sample-media)');
  }
  if (
    cms.ticketedEvent?.isSamplePlaceholder === true ||
    (cms.ticketedEvent?.id && SAMPLE_TICKETED_ID_RE.test(cms.ticketedEvent.id)) ||
    isSampleImageReference(cms.ticketedEvent?.posterMediaId, cms.ticketedEvent?.posterImage)
  ) {
    flagged.push(`ticketedEvent:${cms.ticketedEvent?.id || 'sample'}`);
  }

  return flagged;
}

