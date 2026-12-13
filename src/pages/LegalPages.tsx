import React from 'react';
import { PageHeader } from '../components/PageHeader';
import { SITE_CONFIG } from '../data/siteConfig';
import { Link } from '../lib/router';

interface LegalSection {
  heading: string;
  paragraphs: string[];
}

function LegalDocumentLayout({
  kicker,
  title,
  description,
  effectiveDate,
  sections,
}: {
  kicker: string;
  title: string;
  description: string;
  effectiveDate: string;
  sections: LegalSection[];
}) {
  return (
    <>
      <PageHeader
        kicker={kicker}
        title={title}
        description={description}
        meta={`Effective: ${effectiveDate} · Applies to ${SITE_CONFIG.domain}`}
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <div className="max-w-3xl space-y-12">
              {sections.map((section) => (
                <article key={section.heading} className="border-t border-[#222222] pt-8 first:border-t-0 first:pt-0">
                  <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                    {section.heading}
                  </h2>
                  <div className="mt-4 space-y-4 text-sm leading-relaxed text-[#AAAAAA]">
                    {section.paragraphs.map((paragraph, idx) => (
                      <p key={idx}>{paragraph}</p>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>

          <aside className="lg:col-span-4">
            <div className="border border-[#222222] bg-[#0D0D0D] p-6">
              <p className="font-mono text-[11px] tracking-[0.16em] text-[#999999] uppercase">
                Legal Documents
              </p>
              <ul className="mt-4 space-y-3 text-sm">
                {SITE_CONFIG.legalLinks.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="text-[#CCCCCC] underline decoration-[#333333] underline-offset-4 transition-colors hover:text-[#F5F5F5] hover:decoration-[#F5F5F5]"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="mt-6 border-t border-[#222222] pt-5 text-xs leading-relaxed text-[#888888]">
                Questions regarding these policies may be directed to{' '}
                <a
                  href={`mailto:${SITE_CONFIG.contactEmail}`}
                  className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4"
                >
                  {SITE_CONFIG.contactEmail}
                </a>
                .
              </p>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}

export function PrivacyPage() {
  return (
    <LegalDocumentLayout
      kicker="Legal"
      title="Privacy Policy"
      description="How CHENAB Media handles information shared through chenabmedia.in, demo submissions, inquiries, and future event ticketing."
      effectiveDate="December 2026"
      sections={[
        {
          heading: '1. Overview',
          paragraphs: [
            'CHENAB Media ("CHENAB", "we", "us") respects the privacy of artists, listeners, event attendees, and visitors accessing chenabmedia.in. This Privacy Policy describes what information may be collected and how it is used.',
          ],
        },
        {
          heading: '2. Information You Voluntarily Provide',
          paragraphs: [
            'When you submit a demo, send a contact inquiry, or register interest for an event, you may provide your name, artist or project name, email address, phone number, location, and external links to music streams.',
            'We use this information solely to review music submissions, respond to inquiries, or issue event attendance details.',
          ],
        },
        {
          heading: '3. Event Ticketing & Payment Processing',
          paragraphs: [
            'CHENAB Media does not collect, process, or store credit card, debit card, net-banking, or UPI credentials on its website servers.',
            'When online event ticketing is activated, transactions will be processed through authorized third-party payment gateways such as Razorpay in accordance with applicable Indian payment security standards.',
          ],
        },
        {
          heading: '4. Data Retention & Third-Party Links',
          paragraphs: [
            'Our website includes links to external platforms such as Spotify, YouTube, and Instagram. Those services operate under their own privacy policies.',
            'You may request access to, correction of, or deletion of personal contact details you have sent us by emailing contact@chenabmedia.in.',
          ],
        },
      ]}
    />
  );
}

export function TermsPage() {
  return (
    <LegalDocumentLayout
      kicker="Legal"
      title="Terms & Conditions"
      description="Terms governing access to chenabmedia.in, intellectual property, demo submissions, and CHENAB Media live events."
      effectiveDate="December 2026"
      sections={[
        {
          heading: '1. Acceptance of Terms',
          paragraphs: [
            'By accessing or using chenabmedia.in, you agree to comply with these Terms & Conditions and all applicable laws in India. If you do not agree with these terms, please discontinue use of the website.',
          ],
        },
        {
          heading: '2. Intellectual Property',
          paragraphs: [
            'All CHENAB Media wordmarks, editorial copy, design layouts, visual direction, and official audio-visual releases published on this website are the intellectual property of CHENAB Media or its respective licensed artists and rights holders.',
            'Unauthorized reproduction, commercial redistribution, or misrepresentation of CHENAB Media materials is prohibited.',
          ],
        },
        {
          heading: '3. Unsolicited Demo Submissions',
          paragraphs: [
            'Submitting a demo link through /submit-demo does not create a recording contract, publishing agreement, fiduciary duty, or obligation on CHENAB Media to respond or release your work.',
            'By submitting a link, you warrant that you own or control the necessary rights to share the recording for listening and A&R evaluation.',
          ],
        },
        {
          heading: '4. Live Events & Admission',
          paragraphs: [
            'Entry to CHENAB Media live showcases is subject to venue capacity, age restrictions, valid government-issued photo identification, and venue safety rules. Ticket purchases are additionally governed by our Refund & Cancellation Policy.',
          ],
        },
        {
          heading: '5. Governing Law',
          paragraphs: [
            'These Terms & Conditions are governed by the laws of India, with jurisdiction subject to the competent courts in Jammu & Kashmir, India.',
          ],
        },
      ]}
    />
  );
}

export function RefundPolicyPage() {
  return (
    <LegalDocumentLayout
      kicker="Legal"
      title="Refund & Cancellation Policy"
      description="Policy governing ticket cancellations, event postponements, and refunds for live shows organised by CHENAB Media."
      effectiveDate="December 2026"
      sections={[
        {
          heading: '1. General Event Ticket Policy',
          paragraphs: [
            'All official tickets for CHENAB Media live events and showcases are confirmed once payment is successfully completed through our authorized payment partner (Razorpay, once active).',
            'Because venue allocations for independent showcases are strictly limited, confirmed tickets are generally non-refundable and non-transferable unless the event is cancelled or materially rescheduled as described below.',
          ],
        },
        {
          heading: '2. Event Cancellation by CHENAB Media',
          paragraphs: [
            'If a ticketed CHENAB Media event is cancelled outright by the organisers, 100% of the face value of the ticket paid will be refunded automatically to the original payment method.',
          ],
        },
        {
          heading: '3. Event Postponement or Rescheduling',
          paragraphs: [
            'If an event is postponed to a new date, existing tickets remain valid for the rescheduled date. Ticket holders who cannot attend the revised date may request a full refund within 7 calendar days of the rescheduling announcement by contacting our support address with their order reference.',
          ],
        },
        {
          heading: '4. Duplicate or Failed Transactions',
          paragraphs: [
            'If an amount is debited from your account due to a payment gateway error without ticket issuance, or in the event of a verified duplicate charge, the debited amount will be reconciled and refunded after gateway verification.',
          ],
        },
        {
          heading: '5. Refund Processing Timeline',
          paragraphs: [
            'Approved refunds are initiated within 3 business days and typically reflect in the original payment source (UPI, card, or bank account) within 5 to 7 business days depending on your issuing bank or payment provider.',
            'For refund assistance, email contact@chenabmedia.in with your booking reference ID and registered email address.',
          ],
        },
      ]}
    />
  );
}
