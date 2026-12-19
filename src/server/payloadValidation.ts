import { isSafeImageUrl, isStrictHttpsUrl } from '../lib/imagekit';
import type {
  AssociatedEntityType,
  CmsAboutContent,
  CmsAboutPillar,
  CmsArtist,
  CmsEvent,
  CmsHomepageContent,
  CmsPromoGraphic,
  CmsRelease,
  CmsSiteSettings,
  CmsState,
  CmsTicketedEvent,
  MediaCategory,
  MediaItem,
  PublishStatus,
} from '../types/media';
import type {
  ConvenienceFeeConfig,
  EventStatus,
  ReleaseTrack,
  ReleaseType,
  TicketCategory,
} from '../types/domain';
import {
  isValidConvenienceFeeApplication,
  isValidConvenienceFeeType,
  MAX_FIXED_CONVENIENCE_FEE_INR,
  MAX_PERCENT_CONVENIENCE_FEE,
  roundInrTwoDecimals,
} from '../lib/ticketPricing';
import { ALLOWED_IMAGE_MIME_TYPES, isValidMediaCategory, MAX_IMAGE_FILE_SIZE_BYTES } from './mediaSecurity';

const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const LOCAL_MEDIA_PATH_RE = /^\/api\/media\/local\/[a-zA-Z0-9._%-]+$/;

const VALID_ENTITY_TYPES = new Set<AssociatedEntityType>([
  'none',
  'artist',
  'release',
  'event',
  'homepage',
  'about',
  'promo',
]);

const VALID_RELEASE_TYPES = new Set<ReleaseType>(['Single', 'EP', 'Album']);
const VALID_EVENT_STATUSES = new Set<string>([
  'Announced',
  'Tickets Pending',
  'Tickets Live',
  'Archive',
]);
const VALID_PUBLISH_STATUSES = new Set<PublishStatus>(['draft', 'published', 'archived']);
const VALID_ARTWORK_PLATES = new Set(['plate-01', 'plate-02', 'plate-03', 'plate-04']);
const VALID_PORTRAIT_PLATES = new Set(['studio-01', 'studio-02', 'studio-03']);

const MEDIA_ITEM_KEYS = new Set([
  'id',
  'imagekitFileId',
  'originalFilename',
  'displayName',
  'url',
  'thumbnailUrl',
  'fileType',
  'fileSize',
  'width',
  'height',
  'category',
  'folder',
  'associatedEntityType',
  'associatedEntityId',
  'uploadedAt',
  'uploadedBy',
  'uploadedByUid',
  'storageProvider',
]);

const CMS_STATE_KEYS = new Set([
  'homepageHero',
  'aboutVisual',
  'promotionalGraphics',
  'releases',
  'artists',
  'events',
  'ticketedEvent',
  'homepageContent',
  'aboutContent',
  'siteSettings',
  'publishStatus',
  'publishedAt',
  'updatedBy',
  'updatedAt',
]);

const HERO_KEYS = new Set(['mediaId', 'imageUrl', 'alt']);
const ABOUT_KEYS = new Set(['mediaId', 'imageUrl', 'alt', 'caption']);
const PROMO_KEYS = new Set(['id', 'title', 'subtitle', 'mediaId', 'imageUrl', 'linkPath']);
const TICKETED_EVENT_KEYS = new Set([
  'id',
  'title',
  'subtitle',
  'associatedEventId',
  'description',
  'showStatus',
  'date',
  'doorsOpen',
  'venueName',
  'venueAddress',
  'ageRestriction',
  'posterImage',
  'posterMediaId',
  'bookingNotes',
  'categories',
  'convenienceFee',
  'isSamplePlaceholder',
]);
const CONVENIENCE_FEE_KEYS = new Set(['enabled', 'type', 'value', 'application']);
const TICKET_CATEGORY_KEYS = new Set([
  'id',
  'name',
  'description',
  'priceInr',
  'availableQuantity',
  'maxPerOrder',
]);
const RELEASE_KEYS = new Set([
  'id',
  'catalogNumber',
  'title',
  'artistName',
  'artistSlug',
  'featuredArtists',
  'featuredArtistSlugs',
  'releaseType',
  'releaseDate',
  'streamingUrl',
  'streamingLabel',
  'coverImage',
  'coverMediaId',
  'artworkPlate',
  'notes',
  'credits',
  'tracks',
  'publishStatus',
  'sortOrder',
  'isSamplePlaceholder',
  'updatedBy',
  'createdAt',
  'updatedAt',
]);
const HOMEPAGE_CONTENT_KEYS = new Set([
  'kicker',
  'headline',
  'subtitle',
  'primaryCtaLabel',
  'secondaryCtaLabel',
  'aboutHeading',
  'aboutLead',
  'aboutBody',
  'demoHeading',
  'demoBody',
]);
const ABOUT_CONTENT_KEYS = new Set([
  'headline',
  'description',
  'leadParagraph',
  'bodyParagraph',
  'pillars',
]);
const ABOUT_PILLAR_KEYS = new Set(['index', 'title', 'body']);
const SITE_SETTINGS_KEYS = new Set([
  'brandName',
  'tagline',
  'location',
  'contactEmail',
  'instagramUrl',
  'youtubeUrl',
  'spotifyUrl',
]);
const TRACK_KEYS = new Set(['number', 'title', 'duration']);
const ARTIST_KEYS = new Set([
  'id',
  'slug',
  'name',
  'discipline',
  'origin',
  'portraitImage',
  'portraitMediaId',
  'portraitPlate',
  'bio',
  'socialLinks',
  'publishStatus',
  'sortOrder',
  'isSamplePlaceholder',
  'updatedBy',
  'createdAt',
  'updatedAt',
]);
const SOCIAL_LINK_KEYS = new Set(['instagram', 'spotify', 'youtube']);
const EVENT_KEYS = new Set([
  'id',
  'slug',
  'title',
  'date',
  'time',
  'venue',
  'city',
  'status',
  'posterImage',
  'posterMediaId',
  'description',
  'ticketPath',
  'lineupNote',
  'publishStatus',
  'sortOrder',
  'isSamplePlaceholder',
  'updatedBy',
  'createdAt',
  'updatedAt',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findUnexpectedKey(obj: Record<string, unknown>, allowedKeys: Set<string>): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      return key;
    }
  }
  return null;
}

function isStringWithin(value: unknown, minLen: number, maxLen: number): value is string {
  return typeof value === 'string' && value.length >= minLen && value.length <= maxLen;
}

function isFiniteNumberBetween(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isSafeMediaImageUrl(
  value: unknown,
  allowEmpty: boolean,
  allowLocalDevUrls: boolean
): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed === '') return allowEmpty;
  if (isStrictHttpsUrl(trimmed)) return true;
  if (allowLocalDevUrls && LOCAL_MEDIA_PATH_RE.test(trimmed)) {
    return isSafeImageUrl(trimmed, { allowRelative: true });
  }
  return false;
}

function isSafeNavPathOrHttps(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) return false;
  if (/\s/.test(value)) return false;
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  return isStrictHttpsUrl(value);
}

export function validateAndSanitizeMediaPatchItem(
  rawItem: unknown,
  targetId: string,
  options: { allowLocalDevUrls: boolean }
): { ok: true; item: MediaItem } | { ok: false; error: string } {
  if (!isPlainObject(rawItem)) {
    return { ok: false, error: 'Invalid media metadata payload.' };
  }

  const unexpectedKey = findUnexpectedKey(rawItem, MEDIA_ITEM_KEYS);
  if (unexpectedKey) {
    return { ok: false, error: `Unexpected field "${unexpectedKey}" in media metadata payload.` };
  }

  if (typeof rawItem.id !== 'string' || !DOC_ID_RE.test(rawItem.id) || rawItem.id !== targetId) {
    return { ok: false, error: 'Media ID mismatch or invalid identifier.' };
  }
  if (!isStringWithin(rawItem.imagekitFileId, 1, 256)) {
    return { ok: false, error: 'Invalid imagekitFileId in media metadata payload.' };
  }
  if (!isStringWithin(rawItem.originalFilename, 1, 200)) {
    return { ok: false, error: 'Invalid originalFilename in media metadata payload.' };
  }
  if (typeof rawItem.displayName !== 'string') {
    return { ok: false, error: 'Invalid displayName in media metadata payload.' };
  }
  const cleanDisplayName = rawItem.displayName.trim();
  if (cleanDisplayName.length < 1 || cleanDisplayName.length > 140) {
    return { ok: false, error: 'displayName must be between 1 and 140 characters.' };
  }

  const storageProvider = rawItem.storageProvider;
  if (storageProvider !== 'imagekit' && storageProvider !== 'local-preview') {
    return { ok: false, error: 'Invalid storageProvider in media metadata payload.' };
  }
  if (storageProvider === 'local-preview' && !options.allowLocalDevUrls) {
    return { ok: false, error: 'local-preview storageProvider is disabled in production.' };
  }

  const allowLocalForThisRecord =
    options.allowLocalDevUrls && storageProvider === 'local-preview';
  if (!isSafeMediaImageUrl(rawItem.url, false, allowLocalForThisRecord)) {
    return { ok: false, error: 'Media url must be a valid https:// URL.' };
  }
  if (!isSafeMediaImageUrl(rawItem.thumbnailUrl, false, allowLocalForThisRecord)) {
    return { ok: false, error: 'Media thumbnailUrl must be a valid https:// URL.' };
  }

  if (
    typeof rawItem.fileType !== 'string' ||
    !ALLOWED_IMAGE_MIME_TYPES.has(rawItem.fileType)
  ) {
    return { ok: false, error: 'Invalid image MIME type in media metadata payload.' };
  }
  if (!isFiniteNumberBetween(rawItem.fileSize, 0, MAX_IMAGE_FILE_SIZE_BYTES)) {
    return { ok: false, error: 'fileSize must be between 0 and 10485760 bytes.' };
  }
  if (!isFiniteNumberBetween(rawItem.width, 0, 20000)) {
    return { ok: false, error: 'width must be between 0 and 20000.' };
  }
  if (!isFiniteNumberBetween(rawItem.height, 0, 20000)) {
    return { ok: false, error: 'height must be between 0 and 20000.' };
  }
  if (!isValidMediaCategory(rawItem.category)) {
    return { ok: false, error: 'Invalid media category.' };
  }
  if (
    !isStringWithin(rawItem.folder, 1, 200) ||
    !rawItem.folder.startsWith('/chenab/') ||
    rawItem.folder.includes('..')
  ) {
    return { ok: false, error: 'Invalid media folder path.' };
  }
  if (
    typeof rawItem.associatedEntityType !== 'string' ||
    !VALID_ENTITY_TYPES.has(rawItem.associatedEntityType as AssociatedEntityType)
  ) {
    return { ok: false, error: 'Invalid associatedEntityType.' };
  }
  if (typeof rawItem.associatedEntityId !== 'string' || rawItem.associatedEntityId.length > 128) {
    return { ok: false, error: 'associatedEntityId must be 128 characters or fewer.' };
  }
  if (!isStringWithin(rawItem.uploadedAt, 1, 64)) {
    return { ok: false, error: 'Invalid uploadedAt timestamp.' };
  }
  if (!isStringWithin(rawItem.uploadedBy, 1, 128)) {
    return { ok: false, error: 'Invalid uploadedBy value.' };
  }
  if (
    rawItem.uploadedByUid !== undefined &&
    !isStringWithin(rawItem.uploadedByUid, 1, 128)
  ) {
    return { ok: false, error: 'Invalid uploadedByUid value.' };
  }

  const sanitized: MediaItem = {
    id: rawItem.id,
    imagekitFileId: rawItem.imagekitFileId,
    originalFilename: rawItem.originalFilename,
    displayName: cleanDisplayName,
    url: rawItem.url.trim(),
    thumbnailUrl: rawItem.thumbnailUrl.trim(),
    fileType: rawItem.fileType,
    fileSize: rawItem.fileSize,
    width: rawItem.width,
    height: rawItem.height,
    category: rawItem.category as MediaCategory,
    folder: rawItem.folder,
    associatedEntityType: rawItem.associatedEntityType as AssociatedEntityType,
    associatedEntityId: rawItem.associatedEntityId,
    uploadedAt: rawItem.uploadedAt,
    uploadedBy: rawItem.uploadedBy,
    storageProvider,
    ...(rawItem.uploadedByUid !== undefined ? { uploadedByUid: rawItem.uploadedByUid } : {}),
  };

  return { ok: true, item: sanitized };
}

export function validateAndSanitizeRelease(
  r: unknown,
  options: { allowLocalDevUrls: boolean },
  label = 'release'
): { ok: true; release: CmsRelease } | { ok: false; error: string } {
  if (!isPlainObject(r)) {
    return { ok: false, error: `${label} must be an object.` };
  }
  const unexpectedRel = findUnexpectedKey(r, RELEASE_KEYS);
  if (unexpectedRel) {
    return { ok: false, error: `Unexpected field "${unexpectedRel}" in ${label}.` };
  }
  if (
    typeof r.id !== 'string' ||
    !DOC_ID_RE.test(r.id) ||
    !isStringWithin(r.catalogNumber, 1, 40) ||
    !isStringWithin(r.title, 1, 160) ||
    !isStringWithin(r.artistName, 1, 120) ||
    !isStringWithin(r.artistSlug, 1, 128) ||
    typeof r.releaseType !== 'string' ||
    !VALID_RELEASE_TYPES.has(r.releaseType as ReleaseType) ||
    !isStringWithin(r.releaseDate, 1, 40) ||
    !(typeof r.streamingUrl === 'string' && (r.streamingUrl === '' || isStrictHttpsUrl(r.streamingUrl))) ||
    !isStringWithin(r.streamingLabel, 1, 80) ||
    (r.coverImage !== undefined &&
      !isSafeMediaImageUrl(r.coverImage, true, options.allowLocalDevUrls)) ||
    (r.coverMediaId !== undefined && !isStringWithin(r.coverMediaId, 0, 128)) ||
    (r.artworkPlate !== undefined &&
      (typeof r.artworkPlate !== 'string' || !VALID_ARTWORK_PLATES.has(r.artworkPlate))) ||
    !isStringWithin(r.notes, 0, 2000) ||
    (r.credits !== undefined && !isStringWithin(r.credits, 0, 1000)) ||
    (r.publishStatus !== undefined &&
      !VALID_PUBLISH_STATUSES.has(r.publishStatus as PublishStatus)) ||
    (r.sortOrder !== undefined && !isFiniteNumberBetween(r.sortOrder, 0, 10000)) ||
    (r.isSamplePlaceholder !== undefined && typeof r.isSamplePlaceholder !== 'boolean')
  ) {
    return { ok: false, error: `Invalid or unsafe fields in ${label}.` };
  }
  if (!Array.isArray(r.tracks) || r.tracks.length > 40) {
    return { ok: false, error: `${label}.tracks must be an array of at most 40 entries.` };
  }
  const tracks: ReleaseTrack[] = [];
  for (const track of r.tracks) {
    if (!isPlainObject(track)) {
      return { ok: false, error: `Invalid track entry in ${label}.` };
    }
    const unexpectedTrack = findUnexpectedKey(track, TRACK_KEYS);
    if (unexpectedTrack) {
      return { ok: false, error: `Unexpected field "${unexpectedTrack}" in ${label}.tracks.` };
    }
    if (
      (track.number !== undefined && !isStringWithin(track.number, 0, 20)) ||
      !isStringWithin(track.title, 1, 160) ||
      !isStringWithin(track.duration, 1, 20)
    ) {
      return { ok: false, error: `Invalid track field values in ${label}.` };
    }
    tracks.push({
      number: typeof track.number === 'string' ? track.number : '',
      title: track.title,
      duration: track.duration,
    });
  }

  let featuredArtists: string[] | undefined;
  if (r.featuredArtists !== undefined) {
    if (!Array.isArray(r.featuredArtists) || r.featuredArtists.length > 20) {
      return {
        ok: false,
        error: `${label}.featuredArtists must be an array of at most 20 names.`,
      };
    }
    featuredArtists = [];
    for (const entry of r.featuredArtists) {
      if (typeof entry !== 'string') {
        return { ok: false, error: `Invalid entry in ${label}.featuredArtists.` };
      }
      const trimmed = entry.trim();
      if (trimmed.length === 0) continue;
      if (trimmed.length > 120) {
        return { ok: false, error: `Featured artist name too long in ${label}.` };
      }
      if (!featuredArtists.includes(trimmed)) {
        featuredArtists.push(trimmed);
      }
    }
  }

  let featuredArtistSlugs: string[] | undefined;
  if (r.featuredArtistSlugs !== undefined) {
    if (!Array.isArray(r.featuredArtistSlugs) || r.featuredArtistSlugs.length > 20) {
      return {
        ok: false,
        error: `${label}.featuredArtistSlugs must be an array of at most 20 slugs.`,
      };
    }
    featuredArtistSlugs = [];
    for (const entry of r.featuredArtistSlugs) {
      if (typeof entry !== 'string') {
        return { ok: false, error: `Invalid entry in ${label}.featuredArtistSlugs.` };
      }
      const trimmed = entry.trim();
      if (trimmed.length === 0) continue;
      if (trimmed.length > 128) {
        return { ok: false, error: `Featured artist slug too long in ${label}.` };
      }
      if (!featuredArtistSlugs.includes(trimmed)) {
        featuredArtistSlugs.push(trimmed);
      }
    }
  }

  return {
    ok: true,
    release: {
      id: r.id,
      catalogNumber: r.catalogNumber,
      title: r.title,
      artistName: r.artistName,
      artistSlug: r.artistSlug,
      ...(featuredArtists !== undefined ? { featuredArtists } : {}),
      ...(featuredArtistSlugs !== undefined ? { featuredArtistSlugs } : {}),
      releaseType: r.releaseType as ReleaseType,
      releaseDate: r.releaseDate,
      streamingUrl: r.streamingUrl.trim(),
      streamingLabel: r.streamingLabel,
      ...(typeof r.coverImage === 'string' ? { coverImage: r.coverImage.trim() } : {}),
      ...(typeof r.coverMediaId === 'string' ? { coverMediaId: r.coverMediaId } : {}),
      ...(typeof r.artworkPlate === 'string'
        ? { artworkPlate: r.artworkPlate as CmsRelease['artworkPlate'] }
        : {}),
      notes: r.notes,
      ...(typeof r.credits === 'string' ? { credits: r.credits } : {}),
      tracks,
      ...(r.publishStatus ? { publishStatus: r.publishStatus as PublishStatus } : {}),
      ...(r.sortOrder !== undefined ? { sortOrder: r.sortOrder } : {}),
      ...(typeof r.isSamplePlaceholder === 'boolean'
        ? { isSamplePlaceholder: r.isSamplePlaceholder }
        : {}),
    },
  };
}

export function validateAndSanitizeArtist(
  a: unknown,
  options: { allowLocalDevUrls: boolean },
  label = 'artist'
): { ok: true; artist: CmsArtist } | { ok: false; error: string } {
  if (!isPlainObject(a)) {
    return { ok: false, error: `${label} must be an object.` };
  }
  const unexpectedArt = findUnexpectedKey(a, ARTIST_KEYS);
  if (unexpectedArt) {
    return { ok: false, error: `Unexpected field "${unexpectedArt}" in ${label}.` };
  }
  if (
    typeof a.id !== 'string' ||
    !DOC_ID_RE.test(a.id) ||
    !isStringWithin(a.slug, 1, 128) ||
    !isStringWithin(a.name, 1, 120) ||
    !isStringWithin(a.discipline, 1, 120) ||
    !isStringWithin(a.origin, 1, 120) ||
    !isStringWithin(a.bio, 1, 2000) ||
    (a.portraitImage !== undefined &&
      !isSafeMediaImageUrl(a.portraitImage, true, options.allowLocalDevUrls)) ||
    (a.portraitMediaId !== undefined && !isStringWithin(a.portraitMediaId, 0, 128)) ||
    (a.portraitPlate !== undefined &&
      (typeof a.portraitPlate !== 'string' || !VALID_PORTRAIT_PLATES.has(a.portraitPlate))) ||
    (a.publishStatus !== undefined &&
      !VALID_PUBLISH_STATUSES.has(a.publishStatus as PublishStatus)) ||
    (a.sortOrder !== undefined && !isFiniteNumberBetween(a.sortOrder, 0, 10000)) ||
    (a.isSamplePlaceholder !== undefined && typeof a.isSamplePlaceholder !== 'boolean')
  ) {
    return { ok: false, error: `Invalid or unsafe fields in ${label}.` };
  }

  const socialLinks: CmsArtist['socialLinks'] = {};
  if (a.socialLinks !== undefined) {
    if (!isPlainObject(a.socialLinks)) {
      return { ok: false, error: `${label}.socialLinks must be an object.` };
    }
    const unexpectedSocial = findUnexpectedKey(a.socialLinks, SOCIAL_LINK_KEYS);
    if (unexpectedSocial) {
      return {
        ok: false,
        error: `Unexpected field "${unexpectedSocial}" in ${label}.socialLinks.`,
      };
    }
    for (const platform of ['instagram', 'spotify', 'youtube'] as const) {
      const link = a.socialLinks[platform];
      if (link !== undefined) {
        if (typeof link !== 'string' || (link !== '' && !isStrictHttpsUrl(link))) {
          return {
            ok: false,
            error: `${label}.socialLinks.${platform} must be a valid https:// URL.`,
          };
        }
        if (link !== '') socialLinks[platform] = link.trim();
      }
    }
  }

  return {
    ok: true,
    artist: {
      id: a.id,
      slug: a.slug,
      name: a.name,
      discipline: a.discipline,
      origin: a.origin,
      bio: a.bio,
      ...(typeof a.portraitImage === 'string' ? { portraitImage: a.portraitImage.trim() } : {}),
      ...(typeof a.portraitMediaId === 'string' ? { portraitMediaId: a.portraitMediaId } : {}),
      ...(typeof a.portraitPlate === 'string'
        ? { portraitPlate: a.portraitPlate as CmsArtist['portraitPlate'] }
        : {}),
      socialLinks,
      ...(a.publishStatus ? { publishStatus: a.publishStatus as PublishStatus } : {}),
      ...(a.sortOrder !== undefined ? { sortOrder: a.sortOrder } : {}),
      ...(typeof a.isSamplePlaceholder === 'boolean'
        ? { isSamplePlaceholder: a.isSamplePlaceholder }
        : {}),
    },
  };
}

export function validateAndSanitizeEvent(
  e: unknown,
  options: { allowLocalDevUrls: boolean },
  label = 'event'
): { ok: true; event: CmsEvent } | { ok: false; error: string } {
  if (!isPlainObject(e)) {
    return { ok: false, error: `${label} must be an object.` };
  }
  const unexpectedEv = findUnexpectedKey(e, EVENT_KEYS);
  if (unexpectedEv) {
    return { ok: false, error: `Unexpected field "${unexpectedEv}" in ${label}.` };
  }
  if (
    typeof e.id !== 'string' ||
    !DOC_ID_RE.test(e.id) ||
    !isStringWithin(e.slug, 1, 128) ||
    !isStringWithin(e.title, 1, 180) ||
    !isStringWithin(e.date, 1, 80) ||
    !isStringWithin(e.time, 1, 80) ||
    !isStringWithin(e.venue, 1, 160) ||
    !isStringWithin(e.city, 1, 120) ||
    typeof e.status !== 'string' ||
    !VALID_EVENT_STATUSES.has(e.status) ||
    (e.posterImage !== undefined &&
      !isSafeMediaImageUrl(e.posterImage, true, options.allowLocalDevUrls)) ||
    (e.posterMediaId !== undefined && !isStringWithin(e.posterMediaId, 0, 128)) ||
    !isStringWithin(e.description, 1, 2000) ||
    !isSafeNavPathOrHttps(e.ticketPath) ||
    !isStringWithin(e.lineupNote, 0, 500) ||
    (e.publishStatus !== undefined &&
      !VALID_PUBLISH_STATUSES.has(e.publishStatus as PublishStatus)) ||
    (e.sortOrder !== undefined && !isFiniteNumberBetween(e.sortOrder, 0, 10000)) ||
    (e.isSamplePlaceholder !== undefined && typeof e.isSamplePlaceholder !== 'boolean')
  ) {
    return { ok: false, error: `Invalid or unsafe fields in ${label}.` };
  }

  return {
    ok: true,
    event: {
      id: e.id,
      slug: e.slug,
      title: e.title,
      date: e.date,
      time: e.time,
      venue: e.venue,
      city: e.city,
      status: e.status as EventStatus,
      ...(typeof e.posterImage === 'string' ? { posterImage: e.posterImage.trim() } : {}),
      ...(typeof e.posterMediaId === 'string' ? { posterMediaId: e.posterMediaId } : {}),
      description: e.description,
      ticketPath: e.ticketPath,
      lineupNote: e.lineupNote,
      ...(e.publishStatus ? { publishStatus: e.publishStatus as PublishStatus } : {}),
      ...(e.sortOrder !== undefined ? { sortOrder: e.sortOrder } : {}),
      ...(typeof e.isSamplePlaceholder === 'boolean'
        ? { isSamplePlaceholder: e.isSamplePlaceholder }
        : {}),
    },
  };
}

export function validateAndSanitizeCmsEntity(
  entityType: 'releases' | 'artists' | 'events',
  rawEntity: unknown,
  targetId: string,
  options: { allowLocalDevUrls: boolean }
):
  | { ok: true; entity: CmsRelease | CmsArtist | CmsEvent }
  | { ok: false; error: string } {
  if (entityType === 'releases') {
    const res = validateAndSanitizeRelease(rawEntity, options, 'release');
    if (!res.ok) return res;
    if (res.release.id !== targetId) {
      return { ok: false, error: 'Release ID mismatch in entity payload.' };
    }
    return { ok: true, entity: res.release };
  }
  if (entityType === 'artists') {
    const res = validateAndSanitizeArtist(rawEntity, options, 'artist');
    if (!res.ok) return res;
    if (res.artist.id !== targetId) {
      return { ok: false, error: 'Artist ID mismatch in entity payload.' };
    }
    return { ok: true, entity: res.artist };
  }
  const res = validateAndSanitizeEvent(rawEntity, options, 'event');
  if (!res.ok) return res;
  if (res.event.id !== targetId) {
    return { ok: false, error: 'Event ID mismatch in entity payload.' };
  }
  return { ok: true, entity: res.event };
}

export function validateAndSanitizeCmsPayload(
  rawCms: unknown,
  options: { allowLocalDevUrls: boolean }
): { ok: true; cms: CmsState } | { ok: false; error: string } {
  if (!isPlainObject(rawCms)) {
    return { ok: false, error: 'Invalid CMS payload.' };
  }
  const unexpectedTop = findUnexpectedKey(rawCms, CMS_STATE_KEYS);
  if (unexpectedTop) {
    return { ok: false, error: `Unexpected field "${unexpectedTop}" in CMS payload.` };
  }

  // homepageHero
  if (!isPlainObject(rawCms.homepageHero)) {
    return { ok: false, error: 'Missing or invalid homepageHero object.' };
  }
  const unexpectedHero = findUnexpectedKey(rawCms.homepageHero, HERO_KEYS);
  if (unexpectedHero) {
    return { ok: false, error: `Unexpected field "${unexpectedHero}" in homepageHero.` };
  }
  if (
    !isStringWithin(rawCms.homepageHero.mediaId, 0, 128) ||
    !isSafeMediaImageUrl(rawCms.homepageHero.imageUrl, true, options.allowLocalDevUrls) ||
    !isStringWithin(rawCms.homepageHero.alt, 0, 300)
  ) {
    return { ok: false, error: 'Invalid or unsafe homepageHero fields.' };
  }
  const homepageHero = {
    mediaId: rawCms.homepageHero.mediaId,
    imageUrl: rawCms.homepageHero.imageUrl.trim(),
    alt: rawCms.homepageHero.alt,
  };

  // aboutVisual
  if (!isPlainObject(rawCms.aboutVisual)) {
    return { ok: false, error: 'Missing or invalid aboutVisual object.' };
  }
  const unexpectedAbout = findUnexpectedKey(rawCms.aboutVisual, ABOUT_KEYS);
  if (unexpectedAbout) {
    return { ok: false, error: `Unexpected field "${unexpectedAbout}" in aboutVisual.` };
  }
  if (
    !isStringWithin(rawCms.aboutVisual.mediaId, 0, 128) ||
    !isSafeMediaImageUrl(rawCms.aboutVisual.imageUrl, true, options.allowLocalDevUrls) ||
    !isStringWithin(rawCms.aboutVisual.alt, 0, 300) ||
    !isStringWithin(rawCms.aboutVisual.caption, 0, 300)
  ) {
    return { ok: false, error: 'Invalid or unsafe aboutVisual fields.' };
  }
  const aboutVisual = {
    mediaId: rawCms.aboutVisual.mediaId,
    imageUrl: rawCms.aboutVisual.imageUrl.trim(),
    alt: rawCms.aboutVisual.alt,
    caption: rawCms.aboutVisual.caption,
  };

  // promotionalGraphics
  if (!Array.isArray(rawCms.promotionalGraphics) || rawCms.promotionalGraphics.length > 20) {
    return { ok: false, error: 'promotionalGraphics must be an array of at most 20 items.' };
  }
  const promotionalGraphics: CmsPromoGraphic[] = [];
  for (let i = 0; i < rawCms.promotionalGraphics.length; i += 1) {
    const promo = rawCms.promotionalGraphics[i];
    if (!isPlainObject(promo)) {
      return { ok: false, error: `promotionalGraphics[${i}] must be an object.` };
    }
    const unexpectedPromo = findUnexpectedKey(promo, PROMO_KEYS);
    if (unexpectedPromo) {
      return { ok: false, error: `Unexpected field "${unexpectedPromo}" in promotionalGraphics[${i}].` };
    }
    if (
      typeof promo.id !== 'string' ||
      !DOC_ID_RE.test(promo.id) ||
      !isStringWithin(promo.title, 0, 180) ||
      !isStringWithin(promo.subtitle, 0, 300) ||
      !isStringWithin(promo.mediaId, 0, 128) ||
      !isSafeMediaImageUrl(promo.imageUrl, true, options.allowLocalDevUrls) ||
      !isSafeNavPathOrHttps(promo.linkPath)
    ) {
      return { ok: false, error: `Invalid or unsafe fields in promotionalGraphics[${i}].` };
    }
    promotionalGraphics.push({
      id: promo.id,
      title: promo.title,
      subtitle: promo.subtitle,
      mediaId: promo.mediaId,
      imageUrl: promo.imageUrl.trim(),
      linkPath: promo.linkPath,
    });
  }

  // ticketedEvent
  const teResult = validateAndSanitizeTicketedEvent(rawCms.ticketedEvent, options);
  if (!teResult.ok) {
    return teResult;
  }
  const ticketedEvent = teResult.ticketedEvent;

  // releases
  if (!Array.isArray(rawCms.releases) || rawCms.releases.length > 100) {
    return { ok: false, error: 'releases must be an array of at most 100 entries.' };
  }
  const releases: CmsRelease[] = [];
  for (let i = 0; i < rawCms.releases.length; i += 1) {
    const relRes = validateAndSanitizeRelease(rawCms.releases[i], options, `releases[${i}]`);
    if (!relRes.ok) {
      return relRes;
    }
    releases.push(relRes.release);
  }

  // artists
  if (!Array.isArray(rawCms.artists) || rawCms.artists.length > 100) {
    return { ok: false, error: 'artists must be an array of at most 100 entries.' };
  }
  const artists: CmsArtist[] = [];
  for (let i = 0; i < rawCms.artists.length; i += 1) {
    const artRes = validateAndSanitizeArtist(rawCms.artists[i], options, `artists[${i}]`);
    if (!artRes.ok) {
      return artRes;
    }
    artists.push(artRes.artist);
  }

  // events
  if (!Array.isArray(rawCms.events) || rawCms.events.length > 100) {
    return { ok: false, error: 'events must be an array of at most 100 entries.' };
  }
  const events: CmsEvent[] = [];
  for (let i = 0; i < rawCms.events.length; i += 1) {
    const evRes = validateAndSanitizeEvent(rawCms.events[i], options, `events[${i}]`);
    if (!evRes.ok) {
      return evRes;
    }
    events.push(evRes.event);
  }

  // Optional homepageContent
  let homepageContent: CmsHomepageContent | undefined;
  if (rawCms.homepageContent !== undefined) {
    if (!isPlainObject(rawCms.homepageContent)) {
      return { ok: false, error: 'homepageContent must be an object.' };
    }
    const unexpectedHc = findUnexpectedKey(rawCms.homepageContent, HOMEPAGE_CONTENT_KEYS);
    if (unexpectedHc) {
      return { ok: false, error: `Unexpected field "${unexpectedHc}" in homepageContent.` };
    }
    const hc = rawCms.homepageContent;
    if (
      (hc.kicker !== undefined && !isStringWithin(hc.kicker, 0, 120)) ||
      (hc.headline !== undefined && !isStringWithin(hc.headline, 0, 160)) ||
      (hc.subtitle !== undefined && !isStringWithin(hc.subtitle, 0, 400)) ||
      (hc.primaryCtaLabel !== undefined && !isStringWithin(hc.primaryCtaLabel, 0, 60)) ||
      (hc.secondaryCtaLabel !== undefined && !isStringWithin(hc.secondaryCtaLabel, 0, 60)) ||
      (hc.aboutHeading !== undefined && !isStringWithin(hc.aboutHeading, 0, 120)) ||
      (hc.aboutLead !== undefined && !isStringWithin(hc.aboutLead, 0, 500)) ||
      (hc.aboutBody !== undefined && !isStringWithin(hc.aboutBody, 0, 800)) ||
      (hc.demoHeading !== undefined && !isStringWithin(hc.demoHeading, 0, 120)) ||
      (hc.demoBody !== undefined && !isStringWithin(hc.demoBody, 0, 400))
    ) {
      return { ok: false, error: 'Invalid field values in homepageContent.' };
    }
    homepageContent = {
      ...(typeof hc.kicker === 'string' ? { kicker: hc.kicker } : {}),
      ...(typeof hc.headline === 'string' ? { headline: hc.headline } : {}),
      ...(typeof hc.subtitle === 'string' ? { subtitle: hc.subtitle } : {}),
      ...(typeof hc.primaryCtaLabel === 'string' ? { primaryCtaLabel: hc.primaryCtaLabel } : {}),
      ...(typeof hc.secondaryCtaLabel === 'string'
        ? { secondaryCtaLabel: hc.secondaryCtaLabel }
        : {}),
      ...(typeof hc.aboutHeading === 'string' ? { aboutHeading: hc.aboutHeading } : {}),
      ...(typeof hc.aboutLead === 'string' ? { aboutLead: hc.aboutLead } : {}),
      ...(typeof hc.aboutBody === 'string' ? { aboutBody: hc.aboutBody } : {}),
      ...(typeof hc.demoHeading === 'string' ? { demoHeading: hc.demoHeading } : {}),
      ...(typeof hc.demoBody === 'string' ? { demoBody: hc.demoBody } : {}),
    };
  }

  // Optional aboutContent
  let aboutContent: CmsAboutContent | undefined;
  if (rawCms.aboutContent !== undefined) {
    if (!isPlainObject(rawCms.aboutContent)) {
      return { ok: false, error: 'aboutContent must be an object.' };
    }
    const unexpectedAc = findUnexpectedKey(rawCms.aboutContent, ABOUT_CONTENT_KEYS);
    if (unexpectedAc) {
      return { ok: false, error: `Unexpected field "${unexpectedAc}" in aboutContent.` };
    }
    const ac = rawCms.aboutContent;
    if (
      (ac.headline !== undefined && !isStringWithin(ac.headline, 0, 160)) ||
      (ac.description !== undefined && !isStringWithin(ac.description, 0, 400)) ||
      (ac.leadParagraph !== undefined && !isStringWithin(ac.leadParagraph, 0, 800)) ||
      (ac.bodyParagraph !== undefined && !isStringWithin(ac.bodyParagraph, 0, 1200))
    ) {
      return { ok: false, error: 'Invalid field values in aboutContent.' };
    }
    let pillars: CmsAboutPillar[] | undefined;
    if (ac.pillars !== undefined) {
      if (!Array.isArray(ac.pillars) || ac.pillars.length > 8) {
        return { ok: false, error: 'aboutContent.pillars must have at most 8 entries.' };
      }
      pillars = [];
      for (const p of ac.pillars) {
        if (!isPlainObject(p)) {
          return { ok: false, error: 'Invalid entry in aboutContent.pillars.' };
        }
        const unexpectedPillar = findUnexpectedKey(p, ABOUT_PILLAR_KEYS);
        if (unexpectedPillar) {
          return {
            ok: false,
            error: `Unexpected field "${unexpectedPillar}" in aboutContent.pillars.`,
          };
        }
        if (
          !isStringWithin(p.index, 1, 16) ||
          !isStringWithin(p.title, 1, 120) ||
          !isStringWithin(p.body, 1, 400)
        ) {
          return { ok: false, error: 'Invalid pillar fields in aboutContent.pillars.' };
        }
        pillars.push({ index: p.index, title: p.title, body: p.body });
      }
    }
    aboutContent = {
      ...(typeof ac.headline === 'string' ? { headline: ac.headline } : {}),
      ...(typeof ac.description === 'string' ? { description: ac.description } : {}),
      ...(typeof ac.leadParagraph === 'string' ? { leadParagraph: ac.leadParagraph } : {}),
      ...(typeof ac.bodyParagraph === 'string' ? { bodyParagraph: ac.bodyParagraph } : {}),
      ...(pillars !== undefined ? { pillars } : {}),
    };
  }

  // Optional siteSettings
  let siteSettings: CmsSiteSettings | undefined;
  if (rawCms.siteSettings !== undefined) {
    if (!isPlainObject(rawCms.siteSettings)) {
      return { ok: false, error: 'siteSettings must be an object.' };
    }
    const unexpectedSs = findUnexpectedKey(rawCms.siteSettings, SITE_SETTINGS_KEYS);
    if (unexpectedSs) {
      return { ok: false, error: `Unexpected field "${unexpectedSs}" in siteSettings.` };
    }
    const ss = rawCms.siteSettings;
    if (
      (ss.brandName !== undefined && !isStringWithin(ss.brandName, 0, 80)) ||
      (ss.tagline !== undefined && !isStringWithin(ss.tagline, 0, 300)) ||
      (ss.location !== undefined && !isStringWithin(ss.location, 0, 160)) ||
      (ss.contactEmail !== undefined &&
        (typeof ss.contactEmail !== 'string' ||
          ss.contactEmail.length > 160 ||
          (ss.contactEmail !== '' && !/^[^\s@]+@[^\s@]+$/.test(ss.contactEmail)))) ||
      (ss.instagramUrl !== undefined &&
        (typeof ss.instagramUrl !== 'string' ||
          (ss.instagramUrl !== '' && !isStrictHttpsUrl(ss.instagramUrl)))) ||
      (ss.youtubeUrl !== undefined &&
        (typeof ss.youtubeUrl !== 'string' ||
          (ss.youtubeUrl !== '' && !isStrictHttpsUrl(ss.youtubeUrl)))) ||
      (ss.spotifyUrl !== undefined &&
        (typeof ss.spotifyUrl !== 'string' ||
          (ss.spotifyUrl !== '' && !isStrictHttpsUrl(ss.spotifyUrl))))
    ) {
      return { ok: false, error: 'Invalid or unsafe field values in siteSettings.' };
    }
    siteSettings = {
      ...(typeof ss.brandName === 'string' ? { brandName: ss.brandName } : {}),
      ...(typeof ss.tagline === 'string' ? { tagline: ss.tagline } : {}),
      ...(typeof ss.location === 'string' ? { location: ss.location } : {}),
      ...(typeof ss.contactEmail === 'string' ? { contactEmail: ss.contactEmail.trim() } : {}),
      ...(typeof ss.instagramUrl === 'string' ? { instagramUrl: ss.instagramUrl.trim() } : {}),
      ...(typeof ss.youtubeUrl === 'string' ? { youtubeUrl: ss.youtubeUrl.trim() } : {}),
      ...(typeof ss.spotifyUrl === 'string' ? { spotifyUrl: ss.spotifyUrl.trim() } : {}),
    };
  }

  if (
    rawCms.publishStatus !== undefined &&
    !VALID_PUBLISH_STATUSES.has(rawCms.publishStatus as PublishStatus)
  ) {
    return { ok: false, error: 'Invalid top-level publishStatus.' };
  }
  if (rawCms.publishedAt !== undefined && !isStringWithin(rawCms.publishedAt, 0, 64)) {
    return { ok: false, error: 'Invalid publishedAt timestamp.' };
  }
  if (rawCms.updatedBy !== undefined && !isStringWithin(rawCms.updatedBy, 0, 128)) {
    return { ok: false, error: 'Invalid updatedBy value.' };
  }
  if (rawCms.updatedAt !== undefined && !isStringWithin(rawCms.updatedAt, 0, 64)) {
    return { ok: false, error: 'Invalid updatedAt timestamp.' };
  }

  const sanitizedCms: CmsState = {
    homepageHero,
    aboutVisual,
    promotionalGraphics,
    releases,
    artists,
    events,
    ticketedEvent,
    ...(homepageContent ? { homepageContent } : {}),
    ...(aboutContent ? { aboutContent } : {}),
    ...(siteSettings ? { siteSettings } : {}),
    ...(rawCms.publishStatus ? { publishStatus: rawCms.publishStatus as PublishStatus } : {}),
    ...(typeof rawCms.publishedAt === 'string' ? { publishedAt: rawCms.publishedAt } : {}),
    ...(typeof rawCms.updatedBy === 'string' ? { updatedBy: rawCms.updatedBy } : {}),
    updatedAt: typeof rawCms.updatedAt === 'string' ? rawCms.updatedAt : '',
  };

  return { ok: true, cms: sanitizedCms };
}

export function validateAndSanitizeTicketedEvent(
  rawTe: unknown,
  options: { allowLocalDevUrls: boolean }
): { ok: true; ticketedEvent: CmsTicketedEvent } | { ok: false; error: string } {
  if (!isPlainObject(rawTe)) {
    return { ok: false, error: 'Missing or invalid ticketedEvent object.' };
  }
  const unexpectedTicketed = findUnexpectedKey(rawTe, TICKETED_EVENT_KEYS);
  if (unexpectedTicketed) {
    return { ok: false, error: `Unexpected field "${unexpectedTicketed}" in ticketedEvent.` };
  }
  const te = rawTe;
  if (
    !isStringWithin(te.id, 0, 128) ||
    (te.id !== '' && !DOC_ID_RE.test(te.id)) ||
    !isStringWithin(te.title, 0, 180) ||
    (te.subtitle !== undefined && !isStringWithin(te.subtitle, 0, 300)) ||
    (te.associatedEventId !== undefined && !isStringWithin(te.associatedEventId, 0, 128)) ||
    (te.description !== undefined && !isStringWithin(te.description, 0, 2000)) ||
    (te.showStatus !== undefined &&
      (typeof te.showStatus !== 'string' || !VALID_EVENT_STATUSES.has(te.showStatus))) ||
    (te.date !== undefined && !isStringWithin(te.date, 0, 100)) ||
    (te.doorsOpen !== undefined && !isStringWithin(te.doorsOpen, 0, 100)) ||
    (te.venueName !== undefined && !isStringWithin(te.venueName, 0, 180)) ||
    (te.venueAddress !== undefined && !isStringWithin(te.venueAddress, 0, 300)) ||
    (te.ageRestriction !== undefined && !isStringWithin(te.ageRestriction, 0, 120)) ||
    (te.posterImage !== undefined &&
      !isSafeMediaImageUrl(te.posterImage, true, options.allowLocalDevUrls)) ||
    (te.posterMediaId !== undefined && !isStringWithin(te.posterMediaId, 0, 128)) ||
    (te.isSamplePlaceholder !== undefined && typeof te.isSamplePlaceholder !== 'boolean')
  ) {
    return { ok: false, error: 'Invalid or unsafe ticketedEvent fields.' };
  }

  const bookingNotes: string[] = [];
  if (te.bookingNotes !== undefined) {
    if (!Array.isArray(te.bookingNotes) || te.bookingNotes.length > 20) {
      return { ok: false, error: 'ticketedEvent.bookingNotes must contain at most 20 strings.' };
    }
    for (const note of te.bookingNotes) {
      if (!isStringWithin(note, 0, 500)) {
        return { ok: false, error: 'Invalid entry in ticketedEvent.bookingNotes.' };
      }
      bookingNotes.push(note);
    }
  }

  const categories: TicketCategory[] = [];
  if (te.categories !== undefined) {
    if (!Array.isArray(te.categories) || te.categories.length > 20) {
      return { ok: false, error: 'ticketedEvent.categories must contain at most 20 entries.' };
    }
    for (const cat of te.categories) {
      if (!isPlainObject(cat)) {
        return { ok: false, error: 'Invalid ticket category object.' };
      }
      const unexpectedCat = findUnexpectedKey(cat, TICKET_CATEGORY_KEYS);
      if (unexpectedCat) {
        return { ok: false, error: `Unexpected field "${unexpectedCat}" in ticket category.` };
      }
      if (
        !isStringWithin(cat.id, 1, 128) ||
        !isStringWithin(cat.name, 1, 120) ||
        !isStringWithin(cat.description, 0, 400) ||
        !isFiniteNumberBetween(cat.priceInr, 0, 1_000_000) ||
        !isFiniteNumberBetween(cat.availableQuantity, 0, 100_000) ||
        !isFiniteNumberBetween(cat.maxPerOrder, 1, 100)
      ) {
        return { ok: false, error: 'Invalid ticket category field values.' };
      }
      categories.push({
        id: cat.id,
        name: cat.name,
        description: cat.description,
        priceInr: roundInrTwoDecimals(cat.priceInr),
        availableQuantity: Math.floor(cat.availableQuantity),
        maxPerOrder: Math.floor(cat.maxPerOrder),
      });
    }
  }

  let convenienceFee: ConvenienceFeeConfig | undefined;
  if (te.convenienceFee !== undefined) {
    if (!isPlainObject(te.convenienceFee)) {
      return { ok: false, error: 'Invalid convenienceFee configuration object.' };
    }
    const unexpectedFee = findUnexpectedKey(te.convenienceFee, CONVENIENCE_FEE_KEYS);
    if (unexpectedFee) {
      return {
        ok: false,
        error: `Unexpected field "${unexpectedFee}" in ticketedEvent.convenienceFee.`,
      };
    }
    const cf = te.convenienceFee;
    if (typeof cf.enabled !== 'boolean') {
      return { ok: false, error: 'convenienceFee.enabled must be a boolean.' };
    }
    if (!isValidConvenienceFeeType(cf.type)) {
      return { ok: false, error: 'convenienceFee.type must be "fixed" or "percentage".' };
    }
    if (!isValidConvenienceFeeApplication(cf.application)) {
      return {
        ok: false,
        error: 'convenienceFee.application must be "per_ticket" or "per_booking".',
      };
    }
    const maxVal =
      cf.type === 'percentage' ? MAX_PERCENT_CONVENIENCE_FEE : MAX_FIXED_CONVENIENCE_FEE_INR;
    if (!isFiniteNumberBetween(cf.value, 0, maxVal)) {
      return {
        ok: false,
        error:
          cf.type === 'percentage'
            ? `convenienceFee.value must be between 0 and ${MAX_PERCENT_CONVENIENCE_FEE}% for percentage fees.`
            : `convenienceFee.value must be between 0 and INR ${MAX_FIXED_CONVENIENCE_FEE_INR} for fixed fees.`,
      };
    }
    convenienceFee = {
      enabled: cf.enabled,
      type: cf.type,
      value: roundInrTwoDecimals(cf.value),
      application: cf.application,
    };
  }

  return {
    ok: true,
    ticketedEvent: {
      id: te.id,
      title: te.title,
      subtitle: typeof te.subtitle === 'string' ? te.subtitle : '',
      ...(typeof te.associatedEventId === 'string'
        ? { associatedEventId: te.associatedEventId.trim() }
        : {}),
      ...(typeof te.description === 'string' ? { description: te.description } : {}),
      ...(typeof te.showStatus === 'string' ? { showStatus: te.showStatus as EventStatus } : {}),
      date: typeof te.date === 'string' ? te.date : '',
      doorsOpen: typeof te.doorsOpen === 'string' ? te.doorsOpen : '',
      venueName: typeof te.venueName === 'string' ? te.venueName : '',
      venueAddress: typeof te.venueAddress === 'string' ? te.venueAddress : '',
      ageRestriction: typeof te.ageRestriction === 'string' ? te.ageRestriction : '',
      posterImage: typeof te.posterImage === 'string' ? te.posterImage.trim() : '',
      ...(typeof te.posterMediaId === 'string' ? { posterMediaId: te.posterMediaId } : {}),
      bookingNotes,
      categories,
      ...(convenienceFee ? { convenienceFee } : {}),
      ...(typeof te.isSamplePlaceholder === 'boolean'
        ? { isSamplePlaceholder: te.isSamplePlaceholder }
        : {}),
    },
  };
}

const SITE_CONTENT_PATCH_KEYS = new Set([
  'homepageHero',
  'aboutVisual',
  'promotionalGraphics',
  'homepageContent',
  'aboutContent',
  'siteSettings',
]);

export interface SiteContentPatch {
  homepageHero?: CmsState['homepageHero'];
  aboutVisual?: CmsState['aboutVisual'];
  promotionalGraphics?: CmsPromoGraphic[];
  homepageContent?: CmsHomepageContent;
  aboutContent?: CmsAboutContent;
  siteSettings?: CmsSiteSettings;
}

export function validateAndSanitizeSiteContentPatch(
  rawPatch: unknown,
  options: { allowLocalDevUrls: boolean }
): { ok: true; patch: SiteContentPatch } | { ok: false; error: string } {
  if (!isPlainObject(rawPatch)) {
    return { ok: false, error: 'Invalid site content payload.' };
  }
  const unexpected = findUnexpectedKey(rawPatch, SITE_CONTENT_PATCH_KEYS);
  if (unexpected) {
    return { ok: false, error: `Unexpected field "${unexpected}" in site content payload.` };
  }

  const patch: SiteContentPatch = {};

  if (rawPatch.homepageHero !== undefined) {
    if (!isPlainObject(rawPatch.homepageHero)) {
      return { ok: false, error: 'Invalid homepageHero object.' };
    }
    const unexpectedHero = findUnexpectedKey(rawPatch.homepageHero, HERO_KEYS);
    if (unexpectedHero) {
      return { ok: false, error: `Unexpected field "${unexpectedHero}" in homepageHero.` };
    }
    if (
      !isStringWithin(rawPatch.homepageHero.mediaId, 0, 128) ||
      !isSafeMediaImageUrl(rawPatch.homepageHero.imageUrl, true, options.allowLocalDevUrls) ||
      !isStringWithin(rawPatch.homepageHero.alt, 0, 300)
    ) {
      return { ok: false, error: 'Invalid or unsafe homepageHero fields.' };
    }
    patch.homepageHero = {
      mediaId: rawPatch.homepageHero.mediaId,
      imageUrl: rawPatch.homepageHero.imageUrl.trim(),
      alt: rawPatch.homepageHero.alt,
    };
  }

  if (rawPatch.aboutVisual !== undefined) {
    if (!isPlainObject(rawPatch.aboutVisual)) {
      return { ok: false, error: 'Invalid aboutVisual object.' };
    }
    const unexpectedAbout = findUnexpectedKey(rawPatch.aboutVisual, ABOUT_KEYS);
    if (unexpectedAbout) {
      return { ok: false, error: `Unexpected field "${unexpectedAbout}" in aboutVisual.` };
    }
    if (
      !isStringWithin(rawPatch.aboutVisual.mediaId, 0, 128) ||
      !isSafeMediaImageUrl(rawPatch.aboutVisual.imageUrl, true, options.allowLocalDevUrls) ||
      !isStringWithin(rawPatch.aboutVisual.alt, 0, 300) ||
      !isStringWithin(rawPatch.aboutVisual.caption, 0, 300)
    ) {
      return { ok: false, error: 'Invalid or unsafe aboutVisual fields.' };
    }
    patch.aboutVisual = {
      mediaId: rawPatch.aboutVisual.mediaId,
      imageUrl: rawPatch.aboutVisual.imageUrl.trim(),
      alt: rawPatch.aboutVisual.alt,
      caption: rawPatch.aboutVisual.caption,
    };
  }

  if (rawPatch.promotionalGraphics !== undefined) {
    if (!Array.isArray(rawPatch.promotionalGraphics) || rawPatch.promotionalGraphics.length > 20) {
      return { ok: false, error: 'promotionalGraphics must be an array of at most 20 items.' };
    }
    const promos: CmsPromoGraphic[] = [];
    for (let i = 0; i < rawPatch.promotionalGraphics.length; i += 1) {
      const promo = rawPatch.promotionalGraphics[i];
      if (!isPlainObject(promo)) {
        return { ok: false, error: `promotionalGraphics[${i}] must be an object.` };
      }
      const unexpectedPromo = findUnexpectedKey(promo, PROMO_KEYS);
      if (unexpectedPromo) {
        return {
          ok: false,
          error: `Unexpected field "${unexpectedPromo}" in promotionalGraphics[${i}].`,
        };
      }
      if (
        typeof promo.id !== 'string' ||
        !DOC_ID_RE.test(promo.id) ||
        !isStringWithin(promo.title, 0, 180) ||
        !isStringWithin(promo.subtitle, 0, 300) ||
        !isStringWithin(promo.mediaId, 0, 128) ||
        !isSafeMediaImageUrl(promo.imageUrl, true, options.allowLocalDevUrls) ||
        !isSafeNavPathOrHttps(promo.linkPath)
      ) {
        return { ok: false, error: `Invalid or unsafe fields in promotionalGraphics[${i}].` };
      }
      promos.push({
        id: promo.id,
        title: promo.title,
        subtitle: promo.subtitle,
        mediaId: promo.mediaId,
        imageUrl: promo.imageUrl.trim(),
        linkPath: promo.linkPath,
      });
    }
    patch.promotionalGraphics = promos;
  }

  if (rawPatch.homepageContent !== undefined) {
    if (!isPlainObject(rawPatch.homepageContent)) {
      return { ok: false, error: 'homepageContent must be an object.' };
    }
    const unexpectedHc = findUnexpectedKey(rawPatch.homepageContent, HOMEPAGE_CONTENT_KEYS);
    if (unexpectedHc) {
      return { ok: false, error: `Unexpected field "${unexpectedHc}" in homepageContent.` };
    }
    const hc = rawPatch.homepageContent;
    if (
      (hc.kicker !== undefined && !isStringWithin(hc.kicker, 0, 120)) ||
      (hc.headline !== undefined && !isStringWithin(hc.headline, 0, 160)) ||
      (hc.subtitle !== undefined && !isStringWithin(hc.subtitle, 0, 400)) ||
      (hc.primaryCtaLabel !== undefined && !isStringWithin(hc.primaryCtaLabel, 0, 60)) ||
      (hc.secondaryCtaLabel !== undefined && !isStringWithin(hc.secondaryCtaLabel, 0, 60)) ||
      (hc.aboutHeading !== undefined && !isStringWithin(hc.aboutHeading, 0, 120)) ||
      (hc.aboutLead !== undefined && !isStringWithin(hc.aboutLead, 0, 500)) ||
      (hc.aboutBody !== undefined && !isStringWithin(hc.aboutBody, 0, 800)) ||
      (hc.demoHeading !== undefined && !isStringWithin(hc.demoHeading, 0, 120)) ||
      (hc.demoBody !== undefined && !isStringWithin(hc.demoBody, 0, 400))
    ) {
      return { ok: false, error: 'Invalid field values in homepageContent.' };
    }
    patch.homepageContent = {
      ...(typeof hc.kicker === 'string' ? { kicker: hc.kicker } : {}),
      ...(typeof hc.headline === 'string' ? { headline: hc.headline } : {}),
      ...(typeof hc.subtitle === 'string' ? { subtitle: hc.subtitle } : {}),
      ...(typeof hc.primaryCtaLabel === 'string' ? { primaryCtaLabel: hc.primaryCtaLabel } : {}),
      ...(typeof hc.secondaryCtaLabel === 'string'
        ? { secondaryCtaLabel: hc.secondaryCtaLabel }
        : {}),
      ...(typeof hc.aboutHeading === 'string' ? { aboutHeading: hc.aboutHeading } : {}),
      ...(typeof hc.aboutLead === 'string' ? { aboutLead: hc.aboutLead } : {}),
      ...(typeof hc.aboutBody === 'string' ? { aboutBody: hc.aboutBody } : {}),
      ...(typeof hc.demoHeading === 'string' ? { demoHeading: hc.demoHeading } : {}),
      ...(typeof hc.demoBody === 'string' ? { demoBody: hc.demoBody } : {}),
    };
  }

  if (rawPatch.aboutContent !== undefined) {
    if (!isPlainObject(rawPatch.aboutContent)) {
      return { ok: false, error: 'aboutContent must be an object.' };
    }
    const unexpectedAc = findUnexpectedKey(rawPatch.aboutContent, ABOUT_CONTENT_KEYS);
    if (unexpectedAc) {
      return { ok: false, error: `Unexpected field "${unexpectedAc}" in aboutContent.` };
    }
    const ac = rawPatch.aboutContent;
    if (
      (ac.headline !== undefined && !isStringWithin(ac.headline, 0, 160)) ||
      (ac.description !== undefined && !isStringWithin(ac.description, 0, 400)) ||
      (ac.leadParagraph !== undefined && !isStringWithin(ac.leadParagraph, 0, 800)) ||
      (ac.bodyParagraph !== undefined && !isStringWithin(ac.bodyParagraph, 0, 1200))
    ) {
      return { ok: false, error: 'Invalid field values in aboutContent.' };
    }
    let pillars: CmsAboutPillar[] | undefined;
    if (ac.pillars !== undefined) {
      if (!Array.isArray(ac.pillars) || ac.pillars.length > 8) {
        return { ok: false, error: 'aboutContent.pillars must have at most 8 entries.' };
      }
      pillars = [];
      for (const p of ac.pillars) {
        if (!isPlainObject(p)) {
          return { ok: false, error: 'Invalid entry in aboutContent.pillars.' };
        }
        const unexpectedPillar = findUnexpectedKey(p, ABOUT_PILLAR_KEYS);
        if (unexpectedPillar) {
          return {
            ok: false,
            error: `Unexpected field "${unexpectedPillar}" in aboutContent.pillars.`,
          };
        }
        if (
          !isStringWithin(p.index, 1, 16) ||
          !isStringWithin(p.title, 1, 120) ||
          !isStringWithin(p.body, 1, 400)
        ) {
          return { ok: false, error: 'Invalid pillar fields in aboutContent.pillars.' };
        }
        pillars.push({ index: p.index, title: p.title, body: p.body });
      }
    }
    patch.aboutContent = {
      ...(typeof ac.headline === 'string' ? { headline: ac.headline } : {}),
      ...(typeof ac.description === 'string' ? { description: ac.description } : {}),
      ...(typeof ac.leadParagraph === 'string' ? { leadParagraph: ac.leadParagraph } : {}),
      ...(typeof ac.bodyParagraph === 'string' ? { bodyParagraph: ac.bodyParagraph } : {}),
      ...(pillars !== undefined ? { pillars } : {}),
    };
  }

  if (rawPatch.siteSettings !== undefined) {
    if (!isPlainObject(rawPatch.siteSettings)) {
      return { ok: false, error: 'siteSettings must be an object.' };
    }
    const unexpectedSs = findUnexpectedKey(rawPatch.siteSettings, SITE_SETTINGS_KEYS);
    if (unexpectedSs) {
      return { ok: false, error: `Unexpected field "${unexpectedSs}" in siteSettings.` };
    }
    const ss = rawPatch.siteSettings;
    if (
      (ss.brandName !== undefined && !isStringWithin(ss.brandName, 0, 80)) ||
      (ss.tagline !== undefined && !isStringWithin(ss.tagline, 0, 300)) ||
      (ss.location !== undefined && !isStringWithin(ss.location, 0, 160)) ||
      (ss.contactEmail !== undefined &&
        (typeof ss.contactEmail !== 'string' ||
          ss.contactEmail.length > 160 ||
          (ss.contactEmail !== '' && !/^[^\s@]+@[^\s@]+$/.test(ss.contactEmail)))) ||
      (ss.instagramUrl !== undefined &&
        (typeof ss.instagramUrl !== 'string' ||
          (ss.instagramUrl !== '' && !isStrictHttpsUrl(ss.instagramUrl)))) ||
      (ss.youtubeUrl !== undefined &&
        (typeof ss.youtubeUrl !== 'string' ||
          (ss.youtubeUrl !== '' && !isStrictHttpsUrl(ss.youtubeUrl)))) ||
      (ss.spotifyUrl !== undefined &&
        (typeof ss.spotifyUrl !== 'string' ||
          (ss.spotifyUrl !== '' && !isStrictHttpsUrl(ss.spotifyUrl))))
    ) {
      return { ok: false, error: 'Invalid or unsafe field values in siteSettings.' };
    }
    patch.siteSettings = {
      ...(typeof ss.brandName === 'string' ? { brandName: ss.brandName } : {}),
      ...(typeof ss.tagline === 'string' ? { tagline: ss.tagline } : {}),
      ...(typeof ss.location === 'string' ? { location: ss.location } : {}),
      ...(typeof ss.contactEmail === 'string' ? { contactEmail: ss.contactEmail.trim() } : {}),
      ...(typeof ss.instagramUrl === 'string' ? { instagramUrl: ss.instagramUrl.trim() } : {}),
      ...(typeof ss.youtubeUrl === 'string' ? { youtubeUrl: ss.youtubeUrl.trim() } : {}),
      ...(typeof ss.spotifyUrl === 'string' ? { spotifyUrl: ss.spotifyUrl.trim() } : {}),
    };
  }

  return { ok: true, patch };
}
