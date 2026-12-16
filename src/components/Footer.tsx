import { ArrowUpRight } from 'lucide-react';
import { SITE_CONFIG } from '../data/siteConfig';
import { useCms } from '../lib/cmsContext';
import { Link } from '../lib/router';

export function Footer() {
  const year = new Date().getFullYear();
  const { cms } = useCms();
  const ss = cms.siteSettings;
  const brandName = ss?.brandName?.trim() || SITE_CONFIG.brandName;
  const tagline =
    ss?.tagline?.trim() ||
    'Independent music company and record label based in the Chenab Valley, Jammu & Kashmir, India.';
  const contactEmail = ss?.contactEmail?.trim() || SITE_CONFIG.contactEmail;
  const locationLabel = ss?.location?.trim() || 'Chenab Valley, J&K';

  const socialUrls: Record<string, string | undefined> = {
    Instagram: ss?.instagramUrl?.trim() || undefined,
    YouTube: ss?.youtubeUrl?.trim() || undefined,
    Spotify: ss?.spotifyUrl?.trim() || undefined,
  };

  return (
    <footer className="border-t border-[#222222] bg-[#0A0A0A]">
      <div className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10 lg:py-16">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
          {/* Brand Column */}
          <div className="md:col-span-5">
            <Link
              href="/"
              className="font-display text-base font-semibold tracking-[0.26em] text-[#F5F5F5]"
            >
              {brandName}
            </Link>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-[#999999]">{tagline}</p>
            <p className="mt-6 font-mono text-xs text-[#999999]">
              <a
                href={`mailto:${contactEmail}`}
                className="text-[#F5F5F5] underline decoration-[#3A3A3A] underline-offset-4 transition-colors hover:decoration-[#F5F5F5]"
              >
                {contactEmail}
              </a>
            </p>
          </div>

          {/* Directory Column */}
          <div className="md:col-span-3">
            <h2 className="font-mono text-[11px] font-medium tracking-[0.18em] text-[#999999] uppercase">
              Directory
            </h2>
            <ul className="mt-5 space-y-3 text-sm">
              {SITE_CONFIG.navigation.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="text-[#CCCCCC] transition-colors hover:text-[#F5F5F5]"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/ticket" className="text-[#CCCCCC] transition-colors hover:text-[#F5F5F5]">
                  TICKETS
                </Link>
              </li>
              <li>
                <Link href="/contact" className="text-[#CCCCCC] transition-colors hover:text-[#F5F5F5]">
                  CONTACT
                </Link>
              </li>
            </ul>
          </div>

          {/* Channels Column */}
          <div className="md:col-span-2">
            <h2 className="font-mono text-[11px] font-medium tracking-[0.18em] text-[#999999] uppercase">
              Channels
            </h2>
            <ul className="mt-5 space-y-3 text-sm">
              {SITE_CONFIG.socials.map((channel) => (
                <li key={channel.name}>
                  <a
                    href={socialUrls[channel.name] || channel.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#CCCCCC] transition-colors hover:text-[#F5F5F5]"
                  >
                    <span>{channel.name}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-[#777777]" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Legal Column */}
          <div className="md:col-span-2">
            <h2 className="font-mono text-[11px] font-medium tracking-[0.18em] text-[#999999] uppercase">
              Legal
            </h2>
            <ul className="mt-5 space-y-3 text-sm">
              {SITE_CONFIG.legalLinks.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="text-[#CCCCCC] transition-colors hover:text-[#F5F5F5]"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Bottom Copyright Strip */}
        <div className="mt-16 flex flex-col gap-4 border-t border-[#1D1D1D] pt-8 text-xs text-[#888888] sm:flex-row sm:items-center sm:justify-between">
          <p>© {year} {brandName}. All rights reserved.</p>
          <div className="flex items-center gap-5 font-mono text-[11px] text-[#777777]">
            <span>
              {SITE_CONFIG.domain} · {locationLabel}
            </span>
            <Link href="/admin" className="text-[#888888] transition-colors hover:text-[#F5F5F5]">
              Admin
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
