export const SITE_CONFIG = {
  brandName: 'CHENAB Media',
  wordmark: 'CHENAB',
  domain: 'chenabmedia.in',
  repositoryName: 'final-chenab',
  location: 'Chenab Valley, Jammu & Kashmir, India',
  tagline: 'Independent music company and record label in Jammu & Kashmir.',
  contactEmail: 'support@chenabmedia',
  contactPurposes: [
    {
      label: 'General enquiries',
      email: 'support@chenabmedia',
      subject: 'General Enquiry — CHENAB Media',
      note: 'Questions about CHENAB Media, releases, catalogue information, or general feedback.',
    },
    {
      label: 'Concerts and live shows',
      email: 'support@chenabmedia',
      subject: 'Concerts & Live Shows — CHENAB Media',
      note: 'Showcase schedules, venue access information, lineups, and live event questions.',
    },
    {
      label: 'Ticket bookings and payment issues',
      email: 'support@chenabmedia',
      subject: 'Ticket Booking & Payment Issue',
      note: 'Order confirmations, failed or duplicate debits, and ticket delivery assistance.',
    },
    {
      label: 'Refund and cancellation requests',
      email: 'support@chenabmedia',
      subject: 'Refund & Cancellation Request',
      note: 'Refund requests for cancelled or rescheduled events. Include your booking reference ID.',
    },
    {
      label: 'Artist and music distribution enquiries',
      email: 'support@chenabmedia',
      subject: 'Artist & Music Distribution Enquiry',
      note: 'Roster, licensing, and music distribution questions. For demo links, use the demo submission page.',
    },
    {
      label: 'Business and partnership enquiries',
      email: 'support@chenabmedia',
      subject: 'Business & Partnership Enquiry',
      note: 'Brand collaborations, media features, venue partnerships, and commercial inquiries.',
    },
  ],
  socials: [
    {
      name: 'Instagram',
      href: 'https://instagram.com',
      handle: '@chenabmedia',
    },
    {
      name: 'YouTube',
      href: 'https://youtube.com',
      handle: 'CHENAB Media',
    },
    {
      name: 'Spotify',
      href: 'https://open.spotify.com',
      handle: 'CHENAB Media',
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
