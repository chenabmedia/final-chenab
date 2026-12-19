import { useEffect } from 'react';
import { SITE_CONFIG } from '../data/siteConfig';

export interface RouteSeoMeta {
  path: string;
  title: string;
  description: string;
}

export const ROUTE_METADATA: Record<string, RouteSeoMeta> = {
  '/': {
    path: '/',
    title: 'CHENAB Media — Independent Music Company & Record Label',
    description:
      'CHENAB Media is an independent music company and record label based in the Chenab Valley, Jammu & Kashmir, India.',
  },
  '/music': {
    path: '/music',
    title: 'Music — CHENAB Media',
    description: 'Explore singles, EPs, and full-length albums released by CHENAB Media across independent music genres.',
  },
  '/artists': {
    path: '/artists',
    title: 'Artists — CHENAB Media',
    description: 'Vocalists, producers, and collaborators releasing with CHENAB Media.',
  },
  '/about': {
    path: '/about',
    title: 'About — CHENAB Media',
    description:
      'Independent record label and music company based in the Chenab Valley, Jammu & Kashmir, India.',
  },
  '/events': {
    path: '/events',
    title: 'Events — CHENAB Media',
    description: 'Concerts, listening sessions, and live showcases presented by CHENAB Media.',
  },
  '/submit-demo': {
    path: '/submit-demo',
    title: 'Submit Demo — CHENAB Media',
    description:
      'Share private streaming links to unreleased music for A&R review at CHENAB Media.',
  },
  '/contact': {
    path: '/contact',
    title: 'Contact — CHENAB Media',
    description:
      'Contact CHENAB Media at support@chenabmedia for general enquiries, concerts, ticket bookings, refunds, artist distribution, and partnerships.',
  },
  '/privacy': {
    path: '/privacy',
    title: 'Privacy Policy — CHENAB Media',
    description:
      'Privacy Policy governing data handling, demo submissions, inquiries, and event ticketing on chenabmedia.in.',
  },
  '/terms': {
    path: '/terms',
    title: 'Terms & Conditions — CHENAB Media',
    description:
      'Terms & Conditions for CHENAB Media covering chenabmedia.in access, music services, live concerts, ticket bookings, payments, refunds, and Indian law.',
  },
  '/refund-policy': {
    path: '/refund-policy',
    title: 'Refund & Cancellation Policy — CHENAB Media',
    description:
      'Refund & Cancellation Policy for CHENAB Media covering music services, concerts, live shows, online ticket bookings, duplicate payments, and support@chenabmedia.',
  },
  '/ticket': {
    path: '/ticket',
    title: 'Event Tickets — CHENAB Media',
    description: 'Official ticket categories and venue details for CHENAB Media live events.',
  },
  '/ticket/status': {
    path: '/ticket/status',
    title: 'Booking Status — CHENAB Media',
    description: 'Server-verified ticket booking status and confirmation details for CHENAB Media events.',
  },
  '/gate': {
    path: '/gate',
    title: 'Gate Verification — CHENAB Media',
    description: 'Staff ticket QR scanning, booking lookup, and check-in portal for CHENAB Media live events.',
  },
  '/admin': {
    path: '/admin',
    title: 'Admin Portal — CHENAB Media',
    description: 'CHENAB Media internal administration portal.',
  },
};

export function normalizePathname(rawPath: string): string {
  const withoutHashOrQuery = rawPath.split('?')[0].split('#')[0];
  if (!withoutHashOrQuery || withoutHashOrQuery === '/') return '/';
  return withoutHashOrQuery.replace(/\/+$/, '') || '/';
}

export function getRouteMeta(pathname: string): RouteSeoMeta {
  const normalized = normalizePathname(pathname);
  return (
    ROUTE_METADATA[normalized] ?? {
      path: normalized,
      title: 'Page Not Found — CHENAB Media',
      description: `The requested page could not be found on ${SITE_CONFIG.domain}.`,
    }
  );
}

export function usePageMeta(pathname: string): void {
  useEffect(() => {
    const meta = getRouteMeta(pathname);
    document.title = meta.title;

    const updateMetaTag = (selector: string, content: string) => {
      const element = document.querySelector<HTMLMetaElement>(selector);
      if (element) {
        element.setAttribute('content', content);
      }
    };

    updateMetaTag('meta[name="description"]', meta.description);
    updateMetaTag('meta[property="og:title"]', meta.title);
    updateMetaTag('meta[property="og:description"]', meta.description);
    updateMetaTag('meta[name="twitter:title"]', meta.title);
    updateMetaTag('meta[name="twitter:description"]', meta.description);

    const canonicalUrl = `https://${SITE_CONFIG.domain}${meta.path === '/' ? '/' : meta.path}`;
    updateMetaTag('meta[property="og:url"]', canonicalUrl);
    const canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonicalEl) {
      canonicalEl.setAttribute('href', canonicalUrl);
    }
  }, [pathname]);
}
