import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MEDIA_ASSETS,
  SAMPLE_ARTISTS,
  SAMPLE_EVENTS,
  SAMPLE_RELEASES,
  SAMPLE_TICKETED_EVENT,
} from '../data/sampleCatalog';
import { isSafeImageUrl } from '../lib/imagekit';
import {
  filterAuthenticMigrationRecords,
  type FilteredMigrationPlan,
} from '../lib/migrationFilter';
import type { CmsState, MediaItem } from '../types/media';

const DATA_DIR = path.resolve(process.cwd(), '.chenab-data');
export const LOCAL_UPLOAD_DIR = path.resolve(process.cwd(), '.media-uploads');

const MEDIA_FILE = path.join(DATA_DIR, 'media-library.json');
const CMS_FILE = path.join(DATA_DIR, 'cms-state.json');

export function buildBaselineMediaItems(): MediaItem[] {
  const seedTime = '2026-12-01T10:00:00.000Z';
  return [
    {
      id: 'media-seed-hero',
      imagekitFileId: 'seed_hero_chenab_valley',
      originalFilename: 'hero-chenab-valley.jpg',
      displayName: 'Chenab Valley Twilight Gorge',
      url: MEDIA_ASSETS.heroEditorial,
      thumbnailUrl: MEDIA_ASSETS.heroEditorial,
      fileType: 'image/jpeg',
      fileSize: 428000,
      width: 1920,
      height: 1080,
      category: 'Homepage banners',
      folder: '/chenab/homepage-banners',
      associatedEntityType: 'homepage',
      associatedEntityId: 'homepage-hero',
      uploadedAt: seedTime,
      uploadedBy: 'CHENAB System Seed',
      storageProvider: 'local-preview',
    },
    {
      id: 'media-seed-release-01',
      imagekitFileId: 'seed_release_cover_01',
      originalFilename: 'concrete-study-cover.jpg',
      displayName: 'Concrete Study — Release Cover',
      url: MEDIA_ASSETS.releaseCoverOne,
      thumbnailUrl: MEDIA_ASSETS.releaseCoverOne,
      fileType: 'image/jpeg',
      fileSize: 312000,
      width: 1024,
      height: 1024,
      category: 'Release artwork',
      folder: '/chenab/release-artwork',
      associatedEntityType: 'release',
      associatedEntityId: 'sample-release-01',
      uploadedAt: seedTime,
      uploadedBy: 'CHENAB System Seed',
      storageProvider: 'local-preview',
    },
    {
      id: 'media-seed-release-02',
      imagekitFileId: 'seed_release_cover_02',
      originalFilename: 'night-current-cover.jpg',
      displayName: 'Night Current — Release Cover',
      url: MEDIA_ASSETS.releaseCoverTwo,
      thumbnailUrl: MEDIA_ASSETS.releaseCoverTwo,
      fileType: 'image/jpeg',
      fileSize: 284000,
      width: 1024,
      height: 1024,
      category: 'Release artwork',
      folder: '/chenab/release-artwork',
      associatedEntityType: 'release',
      associatedEntityId: 'sample-release-02',
      uploadedAt: seedTime,
      uploadedBy: 'CHENAB System Seed',
      storageProvider: 'local-preview',
    },
    {
      id: 'media-seed-release-03',
      imagekitFileId: 'seed_release_cover_03',
      originalFilename: 'studio-tape-cover.jpg',
      displayName: 'Studio Tape — Release Cover',
      url: MEDIA_ASSETS.releaseCoverThree,
      thumbnailUrl: MEDIA_ASSETS.releaseCoverThree,
      fileType: 'image/jpeg',
      fileSize: 295000,
      width: 1024,
      height: 1024,
      category: 'Release artwork',
      folder: '/chenab/release-artwork',
      associatedEntityType: 'release',
      associatedEntityId: 'sample-release-03',
      uploadedAt: seedTime,
      uploadedBy: 'CHENAB System Seed',
      storageProvider: 'local-preview',
    },
    {
      id: 'media-seed-artist-01',
      imagekitFileId: 'seed_artist_portrait_01',
      originalFilename: 'artist-portrait-01.jpg',
      displayName: 'Placeholder Artist 01 — Studio Portrait',
      url: MEDIA_ASSETS.artistPortraitOne,
      thumbnailUrl: MEDIA_ASSETS.artistPortraitOne,
      fileType: 'image/jpeg',
      fileSize: 365000,
      width: 960,
      height: 1280,
      category: 'Artist photographs',
      folder: '/chenab/artist-photographs',
      associatedEntityType: 'artist',
      associatedEntityId: 'sample-artist-01',
      uploadedAt: seedTime,
      uploadedBy: 'CHENAB System Seed',
      storageProvider: 'local-preview',
    },
    {
      id: 'media-seed-event-01',
      imagekitFileId: 'seed_event_poster_01',
      originalFilename: 'chenab-session-01-poster.jpg',
      displayName: 'CHENAB Session 01 — Event Poster',
      url: MEDIA_ASSETS.eventPosterSession,
      thumbnailUrl: MEDIA_ASSETS.eventPosterSession,
      fileType: 'image/jpeg',
      fileSize: 392000,
      width: 960,
      height: 1280,
      category: 'Event posters',
      folder: '/chenab/event-posters',
      associatedEntityType: 'event',
      associatedEntityId: 'sample-event-01',
      uploadedAt: seedTime,
      uploadedBy: 'CHENAB System Seed',
      storageProvider: 'local-preview',
    },
  ];
}

export function buildBaselineCmsState(): CmsState {
  return {
    homepageHero: {
      mediaId: 'media-seed-hero',
      imageUrl: MEDIA_ASSETS.heroEditorial,
      alt: 'Monochrome twilight view of the Chenab Valley river gorge and mountains',
    },
    aboutVisual: {
      mediaId: 'media-seed-hero',
      imageUrl: MEDIA_ASSETS.heroEditorial,
      alt: 'Monochrome editorial view of the Chenab Valley mountains and river',
      caption: 'Chenab Valley · Geographic origin of CHENAB Media',
    },
    promotionalGraphics: [
      {
        id: 'promo-01',
        title: 'CHENAB Session 01 — Live Showcase',
        subtitle: 'Independent underground hip-hop programme',
        mediaId: 'media-seed-event-01',
        imageUrl: MEDIA_ASSETS.eventPosterSession,
        linkPath: '/ticket',
      },
    ],
    releases: SAMPLE_RELEASES.map((release, idx) => ({
      ...release,
      coverMediaId:
        idx === 0
          ? 'media-seed-release-01'
          : idx === 1
            ? 'media-seed-release-02'
            : idx === 2
              ? 'media-seed-release-03'
              : undefined,
      publishStatus: 'published',
      sortOrder: idx,
    })),
    artists: SAMPLE_ARTISTS.map((artist, idx) => ({
      ...artist,
      portraitMediaId: idx === 0 ? 'media-seed-artist-01' : undefined,
      publishStatus: 'published',
      sortOrder: idx,
    })),
    events: SAMPLE_EVENTS.map((eventItem, idx) => ({
      ...eventItem,
      posterMediaId: idx === 0 ? 'media-seed-event-01' : undefined,
      publishStatus: 'published',
      sortOrder: idx,
    })),
    ticketedEvent: {
      ...SAMPLE_TICKETED_EVENT,
      posterMediaId: 'media-seed-event-01',
    },
    publishStatus: 'published',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Read-only inspection of any explicitly supplied local JSON files in .chenab-data/
 * for non-destructive migration into Cloud Firestore.
 * NEVER falls back to sampleCatalog.ts or seed media, and strictly excludes all
 * sample/placeholder entries. Never mutates local files.
 */
export function readLegacyMigrationSnapshot(): {
  plan: FilteredMigrationPlan;
  sourceFound: { localCmsFile: boolean; localMediaFile: boolean };
} {
  let localCmsFile = false;
  let localMediaFile = false;
  let rawCms: CmsState | null = null;
  let rawMediaItems: MediaItem[] = [];

  if (fs.existsSync(CMS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(CMS_FILE, 'utf8')) as CmsState;
      if (parsed && typeof parsed === 'object' && parsed.homepageHero) {
        localCmsFile = true;
        rawCms = parsed;
      }
    } catch {
      rawCms = null;
    }
  }

  if (fs.existsSync(MEDIA_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(MEDIA_FILE, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        localMediaFile = true;
        rawMediaItems = parsed as MediaItem[];
      }
    } catch {
      rawMediaItems = [];
    }
  }

  const plan = filterAuthenticMigrationRecords({
    cms: rawCms,
    mediaItems: rawMediaItems,
  });

  return {
    plan,
    sourceFound: { localCmsFile, localMediaFile },
  };
}

export function validateCmsPayloadUrls(state: CmsState): boolean {
  const urls: Array<string | undefined> = [
    state.homepageHero?.imageUrl,
    state.aboutVisual?.imageUrl,
    ...(state.promotionalGraphics ?? []).map((p) => p.imageUrl),
    ...(state.releases ?? []).map((r) => r.coverImage),
    ...(state.artists ?? []).map((a) => a.portraitImage),
    ...(state.events ?? []).map((e) => e.posterImage),
    state.ticketedEvent?.posterImage,
  ];

  return urls.every((url) => !url || isSafeImageUrl(url));
}

/**
 * Stores a preview binary strictly confined inside LOCAL_UPLOAD_DIR when
 * ImageKit server credentials are not configured yet.
 */
export function saveLocalPreviewImage(
  buffer: Buffer,
  safeFilename: string
): { fileId: string; url: string } {
  fs.mkdirSync(LOCAL_UPLOAD_DIR, { recursive: true });
  const uniquePrefix = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const storedName = `${uniquePrefix}-${safeFilename}`;
  const resolved = path.resolve(LOCAL_UPLOAD_DIR, storedName);
  if (!resolved.startsWith(LOCAL_UPLOAD_DIR + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  fs.writeFileSync(resolved, buffer);
  return {
    fileId: `local_${uniquePrefix}`,
    url: `/api/media/local/${encodeURIComponent(storedName)}`,
  };
}
