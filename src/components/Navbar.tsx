import { useEffect, useState } from 'react';
import { Mail, Menu, X } from 'lucide-react';
import { SITE_CONFIG } from '../data/siteConfig';
import { Link, useRouter } from '../lib/router';

export function Navbar() {
  const { pathname } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  return (
    <header className="sticky top-0 z-50 border-b border-[#222222] bg-[#0A0A0A]">
      <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between gap-6 px-6 lg:px-10">
        {/* Zone 1: Wordmark */}
        <Link
          href="/"
          className="font-display text-base font-semibold tracking-[0.26em] text-[#F5F5F5] whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-80"
        >
          {SITE_CONFIG.wordmark}
        </Link>

        {/* Zone 2: Primary Navigation */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 lg:gap-9"
        >
          {SITE_CONFIG.navigation.map((item) => {
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-1 text-[11px] font-medium tracking-[0.18em] whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  isActive
                    ? 'text-[#F5F5F5]'
                    : 'text-[#999999] hover:text-[#F5F5F5]'
                }`}
              >
                {item.label}
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[21px] h-px bg-[#F5F5F5]"
                  />
                ) : null}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Contact Action + Mobile Toggle */}
        <div className="flex items-center gap-4 shrink-0">
          <Link
            href="/contact"
            aria-label="Contact CHENAB Media"
            aria-current={pathname === '/contact' ? 'page' : undefined}
            className={`hidden md:inline-flex items-center gap-2 border px-3.5 py-2 text-[11px] font-medium tracking-[0.16em] whitespace-nowrap shrink-0 transition-colors duration-150 rounded-[12px] ${
              pathname === '/contact'
                ? 'border-[#F5F5F5] bg-[#F5F5F5] text-[#0A0A0A]'
                : 'border-[#2E2E2E] text-[#F5F5F5] hover:border-[#F5F5F5]'
            }`}
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            <span>CONTACT</span>
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation-drawer"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex md:hidden h-11 w-11 items-center justify-center border border-[#262626] text-[#F5F5F5] transition-colors duration-150 hover:border-[#F5F5F5] rounded-[12px]"
          >
            {mobileOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <nav
          id="mobile-navigation-drawer"
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[#222222] bg-[#0A0A0A] px-6 py-6 rounded-b-[20px]"
        >
          <ul className="flex flex-col divide-y divide-[#1A1A1A]">
            {SITE_CONFIG.navigation.map((item) => {
              const isActive = pathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex min-h-[48px] items-center justify-between text-xs font-medium tracking-[0.18em] transition-colors ${
                      isActive ? 'text-[#F5F5F5]' : 'text-[#999999] hover:text-[#F5F5F5]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {isActive ? (
                      <span className="font-mono text-[10px] text-[#999999]">ACTIVE</span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
            <li>
              <Link
                href="/ticket"
                aria-current={pathname === '/ticket' ? 'page' : undefined}
                className={`flex min-h-[48px] items-center justify-between text-xs font-medium tracking-[0.18em] transition-colors ${
                  pathname === '/ticket' ? 'text-[#F5F5F5]' : 'text-[#999999] hover:text-[#F5F5F5]'
                }`}
              >
                <span>TICKETS</span>
              </Link>
            </li>
            <li>
              <Link
                href="/contact"
                aria-current={pathname === '/contact' ? 'page' : undefined}
                className={`flex min-h-[48px] items-center justify-between text-xs font-medium tracking-[0.18em] transition-colors ${
                  pathname === '/contact' ? 'text-[#F5F5F5]' : 'text-[#999999] hover:text-[#F5F5F5]'
                }`}
              >
                <span>CONTACT</span>
                <Mail className="h-3.5 w-3.5 text-[#999999]" aria-hidden="true" />
              </Link>
            </li>
          </ul>
        </nav>
      ) : null}
    </header>
  );
}
