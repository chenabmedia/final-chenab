import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import {
  computeCenteredCropRect,
  validateImageDimensions,
} from '../src/lib/mediaValidation';
import { getActivePaymentGatewayStatus } from '../src/lib/payments/paymentGateway';
import { resolveEntityPublishStatus } from '../src/server/firebaseAdmin';
import { validateAndSanitizeCmsPayload } from '../src/server/payloadValidation';
import type { CmsState } from '../src/types/media';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr !== 'object') {
        srv.close();
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function buildExtendedCms(): CmsState {
  return {
    homepageHero: {
      mediaId: 'media-01',
      imageUrl: 'https://ik.imagekit.io/chenab/hero.jpg',
      alt: 'CHENAB hero image',
    },
    aboutVisual: {
      mediaId: 'media-02',
      imageUrl: 'https://ik.imagekit.io/chenab/about.jpg',
      alt: 'CHENAB Valley landscape',
      caption: 'Chenab Valley',
    },
    promotionalGraphics: [],
    ticketedEvent: {
      id: 'chenab-live-01',
      title: 'Winter Session',
      subtitle: 'Live Showcase',
      date: '2027-01-15',
      doorsOpen: '18:30 IST',
      venueName: 'Studio Hall',
      venueAddress: 'Jammu',
      ageRestriction: '18+',
      posterImage: 'https://ik.imagekit.io/chenab/poster.jpg',
      posterMediaId: 'media-03',
      bookingNotes: ['Arrive 20 minutes before doors open.'],
      categories: [
        {
          id: 'cat-ga',
          name: 'General Admission',
          description: 'Standing entry pass',
          priceInr: 499,
          availableQuantity: 120,
          maxPerOrder: 4,
        },
      ],
      isSamplePlaceholder: false,
    },
    releases: [
      {
        id: 'rel-01',
        catalogNumber: 'CHN-101',
        title: 'River Echo',
        artistName: 'Zaid',
        artistSlug: 'zaid',
        releaseType: 'EP',
        releaseDate: '2026-12-01',
        streamingUrl: 'https://open.spotify.com/album/abc',
        streamingLabel: 'Listen on Spotify',
        coverImage: 'https://ik.imagekit.io/chenab/cover.jpg',
        coverMediaId: 'media-04',
        notes: 'Recorded in Jammu.',
        credits: 'Produced by Zaid · Mastered by CHENAB Studio',
        tracks: [{ number: '01', title: 'Opening', duration: '03:15' }],
        publishStatus: 'archived',
        sortOrder: 0,
      },
    ],
    artists: [
      {
        id: 'art-01',
        slug: 'zaid',
        name: 'Zaid',
        discipline: 'Producer / Songwriter',
        origin: 'Chenab Valley, J&K',
        bio: 'Independent music producer.',
        portraitImage: 'https://ik.imagekit.io/chenab/artist.jpg',
        portraitMediaId: 'media-05',
        socialLinks: { instagram: 'https://instagram.com/zaid' },
        publishStatus: 'published',
        sortOrder: 0,
      },
    ],
    events: [
      {
        id: 'ev-01',
        slug: 'winter-session',
        title: 'Winter Session',
        date: '2027-01-15',
        time: '19:00 IST',
        venue: 'Studio Hall',
        city: 'Jammu',
        status: 'Tickets Live',
        posterImage: 'https://ik.imagekit.io/chenab/poster.jpg',
        posterMediaId: 'media-03',
        description: 'Winter showcase in Jammu.',
        ticketPath: '/ticket',
        lineupNote: 'Doors 18:30 IST',
        publishStatus: 'archived',
        sortOrder: 0,
      },
    ],
    homepageContent: {
      kicker: 'Chenab Valley · Jammu & Kashmir',
      headline: 'CHENAB MEDIA',
      subtitle: 'Independent record label and music company.',
      primaryCtaLabel: 'Music Catalogue',
      secondaryCtaLabel: 'Submit Demo',
      aboutHeading: 'Jammu & Kashmir',
      aboutLead: 'Independent label and live events.',
      aboutBody: 'Direct collaboration from demo to master.',
      demoHeading: 'Send a Demo',
      demoBody: 'Share private streaming links for A&R review.',
    },
    aboutContent: {
      headline: 'CHENAB Media',
      description: 'Independent music company based in Jammu & Kashmir.',
      leadParagraph: 'Artist-focused music production and live showcases.',
      bodyParagraph: 'Working directly across release management and live performance.',
      pillars: [
        {
          index: '01',
          title: 'Artist Development',
          body: 'Direct creative and production guidance.',
        },
      ],
    },
    siteSettings: {
      brandName: 'CHENAB Media',
      tagline: 'Independent music company in Jammu & Kashmir.',
      location: 'Chenab Valley, Jammu & Kashmir, India',
      contactEmail: 'support@chenabmedia.in',
      instagramUrl: 'https://instagram.com/chenabmedia',
      youtubeUrl: 'https://youtube.com/@chenabmedia',
      spotifyUrl: 'https://open.spotify.com/label/chenab',
    },
    publishStatus: 'draft',
    updatedAt: '2026-12-16T10:00:00.000Z',
  };
}

test('validateAndSanitizeCmsPayload accepts extended Website CMS, credits, archived status, and Tickets Live event status', () => {
  const cms = buildExtendedCms();
  const validResult = validateAndSanitizeCmsPayload(cms, { allowLocalDevUrls: false });
  assert.equal(validResult.ok, true);
  if (validResult.ok) {
    assert.equal(validResult.cms.releases[0]?.credits, cms.releases[0].credits);
    assert.equal(validResult.cms.releases[0]?.publishStatus, 'archived');
    assert.equal(validResult.cms.events[0]?.status, 'Tickets Live');
    assert.equal(validResult.cms.siteSettings?.contactEmail, 'support@chenabmedia.in');
    assert.equal(validResult.cms.aboutContent?.pillars?.length, 1);
  }

  // Rejects invalid contact email
  const badEmail = validateAndSanitizeCmsPayload(
    {
      ...cms,
      siteSettings: { ...cms.siteSettings, contactEmail: 'not-an-email' },
    },
    { allowLocalDevUrls: false }
  );
  assert.equal(badEmail.ok, false);

  // Rejects insecure http:// social URL
  const badInstagram = validateAndSanitizeCmsPayload(
    {
      ...cms,
      siteSettings: { ...cms.siteSettings, instagramUrl: 'http://instagram.com/chenab' },
    },
    { allowLocalDevUrls: false }
  );
  assert.equal(badInstagram.ok, false);

  // Rejects unexpected field inside homepageContent
  const extraHomeField = validateAndSanitizeCmsPayload(
    {
      ...cms,
      homepageContent: { ...cms.homepageContent, injectHtml: '<script>' } as never,
    },
    { allowLocalDevUrls: false }
  );
  assert.equal(extraHomeField.ok, false);
});

test('resolveEntityPublishStatus enforces RBAC rules for archived status across roles and modes', () => {
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'draft',
      requestedStatus: 'archived',
      existingStatus: 'published',
      actorRole: 'admin',
    }),
    'archived'
  );
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'publish',
      requestedStatus: 'archived',
      existingStatus: 'archived',
      actorRole: 'super_admin',
    }),
    'archived'
  );
  // Editor cannot archive or promote via draft saves on a published item
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'draft',
      requestedStatus: 'archived',
      existingStatus: 'published',
      actorRole: 'editor',
    }),
    'published'
  );
  // Editor keeping an archived item in draft mode keeps it archived
  assert.equal(
    resolveEntityPublishStatus({
      mode: 'draft',
      requestedStatus: 'published',
      existingStatus: 'archived',
      actorRole: 'editor',
    }),
    'archived'
  );
});

test('mediaValidation validates pixel bounds and computes centered & panned crop rectangles accurately', () => {
  // Too small
  const tooSmall = validateImageDimensions(199, 500, 'square');
  assert.equal(tooSmall.valid, false);
  assert.ok(tooSmall.error);

  // Too large
  const tooLarge = validateImageDimensions(21000, 1000, 'free');
  assert.equal(tooLarge.valid, false);

  // Valid bounds but below preset recommendation warns without blocking
  const warnsSquare = validateImageDimensions(400, 400, 'square');
  assert.equal(warnsSquare.valid, true);
  assert.equal(warnsSquare.meetsRecommended, false);
  assert.ok(warnsSquare.warning);

  // High-res square passes cleanly
  const idealSquare = validateImageDimensions(1200, 1200, 'square');
  assert.equal(idealSquare.valid, true);
  assert.equal(idealSquare.meetsRecommended, true);
  assert.equal(idealSquare.warning, undefined);

  // Centered 1:1 crop on 1600x1000 landscape photo
  const squareCrop = computeCenteredCropRect({
    imgWidth: 1600,
    imgHeight: 1000,
    targetRatio: 1,
    zoom: 1,
    panX: 0,
    panY: 0,
  });
  assert.deepEqual(squareCrop, { sx: 300, sy: 0, sWidth: 1000, sHeight: 1000 });

  // Panned right edge + zoom 2x on 1600x1000 image
  const zoomedRight = computeCenteredCropRect({
    imgWidth: 1600,
    imgHeight: 1000,
    targetRatio: 1,
    zoom: 2,
    panX: 5, // clamped to 1
    panY: 0,
  });
  assert.equal(zoomedRight.sWidth, 500);
  assert.equal(zoomedRight.sHeight, 500);
  assert.equal(zoomedRight.sx, 1100);
  assert.equal(zoomedRight.sy, 250);
});

test('getActivePaymentGatewayStatus stays disabled and provider-independent by default', () => {
  const status = getActivePaymentGatewayStatus({ provider: '', checkoutEnabled: false });
  assert.equal(status.provider, null);
  assert.equal(status.configured, false);
  assert.equal(status.checkoutEnabled, false);
  assert.equal(status.mode, 'approval-pending');
});

test('New ticket, payment, and CMS delete Express routes require admin/super_admin RBAC and reject unauthenticated callers with 401', async () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  const deleteLoopIdx = serverSrc.indexOf("for (const entityType of ['releases', 'artists', 'events'] as const)");
  assert.ok(deleteLoopIdx > -1, 'Expected parameterized CMS entity DELETE loop in server.ts');
  const deleteSnippet = serverSrc.slice(deleteLoopIdx, deleteLoopIdx + 240);
  assert.ok(deleteSnippet.includes('`/api/admin/${entityType}/:id`'));
  assert.ok(deleteSnippet.includes('requireFirebaseAdmin'));
  assert.ok(deleteSnippet.includes("requireRoles('super_admin', 'admin')"));

  for (const route of ["'/api/admin/tickets/:id'", "'/api/admin/payments/:id'"]) {
    const idx = serverSrc.indexOf(route);
    assert.ok(idx > -1, `Expected route ${route} in server.ts`);
    const snippet = serverSrc.slice(idx, idx + 220);
    assert.ok(snippet.includes('requireFirebaseAdmin'), `${route} missing requireFirebaseAdmin`);
    assert.ok(
      snippet.includes("requireRoles('super_admin', 'admin')"),
      `${route} missing requireRoles('super_admin', 'admin')`
    );
  }

  const prevNodeEnv = process.env.NODE_ENV;
  const prevStrict = process.env.STRICT_ADMIN_SDK;
  const prevSkipStart = process.env.SKIP_SERVER_AUTO_START;
  const prevDisableVite = process.env.DISABLE_VITE_MIDDLEWARE;
  const prevCorsExtra = process.env.CORS_ALLOWED_ORIGINS;

  process.env.NODE_ENV = 'production';
  process.env.STRICT_ADMIN_SDK = 'true';
  process.env.SKIP_SERVER_AUTO_START = 'true';
  process.env.DISABLE_VITE_MIDDLEWARE = 'true';
  process.env.CORS_ALLOWED_ORIGINS = '';

  const { createAppServer } = await import('../server');
  const app = await createAppServer();
  const port = await getFreePort();
  const server = app.listen(port, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const unauthTicket = await fetch(`${baseUrl}/api/admin/tickets/ord-01`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'confirmed' }),
    });
    assert.equal(unauthTicket.status, 401);

    const unauthPayment = await fetch(`${baseUrl}/api/admin/payments/tx-01`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reconciliationStatus: 'matched' }),
    });
    assert.equal(unauthPayment.status, 401);

    for (const entityType of ['releases', 'artists', 'events']) {
      const unauthDelete = await fetch(`${baseUrl}/api/admin/${entityType}/sample-id-01`, {
        method: 'DELETE',
      });
      assert.equal(unauthDelete.status, 401, `Expected 401 for unauthenticated DELETE /api/admin/${entityType}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    process.env.NODE_ENV = prevNodeEnv;
    process.env.STRICT_ADMIN_SDK = prevStrict;
    process.env.SKIP_SERVER_AUTO_START = prevSkipStart;
    process.env.DISABLE_VITE_MIDDLEWARE = prevDisableVite;
    process.env.CORS_ALLOWED_ORIGINS = prevCorsExtra;
  }
});
