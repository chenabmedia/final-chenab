import React, { useState } from 'react';
import { ArrowUpRight, Check } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { SITE_CONFIG } from '../data/siteConfig';
import {
  createReferenceCode,
  validateContactInquiry,
  type ValidationErrors,
} from '../lib/validation';
import type { ContactInquiryInput, ContactInquiryRecord } from '../types/domain';

const INITIAL_CONTACT: ContactInquiryInput = {
  name: '',
  email: '',
  department: 'General',
  subject: '',
  message: '',
};

const DEPARTMENTS: ContactInquiryInput['department'][] = [
  'General',
  'Press & Media',
  'Booking & Events',
  'Demos & A&R',
  'Business & Legal',
];

export function ContactPage() {
  const [form, setForm] = useState<ContactInquiryInput>(INITIAL_CONTACT);
  const [errors, setErrors] = useState<ValidationErrors<ContactInquiryInput>>({});
  const [sentInquiry, setSentInquiry] = useState<ContactInquiryRecord | null>(null);

  const updateField = <K extends keyof ContactInquiryInput>(
    field: K,
    value: ContactInquiryInput[K]
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationErrors = validateContactInquiry(form);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setSentInquiry({
      ...form,
      name: form.name.trim(),
      email: form.email.trim(),
      subject: form.subject.trim(),
      message: form.message.trim(),
      referenceId: createReferenceCode('CHN-MSG'),
      submittedAt: new Date().toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }),
    });
    setForm(INITIAL_CONTACT);
    setErrors({});
  };

  return (
    <>
      <PageHeader
        kicker="Contact"
        title="Direct Inquiries"
        description="Reach CHENAB Media for general correspondence, live event booking, press requests, and legal or licensing matters."
        meta={`${SITE_CONFIG.location} · ${SITE_CONFIG.domain}`}
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        <div className="grid grid-cols-1 gap-14 lg:grid-cols-12">
          {/* Directory Column */}
          <div className="lg:col-span-5">
            <h2 className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
              Departments (Placeholder Addresses)
            </h2>
            <dl className="mt-6 divide-y divide-[#222222] border-t border-b border-[#222222]">
              {SITE_CONFIG.departments.map((dept) => (
                <div key={dept.label} className="py-5">
                  <dt className="font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                    {dept.label}
                  </dt>
                  <dd className="mt-1.5">
                    <a
                      href={`mailto:${dept.email}`}
                      className="font-display text-base font-medium text-[#F5F5F5] underline decoration-[#3A3A3A] underline-offset-4 hover:decoration-[#F5F5F5]"
                    >
                      {dept.email}
                    </a>
                  </dd>
                  <dd className="mt-1 text-xs text-[#888888]">{dept.note}</dd>
                </div>
              ))}
            </dl>

            <div className="mt-10">
              <h3 className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                Official Channels
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm">
                {SITE_CONFIG.socials.map((social) => (
                  <li key={social.name}>
                    <a
                      href={social.href}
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

          {/* Inquiry Form Column */}
          <div className="lg:col-span-7">
            {sentInquiry ? (
              <div
                role="status"
                aria-live="polite"
                className="mb-8 border border-[#3A3A3A] bg-[#111111] p-6"
              >
                <div className="flex items-center gap-2 text-[#F5F5F5]">
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="font-mono text-xs tracking-[0.16em] uppercase">
                    Inquiry Logged · {sentInquiry.referenceId}
                  </p>
                </div>
                <p className="mt-3 text-sm text-[#CCCCCC]">
                  Thank you, {sentInquiry.name}. Your message regarding &ldquo;{sentInquiry.subject}
                  &rdquo; ({sentInquiry.department}) has been recorded for this session. For direct
                  correspondence, email {SITE_CONFIG.contactEmail}.
                </p>
              </div>
            ) : null}

            <form
              onSubmit={handleSubmit}
              noValidate
              className="border border-[#222222] bg-[#0D0D0D] p-6 sm:p-10"
            >
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="contact-name"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Full Name *
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    required
                    value={form.name}
                    onChange={(event) => updateField('name', event.target.value)}
                    aria-invalid={Boolean(errors.name)}
                    aria-describedby={errors.name ? 'contact-name-error' : undefined}
                    placeholder="Your name"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.name ? (
                    <p id="contact-name-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.name}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="contact-email"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Email Address *
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    value={form.email}
                    onChange={(event) => updateField('email', event.target.value)}
                    aria-invalid={Boolean(errors.email)}
                    aria-describedby={errors.email ? 'contact-email-error' : undefined}
                    placeholder="you@example.com"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.email ? (
                    <p id="contact-email-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.email}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="contact-department"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Department
                  </label>
                  <select
                    id="contact-department"
                    value={form.department}
                    onChange={(event) =>
                      updateField(
                        'department',
                        event.target.value as ContactInquiryInput['department']
                      )
                    }
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  >
                    {DEPARTMENTS.map((dept) => (
                      <option key={dept} value={dept} className="bg-[#0A0A0A] text-[#F5F5F5]">
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="contact-subject"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Subject *
                  </label>
                  <input
                    id="contact-subject"
                    type="text"
                    required
                    value={form.subject}
                    onChange={(event) => updateField('subject', event.target.value)}
                    aria-invalid={Boolean(errors.subject)}
                    aria-describedby={errors.subject ? 'contact-subject-error' : undefined}
                    placeholder="Short subject"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.subject ? (
                    <p id="contact-subject-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.subject}
                    </p>
                  ) : null}
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="contact-message"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Message *
                  </label>
                  <textarea
                    id="contact-message"
                    rows={5}
                    required
                    value={form.message}
                    onChange={(event) => updateField('message', event.target.value)}
                    aria-invalid={Boolean(errors.message)}
                    aria-describedby={errors.message ? 'contact-message-error' : undefined}
                    placeholder="Write your message clearly with relevant dates or context."
                    className="mt-2.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.message ? (
                    <p id="contact-message-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.message}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="mt-8 border-t border-[#222222] pt-6">
                <button
                  type="submit"
                  className="inline-flex min-h-[48px] items-center justify-center bg-[#F5F5F5] px-8 py-3 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
                >
                  Send Message
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>
    </>
  );
}
