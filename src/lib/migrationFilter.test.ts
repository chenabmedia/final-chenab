import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_ASSETS,
  SAMPLE_ARTISTS,
  SAMPLE_EVENTS,
  SAMPLE_RELEASES,
  SAMPLE_TICKETED_EVENT,
} from '../data/sampleCatalog';
import { buildBaselineCmsState, buildBaselineMediaItems } from '../server/store';
import {
  filterAuthenticMigrationRecords,
  findSamplePlaceholderIdsInCms,
} from './migrationFilter';

test('strictly excludes all sampleCatalog artists, releases, events, seed media, and placeholder sitePages', () => {
  const baselineCms = buildBaselineCmsState();
  const baselineMedia = buildBaselineMediaItems();

  const plan = filterAuthenticMigrationRecords({
    cms: baselineCms,
    mediaItems: baselineMedia,
  });

  assert.equal(plan.artists.length, 0);
  assert.equal(plan.releases.length, 0);
  assert.equal(plan.events.length, 0);
  assert.equal(plan.mediaItems.length, 0);
  assert.equal(plan.sitePagesDraft, null);
  assert.equal(plan.hasAuthenticContent, false);
  assert.equal(plan.excludedSampleIds.artists.length, SAMPLE_ARTISTS.length);
  assert.equal(plan.excludedSampleIds.releases.length, SAMPLE_RELEASES.length);
  assert.equal(plan.excludedSampleIds.events.length, SAMPLE_EVENTS.length);
  assert.equal(plan.excludedSampleIds.mediaLibrary.length, baselineMedia.length);
  assert.equal(plan.excludedSampleIds.sitePagesExcluded, true);
});

test('keeps genuine CHENAB records while stripping any mixed-in sample records', () => {
  const plan = filterAuthenticMigrationRecords({
    cms: {
      homepageHero: {
        mediaId: 'media-real-hero',
        imageUrl: 'https://ik.imagekit.io/chenab/homepage/valley-hero.jpg',
        alt: 'Chenab Valley',
      },
      aboutVisual: {
        mediaId: 'media-seed-hero',
        imageUrl: MEDIA_ASSETS.heroEditorial,
        alt: 'Seed',
        caption: 'Seed',
      },
      promotionalGraphics: [],
      ticketedEvent: SAMPLE_TICKETED_EVENT,
      artists: [
        ...SAMPLE_ARTISTS.map((a) => ({ ...a, publishStatus: 'published' as const })),
        {
          id: 'artist-real-01',
          slug: 'real-chenab-artist',
          name: 'Authentic CHENAB Artist',
          discipline: 'Hip-Hop',
          origin: 'Doda, J&K',
          bio: 'Official artist bio.',
          portraitImage: 'https://ik.imagekit.io/chenab/artists/real.jpg',
          portraitMediaId: 'media-real-artist-01',
          socialLinks: {},
          publishStatus: 'published',
        },
      ],
      releases: [
        ...SAMPLE_RELEASES.map((r) => ({ ...r, publishStatus: 'published' as const })),
        {
          id: 'release-real-01',
          catalogNumber: 'CHN-101',
          title: 'Authentic Release',
          artistName: 'Authentic CHENAB Artist',
          artistSlug: 'real-chenab-artist',
          releaseType: 'Single',
          releaseDate: '2026-12-01',
          streamingUrl: 'https://open.spotify.com/track/real',
          streamingLabel: 'Spotify',
          coverImage: 'https://ik.imagekit.io/chenab/releases/real.jpg',
          coverMediaId: 'media-real-release-01',
          notes: 'Official release notes.',
          tracks: [{ number: '01', title: 'Authentic Release', duration: '03:12' }],
          publishStatus: 'published',
        },
      ],
      events: [...SAMPLE_EVENTS.map((e) => ({ ...e, publishStatus: 'published' as const }))],
      updatedAt: '2026-12-13T00:00:00.000Z',
    },
    mediaItems: [
      ...buildBaselineMediaItems(),
      {
        id: 'media-real-hero',
        imagekitFileId: 'ik_real_12345',
        originalFilename: 'valley-hero.jpg',
        displayName: 'Official Valley Hero',
        url: 'https://ik.imagekit.io/chenab/homepage/valley-hero.jpg',
        thumbnailUrl: 'https://ik.imagekit.io/chenab/homepage/valley-hero.jpg?tr=w-480',
        fileType: 'image/jpeg',
        fileSize: 220000,
        width: 1920,
        height: 1080,
        category: 'Homepage banners',
        folder: '/chenab/homepage-banners',
        associatedEntityType: 'homepage',
        associatedEntityId: 'homepage-hero',
        uploadedAt: '2026-12-13T00:00:00.000Z',
        uploadedBy: 'shahtohid722@gmail.com',
        storageProvider: 'imagekit',
      },
    ],
  });

  assert.equal(plan.hasAuthenticContent, true);
  assert.equal(plan.artists.length, 1);
  assert.equal(plan.artists[0].id, 'artist-real-01');
  assert.equal(plan.releases.length, 1);
  assert.equal(plan.releases[0].id, 'release-real-01');
  assert.equal(plan.events.length, 0);
  assert.equal(plan.mediaItems.length, 1);
  assert.equal(plan.mediaItems[0].id, 'media-real-hero');
  assert.ok(plan.sitePagesDraft !== null);
  assert.equal(plan.sitePagesDraft.homepageHero.mediaId, 'media-real-hero');
  // Seed about visual was stripped cleanly
  assert.equal(plan.sitePagesDraft.aboutVisual.mediaId, '');
  assert.equal(plan.sitePagesDraft.aboutVisual.imageUrl, '');
});

test('returns empty authentic plan when no local files exist', () => {
  const plan = filterAuthenticMigrationRecords({ cms: null, mediaItems: [] });
  assert.equal(plan.hasAuthenticContent, false);
  assert.equal(plan.sitePagesDraft, null);
  assert.equal(plan.artists.length, 0);
  assert.equal(plan.releases.length, 0);
  assert.equal(plan.events.length, 0);
  assert.equal(plan.mediaItems.length, 0);
});

test('findSamplePlaceholderIdsInCms flags sample catalog records and allows clean authentic CMS state', () => {
  const baselineFlags = findSamplePlaceholderIdsInCms(buildBaselineCmsState());
  assert.ok(baselineFlags.length >= 9);
  assert.ok(baselineFlags.some((f) => f.includes('sample-artist-01')));
  assert.ok(baselineFlags.some((f) => f.includes('sample-release-01')));
  assert.ok(baselineFlags.some((f) => f.includes('sample-event-01')));

  const authenticFlags = findSamplePlaceholderIdsInCms({
    homepageHero: {
      mediaId: 'media-real-01',
      imageUrl: 'https://ik.imagekit.io/chenab/homepage/hero.jpg',
      alt: 'CHENAB',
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
      id: 'chenab-live-01',
      title: 'CHENAB Live',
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
    },
    updatedAt: '2026-12-13T00:00:00.000Z',
  });
  assert.deepEqual(authenticFlags, []);
});
