import React from 'react';
import { PageHeader } from '../components/PageHeader';
import { SITE_CONFIG } from '../data/siteConfig';
import { Link } from '../lib/router';

interface LegalDefinition {
  term: string;
  definition: string;
}

interface LegalSection {
  id: string;
  heading: string;
  paragraphs: React.ReactNode[];
  definitions?: LegalDefinition[];
}

function SupportEmailLink() {
  return (
    <a
      href={`mailto:${SITE_CONFIG.contactEmail}`}
      className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 transition-colors hover:decoration-[#F5F5F5]"
    >
      {SITE_CONFIG.contactEmail}
    </a>
  );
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
        meta={`Effective: ${effectiveDate} · ${SITE_CONFIG.location} · ${SITE_CONFIG.domain}`}
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <div className="max-w-2xl space-y-12">
              {sections.map((section) => (
                <article
                  key={section.id}
                  id={section.id}
                  className="scroll-mt-24 border-t border-[#222222] pt-8 first:border-t-0 first:pt-0"
                >
                  <h2 className="font-display text-xl font-medium tracking-[-0.01em] text-[#F5F5F5]">
                    {section.heading}
                  </h2>
                  <div className="mt-4 space-y-4 text-sm leading-[1.8] text-[#B3B3B3]">
                    {section.paragraphs.map((paragraph, idx) => (
                      <p key={idx}>{paragraph}</p>
                    ))}
                  </div>
                  {section.definitions && section.definitions.length > 0 ? (
                    <dl className="mt-6 divide-y divide-[#1E1E1E] border-t border-b border-[#1E1E1E]">
                      {section.definitions.map((item) => (
                        <div key={item.term} className="py-4 sm:grid sm:grid-cols-12 sm:gap-6">
                          <dt className="font-mono text-xs tracking-[0.12em] text-[#F5F5F5] uppercase sm:col-span-4">
                            {item.term}
                          </dt>
                          <dd className="mt-1.5 text-sm leading-relaxed text-[#AAAAAA] sm:col-span-8 sm:mt-0">
                            {item.definition}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </article>
              ))}
            </div>
          </div>

          <aside className="lg:col-span-4">
            <div className="space-y-6 lg:sticky lg:top-24">
              {sections.length > 5 ? (
                <div className="border border-[#222222] bg-[#0D0D0D] p-6">
                  <p className="font-mono text-[11px] tracking-[0.16em] text-[#999999] uppercase">
                    On This Page
                  </p>
                  <ol className="mt-4 space-y-2.5 text-xs">
                    {sections.map((section) => (
                      <li key={section.id}>
                        <a
                          href={`#${section.id}`}
                          className="text-[#AAAAAA] transition-colors hover:text-[#F5F5F5]"
                        >
                          {section.heading}
                        </a>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}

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
                <div className="mt-6 border-t border-[#222222] pt-5 text-xs leading-relaxed text-[#888888]">
                  <p>
                    Questions, booking issues, or complaints may be directed to{' '}
                    <SupportEmailLink /> or via{' '}
                    <Link
                      href="/contact"
                      className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
                    >
                      Contact Support
                    </Link>
                    .
                  </p>
                </div>
              </div>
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
      description="How CHENAB Media handles information shared through chenabmedia.in, demo submissions, inquiries, and event ticketing."
      effectiveDate="December 2026"
      sections={[
        {
          id: 'overview',
          heading: '1. Overview',
          paragraphs: [
            'CHENAB Media ("CHENAB", "we", "us") respects the privacy of artists, listeners, event attendees, and visitors accessing chenabmedia.in. This Privacy Policy describes what information may be collected and how it is used.',
          ],
        },
        {
          id: 'information-provided',
          heading: '2. Information You Voluntarily Provide',
          paragraphs: [
            'When you submit a demo, send a support email, or book a ticket for an event, you may provide your name, artist or project name, email address, phone number, location, and external links to music streams.',
            'We use this information solely to review music submissions, respond to enquiries, or issue event attendance details.',
          ],
        },
        {
          id: 'ticketing-payments',
          heading: '3. Event Ticketing & Payment Processing',
          paragraphs: [
            'CHENAB Media does not collect, process, or store credit card, debit card, net-banking, or UPI credentials on its website servers.',
            'When online event ticketing is active, transactions are processed through authorized third-party payment partners in accordance with applicable Indian payment security standards.',
          ],
        },
        {
          id: 'retention-links',
          heading: '4. Data Retention & Third-Party Links',
          paragraphs: [
            'Our website includes links to external platforms such as Spotify, YouTube, and Instagram. Those services operate under their own privacy policies.',
            <>
              You may request access to, correction of, or deletion of personal contact details you
              have shared with us by emailing <SupportEmailLink />.
            </>,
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
      description="Clear terms governing use of chenabmedia.in, CHENAB Media music services, live concerts, online ticket bookings, payments, and customer support in India."
      effectiveDate="December 2026"
      sections={[
        {
          id: 'acceptance-eligibility',
          heading: '1. Acceptance of Terms & Eligibility',
          paragraphs: [
            <>
              By visiting or using <span className="text-[#EAEAEA]">chenabmedia.in</span>,
              submitting music material, or booking tickets for a CHENAB Media concert or live
              event, you agree to these Terms &amp; Conditions along with our{' '}
              <Link
                href="/privacy"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Privacy Policy
              </Link>{' '}
              and{' '}
              <Link
                href="/refund-policy"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Refund &amp; Cancellation Policy
              </Link>
              . If you do not agree with these terms, please do not use this website or complete a
              booking.
            </>,
            'To purchase tickets or enter into any transaction on this website, you must be at least 18 years old and legally competent to contract under Indian law, or have the consent and supervision of a parent or legal guardian. Certain live venues may also enforce minimum age restrictions, which will be stated on the relevant event listing.',
          ],
        },
        {
          id: 'definitions',
          heading: '2. Definitions',
          paragraphs: [
            'For clarity throughout these Terms & Conditions, the following terms have the meanings below:',
          ],
          definitions: [
            {
              term: 'Website',
              definition:
                'chenabmedia.in and all public pages, event listings, catalogues, and ticketing routes operated by CHENAB Media.',
            },
            {
              term: 'User / You',
              definition:
                'Any visitor, listener, artist, ticket buyer, or event attendee accessing the Website or using any CHENAB Media service.',
            },
            {
              term: 'Transaction',
              definition:
                'Any online ticket order, booking confirmation, or payment initiated or completed through the Website.',
            },
            {
              term: 'Payment Instrument',
              definition:
                'Any valid payment method supported by our authorized payment partner at checkout, such as UPI, debit card, credit card, net banking, or approved wallet.',
            },
            {
              term: 'Services',
              definition:
                'All CHENAB Media music catalogue pages, artist showcases, demo submission intake, concerts, live shows, online ticket bookings, and customer support.',
            },
          ],
        },
        {
          id: 'music-concerts-ticketing',
          heading: '3. Music Services, Concerts, Live Shows & Online Ticket Bookings',
          paragraphs: [
            'CHENAB Media operates an independent music label and cultural platform based in Jammu & Kashmir, India. All official catalogue information, editorial copy, wordmarks, audio-visual releases, and visual assets published on this Website belong to CHENAB Media or its respective artists and rights holders.',
            <>
              Artists sharing links through{' '}
              <Link
                href="/submit-demo"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Submit Demo
              </Link>{' '}
              confirm that they own or hold permission to share the music for A&amp;R review. A demo
              submission does not create a recording agreement, distribution commitment, or
              obligation on CHENAB Media to publish or respond.
            </>,
            'Online ticket bookings for concerts, listening rooms, and live shows are subject to ticket category availability, venue capacity, and venue entry rules. Guests may be asked to present valid government-issued photo identification and comply with standard venue security screening.',
          ],
        },
        {
          id: 'payment-ticket-validity',
          heading: '4. Payment Confirmation & Ticket Validity',
          paragraphs: [
            'A ticket booking is treated as confirmed only after full payment is authorized and confirmed by our payment partner and a booking confirmation with a valid reference ID is generated.',
            'Transactions that fail, time out, remain pending, or are reversed by a bank or payment app do not generate a valid ticket. If an amount is debited without confirmation, please contact our support team with your transaction details so it can be verified and reconciled.',
            'Each confirmed ticket is valid only for the specific concert, live show, seat or entry tier, and event date stated at checkout (unless officially rescheduled by CHENAB Media). Unauthorized commercial resale, duplication, alteration, or scalping of tickets is prohibited and may result in cancellation without refund and refusal of entry.',
          ],
        },
        {
          id: 'customer-responsibilities',
          heading: '5. Customer Responsibilities & Accurate Information',
          paragraphs: [
            'When purchasing tickets, submitting demos, or contacting support, you are responsible for providing accurate, complete, and current details, including your full name, email address, and mobile number where requested.',
            'Please verify event dates, venue details, ticket tier, quantity, and total amount before confirming payment. CHENAB Media is not responsible for missed confirmations, SMS/email delivery failures, or admission delays resulting from incorrect contact information entered by you.',
          ],
        },
        {
          id: 'prohibited-activities',
          heading: '6. Prohibited Website Activities & Misuse',
          paragraphs: [
            'You agree to use chenabmedia.in responsibly and strictly for lawful personal or informational purposes. You must not attempt to disrupt website operations, probe or bypass security or payment controls, deploy bots or automated scripts to reserve or hoard tickets, scrape content without permission, upload malicious links or code, or impersonate CHENAB Media or any artist.',
            'You must not submit fraudulent, stolen, or unauthorized Payment Instruments or initiate false chargebacks. CHENAB Media reserves the right to restrict access or cancel bookings linked to suspected fraud, abuse, or violation of these terms.',
          ],
        },
        {
          id: 'postponement-cancellation',
          heading: '7. Event Postponement, Cancellation & Changes',
          paragraphs: [
            'Live concerts and independent shows depend on artists, venue readiness, weather, public safety advisories, and local conditions. CHENAB Media reserves the right to make reasonable adjustments to stage timings, supporting acts, production layout, or venue details where required.',
            'If an event must be postponed or cancelled outright due to unforeseen operational circumstances, safety requirements, or events beyond reasonable control, we will publish official updates on chenabmedia.in and notify affected ticket buyers using their registered contact details.',
          ],
        },
        {
          id: 'refunds-cancellations',
          heading: '8. Refunds & Cancellation Requests',
          paragraphs: [
            <>
              Because independent concert and showcase capacities are limited, confirmed tickets are
              generally non-refundable and non-transferable except in cases of outright event
              cancellation, qualifying postponement, or verified duplicate or failed payment debits
              as set out in our{' '}
              <Link
                href="/refund-policy"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Refund &amp; Cancellation Policy
              </Link>
              .
            </>,
            <>
              Please review the{' '}
              <Link
                href="/refund-policy"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Refund &amp; Cancellation Policy
              </Link>{' '}
              carefully before booking. All eligible refund requests must be submitted with your
              booking reference ID and registered email address.
            </>,
          ],
        },
        {
          id: 'limitation-of-liability',
          heading: '9. Limitation of Liability',
          paragraphs: [
            'To the extent permitted by applicable Indian law, CHENAB Media is not liable for any indirect, incidental, or consequential losses—such as personal travel, accommodation, or third-party booking costs—arising from schedule changes, postponement, cancellation, or temporary unavailability of the website.',
            'Where liability cannot be excluded under law, CHENAB Media’s maximum aggregate liability arising out of or relating to any ticket Transaction will not exceed the face value of the ticket amount actually paid by you for that Transaction. Nothing in these Terms & Conditions excludes or limits any non-waivable statutory rights available to consumers under applicable Indian law.',
          ],
        },
        {
          id: 'governing-law-disputes',
          heading: '10. Governing Law & Dispute Resolution',
          paragraphs: [
            'These Terms & Conditions, your use of chenabmedia.in, and any Transactions completed through it are governed by the laws of India.',
            'If you have a concern or dispute regarding a booking, payment, refund, or event experience, please reach out to our support team first so we can review the facts and work toward a fair resolution. Subject to applicable Indian consumer protection laws, competent courts in Jammu & Kashmir, India shall have jurisdiction over disputes arising under these Terms & Conditions.',
          ],
        },
        {
          id: 'complaints-grievance-support',
          heading: '11. Customer Complaints & Grievance Support',
          paragraphs: [
            <>
              For all customer queries, ticket booking problems, payment concerns, refund requests,
              or formal complaints, email <SupportEmailLink /> or visit our{' '}
              <Link
                href="/contact"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Contact page
              </Link>
              .
            </>,
            'To help us resolve your request quickly, please include your full name, booking reference ID (if applicable), date of transaction, and a clear summary of the issue. CHENAB Media reviews customer and grievance enquiries in good faith and responds via support@chenabmedia.',
          ],
        },
        {
          id: 'website-payment-disclaimers',
          heading: '12. General Website & Third-Party Payment Disclaimers',
          paragraphs: [
            'Information on chenabmedia.in, including release announcements, event schedules, and ticket availability, is provided on an "as available" basis and may be updated or paused for maintenance without prior notice.',
            'Online payments are processed through independent third-party payment gateways, banks, UPI networks, and card issuers. CHENAB Media does not store your card details, bank login credentials, or UPI PIN, and cannot guarantee uninterrupted uptime or processing speed of external banks, payment apps, or third-party streaming and social websites linked from our pages.',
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
      description="Clear rules covering ticket cancellations, concert and live show changes, duplicate or failed payments, and how to request a refund from CHENAB Media."
      effectiveDate="December 2026"
      sections={[
        {
          id: 'scope-music-events',
          heading: '1. Scope — Music Services, Concerts & Online Ticket Bookings',
          paragraphs: [
            <>
              This Refund &amp; Cancellation Policy applies to transactions made through{' '}
              <span className="text-[#EAEAEA]">chenabmedia.in</span> for CHENAB Media concerts,
              live shows, listening sessions, and official online ticket bookings, alongside our{' '}
              <Link
                href="/terms"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Terms &amp; Conditions
              </Link>
              .
            </>,
            'Browsing our music catalogue, reading artist profiles, and submitting music links for A&R review via the website are free of charge and involve no payment. Where paid tickets or event passes are purchased online, eligibility for cancellations or refunds is governed strictly by the terms below.',
          ],
        },
        {
          id: 'ticket-cancellation-eligibility',
          heading: '2. Ticket Cancellation & Refund Eligibility',
          paragraphs: [
            'Confirmed tickets for CHENAB Media concerts and live shows are generally non-refundable, non-cancellable, and non-exchangeable once payment succeeds and a booking is confirmed. Independent live showcases have limited venue capacity, and ticket allocations are locked upon purchase.',
            'Customer-initiated cancellations due to personal schedule changes, travel delays, late arrival, non-attendance, or violation of venue entry rules are ordinarily not eligible for a refund unless explicitly stated for a specific event or required under applicable Indian law.',
          ],
        },
        {
          id: 'event-cancellation',
          heading: '3. Event Cancellation by CHENAB Media',
          paragraphs: [
            'If a ticketed concert or live show is cancelled outright by CHENAB Media and is not rescheduled, confirmed ticket holders are eligible for a refund of the ticket price paid for that cancelled event back to the original payment method.',
            'Where an event has multiple dates or separate add-ons, refunds apply only to the specific cancelled show. CHENAB Media is not responsible for personal travel, lodging, or other external expenses incurred by attendees.',
          ],
        },
        {
          id: 'event-postponement',
          heading: '4. Event Postponement, Rescheduling & Lineup Adjustments',
          paragraphs: [
            'If a concert or live show is postponed or rescheduled to a new date or revised venue, existing confirmed tickets remain valid for the updated show unless CHENAB Media announces otherwise.',
            <>
              If you are unable to attend the rescheduled date or materially relocated venue, you may
              request a refund within 7 calendar days of our official rescheduling notice (or within
              the window stated in that notice) by emailing <SupportEmailLink /> with your booking
              reference ID. Minor stage-timing adjustments or changes to supporting acts do not
              ordinarily qualify for a refund when the main event proceeds as scheduled.
            </>,
          ],
        },
        {
          id: 'duplicate-failed-payments',
          heading: '5. Duplicate or Failed Payments',
          paragraphs: [
            'Sometimes a bank, UPI app, card network, or payment gateway drops a connection after debiting an account without completing ticket confirmation, or processes two charges for the same order attempt.',
            'Many incomplete or failed gateway authorizations reverse automatically through your bank or payment provider. If an unfulfilled debit has not reversed, or if you were charged more than once for the same booking, contact us with your payment proof so we can verify settlement with our payment partner and arrange a refund of the verified duplicate or unfulfilled charge.',
          ],
        },
        {
          id: 'incorrect-invalid-purchases',
          heading: '6. Incorrect or Invalid Ticket Purchases',
          paragraphs: [
            'Before confirming payment, please review the event name, date, venue city, ticket category, quantity, and your email address carefully. Orders placed for the wrong event tier, wrong quantity, or wrong date due to selection errors during checkout are generally not eligible for a refund.',
            <>
              If you entered a typographical error in your contact email or have trouble accessing
              your confirmation, write to <SupportEmailLink /> before the event starts; we will
              review whether contact details can be updated after verifying ownership.
            </>,
            'Tickets acquired from unauthorized third-party sellers, altered or duplicated passes, or orders linked to failed, reversed, or disputed payments are invalid and will not be honoured for venue entry or refunded.',
          ],
        },
        {
          id: 'how-to-request-refund',
          heading: '7. How to Request a Refund',
          paragraphs: [
            <>
              To submit a refund or payment verification request, email <SupportEmailLink /> or
              reach us through our{' '}
              <Link
                href="/contact"
                className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
              >
                Contact page
              </Link>
              . Please include:
            </>,
            'Your full name, registered email address, phone number used at checkout, event name and date, booking reference ID (if issued), the reason for the request, and—for failed or duplicate payments—your transaction reference number (such as UTR or payment ID) and transaction date.',
          ],
        },
        {
          id: 'processing-timelines',
          heading: '8. Expected Refund Processing Timelines',
          paragraphs: [
            'Every request is reviewed against our booking records and payment gateway settlement logs. Once a refund is verified and approved, CHENAB Media initiates it to the original payment method used for the transaction (we do not issue cash refunds at venues or transfer refunds to unrelated third-party accounts).',
            'Actual credit times vary depending on your issuing bank, card network, UPI provider, or payment gateway. In most cases, settled refunds reflect after several business days (commonly around 5 to 10 business days after initiation), though CHENAB Media cannot control or guarantee exact bank processing speeds.',
          ],
        },
      ]}
    />
  );
}
