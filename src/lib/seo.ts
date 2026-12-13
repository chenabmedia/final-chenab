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
      'Independent by nature. CHENAB Media is an independent music company and record label based in the Chenab Valley, Jammu & Kashmir, India.',
  },
  '/music': {
    path: '/music',
    title: 'Music Catalogue — CHENAB Media',
    description:
      'Explore the CHENAB Media catalogue of independent releases, singles, EPs, and full-length projects.',
  },
  '/artists': {
    path: '/artists',
    title: 'Artists — CHENAB Media',
    description:
      'Discover independent vocalists, producers, and visual collaborators connected with CHENAB Media.',
  },
  '/about': {
    path: '/about',
    title: 'About — CHENAB Media',
    description:
      'Built independently, distributed globally. Learn about CHENAB Media, an independent music company rooted in the Chenab Valley.',
  },
  '/events': {
    path: '/events',
    title: 'Events — CHENAB Media',
    description:
      'Upcoming independent hip-hop showcases, listening rooms, and live cultural events curated by CHENAB Media.',
  },
  '/submit-demo': {
    path: '/submit-demo',
    title: 'Submit Demo — CHENAB Media',
    description:
      'Have something worth hearing? Submit unreleased demos and independent music projects directly to CHENAB Media.',
  },
  '/contact': {
    path: '/contact',
    title: 'Contact — CHENAB Media',
    description:
      'Contact CHENAB Media for general inquiries, press, event bookings, A&R submissions, and licensing.',
  },
  '/privacy': {
    path: '/privacy',
    title: 'Privacy Policy — CHENAB Media',
    description:
      'Privacy Policy governing data handling, demo submissions, inquiries, and future event ticketing on chenabmedia.in.',
  },
  '/terms': {
    path: '/terms',
    title: 'Terms & Conditions — CHENAB Media',
    description:
      'Terms and Conditions governing website access, intellectual property, demo submissions, and live events for CHENAB Media.',
  },
  '/refund-policy': {
    path: '/refund-policy',
    title: 'Refund & Cancellation Policy — CHENAB Media',
    description:
      'Event ticket refund, cancellation, and postponement policy for CHENAB Media live showcases and events.',
  },
  '/ticket': {
    path: '/ticket',
    title: 'Event Tickets — CHENAB Media',
    description:
      'Official CHENAB Media event ticketing portal prepared for independent hip-hop showcases and live sessions.',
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
