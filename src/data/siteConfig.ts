export const SITE_CONFIG = {
  brandName: 'CHENAB Media',
  wordmark: 'CHENAB',
  domain: 'chenabmedia.in',
  repositoryName: 'final-chenab',
  location: 'Chenab Valley, Jammu & Kashmir, India',
  tagline: 'Independent music with a global underground identity.',
  contactEmail: 'contact@chenabmedia.in',
  departments: [
    {
      label: 'General Inquiries',
      email: 'contact@chenabmedia.in',
      note: 'Placeholder address for general label correspondence.',
    },
    {
      label: 'Demos & A&R',
      email: 'demos@chenabmedia.in',
      note: 'Use the online submission form for unreleased music links.',
    },
    {
      label: 'Live Events & Booking',
      email: 'events@chenabmedia.in',
      note: 'Placeholder address for shows, venues, and live curation.',
    },
    {
      label: 'Press & Legal',
      email: 'press@chenabmedia.in',
      note: 'Placeholder address for media requests, licensing, and legal notices.',
    },
  ],
  socials: [
    {
      name: 'Instagram',
      href: 'https://instagram.com',
      handle: '@chenabmedia (placeholder)',
    },
    {
      name: 'YouTube',
      href: 'https://youtube.com',
      handle: 'CHENAB Media (placeholder)',
    },
    {
      name: 'Spotify',
      href: 'https://open.spotify.com',
      handle: 'CHENAB Media (placeholder)',
    },
  ],
  navigation: [
    { label: 'MUSIC', href: '/music' },
    { label: 'ARTISTS', href: '/artists' },
    { label: 'ABOUT', href: '/about' },
    { label: 'EVENTS', href: '/events' },
    { label: 'SUBMIT DEMO', href: '/submit-demo' },
  ],
  legalLinks: [
    { label: 'Privacy Policy', href: '/privacy' },
    { label: 'Terms & Conditions', href: '/terms' },
    { label: 'Refund Policy', href: '/refund-policy' },
  ],
} as const;
