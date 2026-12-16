import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLE_RELEASES, SAMPLE_TICKETED_EVENT } from '../data/sampleCatalog';
import {
  buildProviderNeutralOrderIntent,
  getActivePaymentGatewayStatus,
} from './payments/paymentGateway';
import { getRouteMeta, normalizePathname, ROUTE_METADATA } from './seo';
import {
  calculateTicketOrder,
  filterReleases,
  formatInr,
  isValidEmailAddress,
  validateContactInquiry,
  validateDemoSubmission,
  validateTicketBooking,
} from './validation';

test('validateDemoSubmission rejects incomplete or invalid fields (including http:// URLs) and accepts valid payload', () => {
  const invalidErrors = validateDemoSubmission({
    artistName: '',
    email: 'not-an-email',
    location: '',
    projectTitle: '',
    streamingLink: 'ftp://invalid.link',
    genreOrStyle: '',
    notes: '',
    rightsConfirmed: false,
  });

  assert.ok(invalidErrors.artistName);
  assert.ok(invalidErrors.email);
  assert.ok(invalidErrors.location);
  assert.ok(invalidErrors.projectTitle);
  assert.ok(invalidErrors.streamingLink);
  assert.ok(invalidErrors.genreOrStyle);
  assert.ok(invalidErrors.rightsConfirmed);

  const insecureUrlErrors = validateDemoSubmission({
    artistName: 'Test Artist',
    email: 'artist@chenabmedia.in',
    location: 'Doda, J&K',
    projectTitle: 'Valley Study',
    streamingLink: 'http://soundcloud.com/example/private-demo',
    genreOrStyle: 'Underground Hip-Hop',
    notes: 'Produced independently.',
    rightsConfirmed: true,
  });
  assert.ok(insecureUrlErrors.streamingLink);

  assert.equal(isValidEmailAddress('admin@chenabmedia.in'), true);
  assert.equal(isValidEmailAddress('a@b'), false);
  assert.equal(isValidEmailAddress('user @example.com'), false);

  const validErrors = validateDemoSubmission({
    artistName: 'Test Artist',
    email: 'artist@chenabmedia.in',
    location: 'Doda, J&K',
    projectTitle: 'Valley Study',
    streamingLink: 'https://soundcloud.com/example/private-demo',
    genreOrStyle: 'Underground Hip-Hop',
    notes: 'Produced independently.',
    rightsConfirmed: true,
  });

  assert.deepEqual(validErrors, {});
});

test('validateContactInquiry enforces message length and valid email', () => {
  const errors = validateContactInquiry({
    name: 'A',
    email: 'bad@',
    department: 'General',
    subject: 'Hi',
    message: 'Too short',
  });

  assert.ok(errors.name);
  assert.ok(errors.email);
  assert.ok(errors.subject);
  assert.ok(errors.message);

  const valid = validateContactInquiry({
    name: 'Aarav Sharma',
    email: 'aarav@example.com',
    department: 'Booking & Events',
    subject: 'Live venue showcase inquiry',
    message: 'We would like to discuss hosting an independent showcase in Jammu.',
  });

  assert.deepEqual(valid, {});
});

test('filterReleases filters by release type and search query', () => {
  const eps = filterReleases(SAMPLE_RELEASES, 'EP', '');
  assert.equal(eps.length, 1);
  assert.equal(eps[0].catalogNumber, 'CHN-001');

  const singles = filterReleases(SAMPLE_RELEASES, 'Single', '');
  assert.equal(singles.length, 2);

  const searchByCatalog = filterReleases(SAMPLE_RELEASES, 'All', 'CHN-003');
  assert.equal(searchByCatalog.length, 1);
  assert.equal(searchByCatalog[0].releaseType, 'Album');

  const noMatch = filterReleases(SAMPLE_RELEASES, 'Album', 'nonexistent');
  assert.equal(noMatch.length, 0);
});

test('calculateTicketOrder computes accurate INR totals and enforces order caps', () => {
  const categories = SAMPLE_TICKETED_EVENT.categories;
  const earlyOrder = calculateTicketOrder(categories, 'tier-early', 3);
  assert.ok(earlyOrder);
  assert.equal(earlyOrder.quantity, 3);
  assert.equal(earlyOrder.subtotalInr, 499 * 3);
  assert.equal(formatInr(earlyOrder.subtotalInr), 'INR 1,497');

  // Clamps above maxPerOrder (2 for tier-front)
  const clampedFront = calculateTicketOrder(categories, 'tier-front', 10);
  assert.ok(clampedFront);
  assert.equal(clampedFront.quantity, 2);
  assert.equal(clampedFront.subtotalInr, 1499 * 2);

  // Unknown tier returns null
  assert.equal(calculateTicketOrder(categories, 'tier-unknown', 1), null);
});

test('validateTicketBooking validates attendee details and provider-neutral gateway builds paise intent cleanly', () => {
  const categories = SAMPLE_TICKETED_EVENT.categories;
  const bookingErrors = validateTicketBooking(
    {
      categoryId: 'tier-general',
      quantity: 2,
      attendeeName: '',
      attendeeEmail: 'invalid',
      attendeePhone: '123',
    },
    categories
  );

  assert.ok(bookingErrors.attendeeName);
  assert.ok(bookingErrors.attendeeEmail);
  assert.ok(bookingErrors.attendeePhone);

  const validBooking = {
    categoryId: 'tier-general',
    quantity: 2,
    attendeeName: 'Zaid Mir',
    attendeeEmail: 'zaid@example.com',
    attendeePhone: '+91 98765 43210',
  };
  assert.deepEqual(validateTicketBooking(validBooking, categories), {});

  const summary = calculateTicketOrder(categories, validBooking.categoryId, validBooking.quantity);
  assert.ok(summary);

  const intent = buildProviderNeutralOrderIntent(SAMPLE_TICKETED_EVENT.id, validBooking, summary);
  assert.equal(intent.amountSubunitsPaise, 799 * 2 * 100);
  assert.equal(intent.currency, 'INR');
  assert.equal(intent.provider, null);

  const defaultStatus = getActivePaymentGatewayStatus({ provider: '', checkoutEnabled: false });
  assert.equal(defaultStatus.configured, false);
  assert.equal(defaultStatus.checkoutEnabled, false);
  assert.equal(defaultStatus.provider, null);
  assert.equal(defaultStatus.mode, 'approval-pending');
});

test('SEO metadata covers all 11 required CHENAB Media routes', () => {
  const requiredRoutes = [
    '/',
    '/music',
    '/artists',
    '/about',
    '/events',
    '/submit-demo',
    '/contact',
    '/privacy',
    '/terms',
    '/refund-policy',
    '/ticket',
  ];

  for (const route of requiredRoutes) {
    assert.ok(ROUTE_METADATA[route], `Missing metadata for ${route}`);
    const meta = getRouteMeta(route);
    assert.equal(meta.path, route);
    assert.ok(meta.title.includes('CHENAB Media'));
    assert.ok(meta.description.length >= 60);
  }

  assert.equal(normalizePathname('/music/'), '/music');
  assert.equal(normalizePathname('/ticket?ref=home'), '/ticket');
});
