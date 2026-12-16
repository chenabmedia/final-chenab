import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmptyPublishedCmsState,
  sanitizePublishedCmsForPublic,
} from '../src/lib/cmsEmptyState';
import {
  buildImageKitSrcSet,
  buildSquareImageUrl,
} from '../src/lib/imagekit';
import { findSamplePlaceholderIdsInCms } from '../src/lib/migrationFilter';
import { buildBaselineCmsState } from '../src/server/store';

test('Empty published CMS state contains zero sample or placeholder records', () => {
  const empty = createEmptyPublishedCmsState();
  assert.equal(empty.artists.length, 0);
  assert.equal(empty.releases.length, 0);
  assert.equal(empty.events.length, 0);
  assert.equal(empty.promotionalGraphics.length, 0);
  assert.equal(empty.homepageHero.imageUrl, '');
  assert.equal(empty.aboutVisual.imageUrl, '');
  assert.equal(empty.ticketedEvent.title, '');
  assert.equal(empty.ticketedEvent.categories.length, 0);
});

test('sanitizePublishedCmsForPublic strips all sample items while preserving authentic CHENAB records', () => {
  const mixed = buildBaselineCmsState();
  mixed.homepageHero = {
    mediaId: 'media-real-hero',
    imageUrl: 'https://ik.imagekit.io/chenab/hero-real.jpg',
    alt: 'Real CHENAB hero',
  };
  mixed.artists.push({
    id: 'artist-real-01',
    slug: 'kashmir-voice',
    name: 'Zoya Bhat',
    discipline: 'Vocalist',
    origin: 'Doda, J&K',
    portraitImage: 'https://ik.imagekit.io/chenab/zoya.jpg',
    portraitMediaId: 'media-real-artist',
    bio: 'Authentic CHENAB roster artist.',
    socialLinks: {},
    publishStatus: 'published',
    sortOrder: 0,
  });
  mixed.releases.push({
    id: 'release-real-01',
    catalogNumber: 'CHN-011',
    title: 'River Stone',
    artistName: 'Zoya Bhat',
    artistSlug: 'kashmir-voice',
    releaseType: 'Single',
    releaseDate: '2026-12-20',
    streamingUrl: 'https://open.spotify.com/track/riverstone',
    streamingLabel: 'Spotify',
    coverImage: 'https://ik.imagekit.io/chenab/river-stone.jpg',
    coverMediaId: 'media-real-cover',
    notes: 'Authentic release.',
    tracks: [{ number: '01', title: 'River Stone', duration: '03:12' }],
    publishStatus: 'published',
    sortOrder: 0,
  });

  const sanitized = sanitizePublishedCmsForPublic(mixed);

  assert.equal(sanitized.homepageHero.imageUrl, 'https://ik.imagekit.io/chenab/hero-real.jpg');
  assert.deepEqual(
    sanitized.artists.map((a) => a.id),
    ['artist-real-01']
  );
  assert.deepEqual(
    sanitized.releases.map((r) => r.id),
    ['release-real-01']
  );
  assert.equal(sanitized.events.length, 0);
  assert.equal(sanitized.promotionalGraphics.length, 0);
  assert.equal(sanitized.ticketedEvent.id, '');
  assert.equal(sanitized.ticketedEvent.categories.length, 0);
});

test('Sample records cannot pass publish validation', () => {
  const sampleCms = buildBaselineCmsState();
  const flagged = findSamplePlaceholderIdsInCms(sampleCms);
  assert.ok(flagged.some((id) => id.includes('sample-artist-01')));
  assert.ok(flagged.some((id) => id.includes('sample-release-01')));
  assert.ok(flagged.some((id) => id.includes('sample-event-01')));
});

test('Public frontend modules do not import sampleCatalog and artist cards enforce 1:1 aspect ratio', () => {
  const publicFiles = [
    'src/lib/cmsContext.tsx',
    'src/pages/HomePage.tsx',
    'src/pages/MusicPage.tsx',
    'src/pages/ArtistsPage.tsx',
    'src/pages/EventsPage.tsx',
    'src/pages/TicketPage.tsx',
    'src/pages/AboutPage.tsx',
    'src/components/ArtistModal.tsx',
    'src/components/ReleaseModal.tsx',
  ];

  for (const relPath of publicFiles) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.equal(
      content.includes('sampleCatalog'),
      false,
      `${relPath} must not import sampleCatalog`
    );
  }

  const homeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/HomePage.tsx'), 'utf8');
  const artistsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/ArtistsPage.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ArtistModal.tsx'), 'utf8');

  assert.equal(homeSrc.includes('aspectClass="aspect-square"'), true);
  assert.equal(artistsSrc.includes('aspectClass="aspect-square"'), true);
  assert.equal(artistsSrc.includes('aspect-[3/4]'), false);
  assert.equal(modalSrc.includes('aspectClass="aspect-square"'), true);
  assert.equal(modalSrc.includes('aspect-[3/4]'), false);
});

test('ImageKit 1:1 square transforms generate explicit square derivatives without modifying original URLs', () => {
  const original = 'https://ik.imagekit.io/chenab/artists/portrait.jpg';
  const squareUrl = buildSquareImageUrl(original, 800);
  const parsed = new URL(squareUrl);
  assert.equal(parsed.searchParams.get('tr'), 'w-800,h-800,c-maintain_ratio,fo-auto,q-auto,f-auto');
  assert.equal(original, 'https://ik.imagekit.io/chenab/artists/portrait.jpg');

  const srcSet = buildImageKitSrcSet(original, [400, 800], {
    square: true,
    crop: 'maintain_ratio',
    focus: 'auto',
  });
  const candidates = (srcSet ?? '').split(',').map((entry) => entry.trim().split(' '));
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0][1], '400w');
  assert.equal(
    new URL(candidates[0][0]).searchParams.get('tr'),
    'w-400,h-400,c-maintain_ratio,fo-auto,q-auto,f-auto'
  );
  assert.equal(candidates[1][1], '800w');
  assert.equal(
    new URL(candidates[1][0]).searchParams.get('tr'),
    'w-800,h-800,c-maintain_ratio,fo-auto,q-auto,f-auto'
  );

  // Non-ImageKit local/external URLs remain unchanged
  assert.equal(buildSquareImageUrl('/api/media/local/test.jpg', 800), '/api/media/local/test.jpg');
});
