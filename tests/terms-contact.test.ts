import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Footer } from '../src/components/Footer';
import { SITE_CONFIG } from '../src/data/siteConfig';
import { ROUTE_METADATA } from '../src/lib/seo';
import { ContactPage } from '../src/pages/ContactPage';
import { PrivacyPage, RefundPolicyPage, TermsPage } from '../src/pages/LegalPages';

const ROOT = process.cwd();

function renderComponent(node: React.ReactElement): string {
  return renderToStaticMarkup(node);
}

test('SITE_CONFIG configures support@chenabmedia and all 6 contact inquiry purposes', () => {
  assert.equal(SITE_CONFIG.contactEmail, 'support@chenabmedia');
  assert.equal(SITE_CONFIG.contactPurposes.length, 6);

  const labels = SITE_CONFIG.contactPurposes.map((item) => item.label);
  assert.deepEqual(labels, [
    'General enquiries',
    'Concerts and live shows',
    'Ticket bookings and payment issues',
    'Refund and cancellation requests',
    'Artist and music distribution enquiries',
    'Business and partnership enquiries',
  ]);

  for (const purpose of SITE_CONFIG.contactPurposes) {
    assert.equal(purpose.email, 'support@chenabmedia');
    assert.ok(purpose.subject.length > 5);
  }
});

test('SEO metadata and legal links include /terms, /refund-policy, /privacy, and /contact', () => {
  assert.ok(ROUTE_METADATA['/terms'].title.includes('Terms & Conditions'));
  assert.ok(ROUTE_METADATA['/terms'].description.length >= 60);
  assert.ok(ROUTE_METADATA['/contact'].title.includes('Contact'));
  assert.ok(ROUTE_METADATA['/contact'].description.includes('support@chenabmedia'));

  const legalHrefs = SITE_CONFIG.legalLinks.map((link) => link.href);
  assert.deepEqual(legalHrefs, ['/privacy', '/terms', '/refund-policy']);
});

test('Rendered TermsPage HTML covers all required CHENAB Media India topics, links, and exclusions', () => {
  const html = renderComponent(React.createElement(TermsPage));

  const requiredPhrases = [
    'Terms &amp; Conditions',
    'Acceptance of Terms &amp; Eligibility',
    'Definitions',
    'Music Services, Concerts, Live Shows &amp; Online Ticket Bookings',
    'Payment Confirmation &amp; Ticket Validity',
    'Customer Responsibilities &amp; Accurate Information',
    'Prohibited Website Activities &amp; Misuse',
    'Event Postponement, Cancellation &amp; Changes',
    'Refunds &amp; Cancellation Requests',
    'Limitation of Liability',
    'Governing Law &amp; Dispute Resolution',
    'Customer Complaints &amp; Grievance Support',
    'General Website &amp; Third-Party Payment Disclaimers',
    'Payment Instrument',
    'Transaction',
    'Jammu &amp; Kashmir, India',
    'href="/refund-policy"',
    'href="/privacy"',
    'href="/contact"',
    'href="mailto:support@chenabmedia"',
  ];

  for (const phrase of requiredPhrases) {
    assert.ok(html.includes(phrase), `Missing expected rendered Terms content: ${phrase}`);
  }

  for (const forbidden of [/instamojo/i, /bengaluru/i, /bangalore/i, /\bGSTIN\b/i, /\bCIN\b/]) {
    assert.equal(forbidden.test(html), false, `Forbidden pattern matched in Terms HTML: ${forbidden}`);
  }
});

test('Rendered ContactPage, Footer, PrivacyPage, and RefundPolicyPage HTML expose clickable support@chenabmedia cleanly', () => {
  const contactHtml = renderComponent(React.createElement(ContactPage));
  const footerHtml = renderComponent(React.createElement(Footer));
  const privacyHtml = renderComponent(React.createElement(PrivacyPage));
  const refundHtml = renderComponent(React.createElement(RefundPolicyPage));
  const siteConfigSource = fs.readFileSync(path.join(ROOT, 'src/data/siteConfig.ts'), 'utf8');

  assert.equal(/<form\b/i.test(contactHtml), false);
  assert.equal(/tel:/i.test(contactHtml), false);
  assert.equal(/placeholder/i.test(contactHtml), false);
  assert.equal(/placeholder/i.test(footerHtml), false);
  assert.equal(/placeholder/i.test(siteConfigSource), false);

  for (const purpose of SITE_CONFIG.contactPurposes) {
    assert.ok(contactHtml.includes(purpose.label), `Missing contact purpose: ${purpose.label}`);
  }

  assert.ok(contactHtml.includes('href="mailto:support@chenabmedia"'));
  assert.ok(contactHtml.includes('href="/refund-policy"'));
  assert.ok(contactHtml.includes('href="/terms"'));
  assert.ok(contactHtml.includes('href="/submit-demo"'));

  assert.ok(footerHtml.includes('href="mailto:support@chenabmedia"'));
  assert.ok(footerHtml.includes('href="/terms"'));
  assert.ok(footerHtml.includes('href="/refund-policy"'));
  assert.ok(footerHtml.includes('href="/contact"'));
  assert.ok(footerHtml.includes('href="/privacy"'));

  assert.ok(privacyHtml.includes('href="mailto:support@chenabmedia"'));
  assert.ok(refundHtml.includes('href="mailto:support@chenabmedia"'));
});

test('Rendered RefundPolicyPage HTML covers all CHENAB Media refund topics, links, and realistic timelines without unconditional guarantees', () => {
  const refundHtml = renderComponent(React.createElement(RefundPolicyPage));

  assert.ok(ROUTE_METADATA['/refund-policy'].title.includes('Refund &amp; Cancellation Policy') === false);
  assert.ok(ROUTE_METADATA['/refund-policy'].title.includes('Refund & Cancellation Policy'));
  assert.ok(ROUTE_METADATA['/refund-policy'].description.includes('support@chenabmedia'));
  assert.ok(ROUTE_METADATA['/refund-policy'].description.length >= 60);

  const requiredPhrases = [
    'Refund &amp; Cancellation Policy',
    'Scope — Music Services, Concerts &amp; Online Ticket Bookings',
    'Ticket Cancellation &amp; Refund Eligibility',
    'Event Cancellation by CHENAB Media',
    'Event Postponement, Rescheduling &amp; Lineup Adjustments',
    'Duplicate or Failed Payments',
    'Incorrect or Invalid Ticket Purchases',
    'How to Request a Refund',
    'Expected Refund Processing Timelines',
    'href="mailto:support@chenabmedia"',
    'href="/terms"',
    'href="/contact"',
  ];

  for (const phrase of requiredPhrases) {
    assert.ok(refundHtml.includes(phrase), `Missing expected Refund Policy content: ${phrase}`);
  }

  for (const forbidden of [/instamojo/i, /unconditional refund/i, /guaranteed within/i, /100% of the face value.*automatically/i]) {
    assert.equal(
      forbidden.test(refundHtml),
      false,
      `Forbidden/overpromising pattern matched in Refund Policy HTML: ${forbidden}`
    );
  }
});
