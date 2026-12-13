import type { ArtistProfile, EventItem, ReleaseItem, TicketedEvent } from '../types/domain';

/**
 * SAMPLE PLACEHOLDER CATALOGUE DATA
 * Clearly separated from UI components so official CHENAB Media releases,
 * artists, and events can be swapped in directly when ready for publication.
 */

export const MEDIA_ASSETS = {
  heroEditorial: '/src/assets/images/hero_chenab_valley_1797160325702.jpg',
  releaseCoverOne: '/src/assets/images/release_cover_one_1797160325371.jpg',
  releaseCoverTwo: '/src/assets/images/release_cover_two_1797160325429.jpg',
  releaseCoverThree: '/src/assets/images/release_cover_three_1797160326491.jpg',
  artistPortraitOne: '/src/assets/images/artist_portrait_one_1797160327685.jpg',
  eventPosterSession: '/src/assets/images/event_poster_session_1797160327337.jpg',
} as const;

export const SAMPLE_RELEASES: ReleaseItem[] = [
  {
    id: 'sample-release-01',
    catalogNumber: 'CHN-001',
    title: 'Sample Release 01 — Concrete Study',
    artistName: 'Placeholder Artist 01',
    artistSlug: 'placeholder-artist-01',
    releaseType: 'EP',
    releaseDate: '2026-08-14',
    streamingUrl: 'https://open.spotify.com',
    streamingLabel: 'Streaming Link Placeholder',
    coverImage: MEDIA_ASSETS.releaseCoverOne,
    notes:
      'Sample catalogue entry demonstrating the EP presentation structure, release metadata, and streaming destination layout.',
    tracks: [
      { number: '01', title: 'Track Placeholder I', duration: '03:18' },
      { number: '02', title: 'Track Placeholder II', duration: '02:54' },
      { number: '03', title: 'Track Placeholder III', duration: '04:06' },
      { number: '04', title: 'Track Placeholder IV', duration: '03:41' },
    ],
    isSamplePlaceholder: true,
  },
  {
    id: 'sample-release-02',
    catalogNumber: 'CHN-002',
    title: 'Sample Release 02 — Night Current',
    artistName: 'Placeholder Artist 02',
    artistSlug: 'placeholder-artist-02',
    releaseType: 'Single',
    releaseDate: '2026-09-22',
    streamingUrl: 'https://open.spotify.com',
    streamingLabel: 'Streaming Link Placeholder',
    coverImage: MEDIA_ASSETS.releaseCoverTwo,
    notes:
      'Sample single release layout prepared for digital streaming platforms and editorial press distribution.',
    tracks: [
      { number: '01', title: 'Night Current (Sample Single)', duration: '03:27' },
    ],
    isSamplePlaceholder: true,
  },
  {
    id: 'sample-release-03',
    catalogNumber: 'CHN-003',
    title: 'Sample Release 03 — Studio Tape',
    artistName: 'Placeholder Artist 03',
    artistSlug: 'placeholder-artist-03',
    releaseType: 'Album',
    releaseDate: '2026-11-06',
    streamingUrl: 'https://open.spotify.com',
    streamingLabel: 'Streaming Link Placeholder',
    coverImage: MEDIA_ASSETS.releaseCoverThree,
    notes:
      'Sample full-length project record prepared for upcoming CHENAB Media catalogue announcements.',
    tracks: [
      { number: '01', title: 'Opening Sequence (Sample)', duration: '02:12' },
      { number: '02', title: 'Second Movement (Sample)', duration: '03:49' },
      { number: '03', title: 'Interlude — Valley Floor (Sample)', duration: '01:55' },
      { number: '04', title: 'Closing Transmission (Sample)', duration: '04:22' },
    ],
    isSamplePlaceholder: true,
  },
  {
    id: 'sample-release-04',
    catalogNumber: 'CHN-004',
    title: 'Sample Release 04 — Archival Single',
    artistName: 'Placeholder Artist 01',
    artistSlug: 'placeholder-artist-01',
    releaseType: 'Single',
    releaseDate: '2026-12-01',
    streamingUrl: 'https://open.spotify.com',
    streamingLabel: 'Streaming Link Placeholder',
    artworkPlate: 'plate-04',
    notes:
      'Sample catalogue slot illustrating how archival sleeves display cleanly before final cover photography is assigned.',
    tracks: [
      { number: '01', title: 'Archival Cut (Sample)', duration: '03:05' },
    ],
    isSamplePlaceholder: true,
  },
];

export const SAMPLE_ARTISTS: ArtistProfile[] = [
  {
    id: 'sample-artist-01',
    slug: 'placeholder-artist-01',
    name: 'Placeholder Artist 01',
    discipline: 'Hip-Hop / Vocalist',
    origin: 'Chenab Valley, J&K',
    portraitImage: MEDIA_ASSETS.artistPortraitOne,
    bio: 'Structured placeholder profile for an independent CHENAB Media artist. Replace this biography, portrait, and linked releases when official roster announcements are published.',
    socialLinks: {
      instagram: 'https://instagram.com',
      spotify: 'https://open.spotify.com',
      youtube: 'https://youtube.com',
    },
    isSamplePlaceholder: true,
  },
  {
    id: 'sample-artist-02',
    slug: 'placeholder-artist-02',
    name: 'Placeholder Artist 02',
    discipline: 'Producer / Composer',
    origin: 'Jammu & Kashmir, IN',
    portraitPlate: 'studio-02',
    bio: 'Structured placeholder profile prepared for an upcoming producer or instrumentalist joining the CHENAB Media roster.',
    socialLinks: {
      instagram: 'https://instagram.com',
      spotify: 'https://open.spotify.com',
    },
    isSamplePlaceholder: true,
  },
  {
    id: 'sample-artist-03',
    slug: 'placeholder-artist-03',
    name: 'Placeholder Artist 03',
    discipline: 'Alternative / Rap',
    origin: 'Independent Roster',
    portraitPlate: 'studio-03',
    bio: 'Structured placeholder profile reserved for future artist signings, visual direction credits, and discography links.',
    socialLinks: {
      instagram: 'https://instagram.com',
      youtube: 'https://youtube.com',
    },
    isSamplePlaceholder: true,
  },
];

export const SAMPLE_EVENTS: EventItem[] = [
  {
    id: 'sample-event-01',
    slug: 'chenab-session-01',
    title: 'CHENAB Session 01 — Underground Showcase (Sample)',
    date: 'TBD · Spring 2027',
    time: '19:00 IST onwards',
    venue: 'Venue To Be Announced',
    city: 'Jammu / Chenab Valley',
    status: 'Tickets Pending',
    posterImage: MEDIA_ASSETS.eventPosterSession,
    description:
      'Sample live showcase listing prepared for CHENAB Media independent hip-hop nights, live cyphers, and artist performances.',
    ticketPath: '/ticket',
    lineupNote: 'Official lineup to be announced prior to ticket release.',
    isSamplePlaceholder: true,
  },
  {
    id: 'sample-event-02',
    slug: 'chenab-listening-room',
    title: 'Listening Room & Release Preview (Sample)',
    date: 'TBD · 2027',
    time: '20:00 IST',
    venue: 'Intimate Studio Space (TBD)',
    city: 'Location Announced on RSVP',
    status: 'Announced',
    description:
      'Sample entry for private album listening sessions, visual screenings, and independent community gatherings.',
    ticketPath: '/ticket',
    lineupNote: 'Curated listening format — capacity strictly limited.',
    isSamplePlaceholder: true,
  },
];

export const SAMPLE_TICKETED_EVENT: TicketedEvent = {
  id: 'chenab-live-sample-01',
  title: 'CHENAB Live — Session 01 (Sample Event)',
  subtitle: 'Independent Hip-Hop Showcase & Live Performance Night',
  date: 'Date To Be Announced (Sample Schedule)',
  doorsOpen: 'Doors 18:30 IST · Show 19:30 IST',
  venueName: 'Official Venue To Be Confirmed',
  venueAddress: 'Jammu & Kashmir, India (Exact venue shared upon booking confirmation)',
  ageRestriction: '18+ Entry · Valid Government Photo ID Required',
  posterImage: MEDIA_ASSETS.eventPosterSession,
  bookingNotes: [
    'This ticketing layout uses sample event details and pricing while official venue schedules and Razorpay merchant activation are completed.',
    'No payment is charged on this page and no card or UPI details are collected.',
    'Once Razorpay checkout is enabled, confirmed bookings will issue a unique digital QR pass via email.',
  ],
  categories: [
    {
      id: 'tier-early',
      name: 'Early Entry Pass',
      description: 'General standing floor access. Limited initial allocation.',
      priceInr: 499,
      availableQuantity: 40,
      maxPerOrder: 4,
    },
    {
      id: 'tier-general',
      name: 'General Admission',
      description: 'Standard standing entry for the full showcase programme.',
      priceInr: 799,
      availableQuantity: 120,
      maxPerOrder: 6,
    },
    {
      id: 'tier-front',
      name: 'Front Floor & Merch Bundle',
      description: 'Priority entry lane plus limited-edition CHENAB session print (sample tier).',
      priceInr: 1499,
      availableQuantity: 25,
      maxPerOrder: 2,
    },
  ],
  isSamplePlaceholder: true,
};
