import { useState } from 'react';
import { ArrowUpRight, Check, Copy, Mail } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { SITE_CONFIG } from '../data/siteConfig';
import { useCms } from '../lib/cmsContext';
import { Link } from '../lib/router';

export function ContactPage() {
  const { cms } = useCms();
  const [copied, setCopied] = useState(false);

  const ss = cms.siteSettings;
  const contactEmail = ss?.contactEmail?.trim() || SITE_CONFIG.contactEmail;
  const location = ss?.location?.trim() || SITE_CONFIG.location;
  const socialOverrides: Record<string, string | undefined> = {
    Instagram: ss?.instagramUrl?.trim() || undefined,
    YouTube: ss?.youtubeUrl?.trim() || undefined,
    Spotify: ss?.spotifyUrl?.trim() || undefined,
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(contactEmail);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <PageHeader
        kicker="Contact"
        title="Support & Enquiries"
        description="Reach CHENAB Media directly for customer support, live concerts, ticket bookings, refunds, artist distribution, and business partnerships."
        meta={`${location} · ${SITE_CONFIG.domain}`}
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        <div className="grid grid-cols-1 gap-14 lg:grid-cols-12">
          {/* Primary Support & Channels Column */}
          <div className="lg:col-span-5">
            <div className="border border-[#262626] bg-[#0D0D0D] p-7 sm:p-8">
              <p className="font-mono text-[11px] tracking-[0.18em] text-[#999999] uppercase">
                Official Customer Email
              </p>
              <p className="mt-4 font-display text-2xl font-medium tracking-[-0.01em] text-[#F5F5F5] break-all">
                <a
                  href={`mailto:${contactEmail}`}
                  className="underline decoration-[#3A3A3A] underline-offset-6 transition-colors hover:decoration-[#F5F5F5]"
                >
                  {contactEmail}
                </a>
              </p>
              <p className="mt-4 text-sm leading-relaxed text-[#AAAAAA]">
                Use this single official support address for every customer-related enquiry, concert
                question, ticket issue, refund request, or partnership message.
              </p>

              <div className="mt-7 flex flex-wrap gap-3">
                <a
                  href={`mailto:${contactEmail}`}
                  className="inline-flex min-h-[46px] items-center gap-2 bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase whitespace-nowrap transition-opacity hover:opacity-90"
                >
                  <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Email Support</span>
                </a>
                <button
                  type="button"
                  onClick={handleCopyEmail}
                  aria-live="polite"
                  className="inline-flex min-h-[46px] items-center gap-2 border border-[#2F2F2F] bg-[#0A0A0A] px-5 py-2.5 text-xs font-medium tracking-[0.14em] text-[#E5E5E5] uppercase whitespace-nowrap transition-colors hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Copy Email</span>
                    </>
                  )}
                </button>
              </div>

              <div className="mt-8 border-t border-[#222222] pt-6">
                <p className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                  For Ticket or Payment Support
                </p>
                <p className="mt-2 text-xs leading-relaxed text-[#999999]">
                  Include your full name, booking reference ID, transaction date, and registered
                  email address so our team can trace your booking without delay.
                </p>
              </div>
            </div>

            <div className="mt-10 border-t border-[#222222] pt-8">
              <h2 className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                Helpful Resources
              </h2>
              <ul className="mt-5 space-y-3 text-sm">
                <li>
                  <Link
                    href="/submit-demo"
                    className="text-[#CCCCCC] underline decoration-[#333333] underline-offset-4 transition-colors hover:text-[#F5F5F5] hover:decoration-[#F5F5F5]"
                  >
                    Submit Demo Links (A&amp;R Intake)
                  </Link>
                </li>
                <li>
                  <Link
                    href="/ticket"
                    className="text-[#CCCCCC] underline decoration-[#333333] underline-offset-4 transition-colors hover:text-[#F5F5F5] hover:decoration-[#F5F5F5]"
                  >
                    Event Tickets
                  </Link>
                </li>
                <li>
                  <Link
                    href="/refund-policy"
                    className="text-[#CCCCCC] underline decoration-[#333333] underline-offset-4 transition-colors hover:text-[#F5F5F5] hover:decoration-[#F5F5F5]"
                  >
                    Refund &amp; Cancellation Policy
                  </Link>
                </li>
                <li>
                  <Link
                    href="/terms"
                    className="text-[#CCCCCC] underline decoration-[#333333] underline-offset-4 transition-colors hover:text-[#F5F5F5] hover:decoration-[#F5F5F5]"
                  >
                    Terms &amp; Conditions
                  </Link>
                </li>
                <li>
                  <Link
                    href="/privacy"
                    className="text-[#CCCCCC] underline decoration-[#333333] underline-offset-4 transition-colors hover:text-[#F5F5F5] hover:decoration-[#F5F5F5]"
                  >
                    Privacy Policy
                  </Link>
                </li>
              </ul>
            </div>

            <div className="mt-10 border-t border-[#222222] pt-8">
              <h2 className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                Official Channels
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm">
                {SITE_CONFIG.socials.map((social) => (
                  <li key={social.name}>
                    <a
                      href={socialOverrides[social.name] || social.href}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 text-[#CCCCCC] transition-colors hover:text-[#F5F5F5]"
                    >
                      <span>{social.name}</span>
                      <span className="font-mono text-xs text-[#777777]">{social.handle}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-[#777777]" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* 6 Contact Purposes Directory Column */}
          <div className="lg:col-span-7">
            <div className="border-t border-[#222222] pt-2">
              <div className="flex flex-col gap-2 pb-6 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2 className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                    How We Can Help
                  </h2>
                  <p className="mt-2 font-display text-2xl font-medium tracking-[-0.02em] text-[#F5F5F5]">
                    Choose an Enquiry Topic
                  </p>
                </div>
                <p className="font-mono text-xs text-[#777777]">
                  Direct email · {contactEmail}
                </p>
              </div>

              <ol className="divide-y divide-[#222222] border-t border-b border-[#222222]">
                {SITE_CONFIG.contactPurposes.map((purpose, index) => (
                  <li key={purpose.label} className="py-6 sm:py-7">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="max-w-lg">
                        <div className="flex items-baseline gap-3">
                          <span className="font-mono text-xs text-[#777777]">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <h3 className="font-display text-lg font-medium text-[#F5F5F5]">
                            {purpose.label}
                          </h3>
                        </div>
                        <p className="mt-2 text-sm leading-relaxed text-[#999999]">
                          {purpose.note}
                        </p>
                        {purpose.label === 'Refund and cancellation requests' ? (
                          <p className="mt-2 text-xs text-[#888888]">
                            See eligibility rules in our{' '}
                            <Link
                              href="/refund-policy"
                              className="text-[#CCCCCC] underline decoration-[#444444] underline-offset-4 hover:text-[#F5F5F5]"
                            >
                              Refund &amp; Cancellation Policy
                            </Link>
                            .
                          </p>
                        ) : null}
                        {purpose.label === 'Artist and music distribution enquiries' ? (
                          <p className="mt-2 text-xs text-[#888888]">
                            Sending unreleased music links? Use our dedicated{' '}
                            <Link
                              href="/submit-demo"
                              className="text-[#CCCCCC] underline decoration-[#444444] underline-offset-4 hover:text-[#F5F5F5]"
                            >
                              Submit Demo
                            </Link>{' '}
                            page.
                          </p>
                        ) : null}
                      </div>

                      <div className="shrink-0">
                        <a
                          href={`mailto:${contactEmail}?subject=${encodeURIComponent(purpose.subject)}`}
                          className="inline-flex items-center gap-2 border border-[#2A2A2A] bg-[#0E0E0E] px-4 py-2.5 font-mono text-xs text-[#F5F5F5] transition-colors hover:border-[#F5F5F5]"
                        >
                          <span>{contactEmail}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-[#888888]" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
