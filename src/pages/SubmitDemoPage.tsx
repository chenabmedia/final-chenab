import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { submitDemoViaBackendApi } from '../lib/adminApi';
import { submitDemoToFirestore } from '../lib/firestoreClient';
import { Link } from '../lib/router';
import {
  createReferenceCode,
  validateDemoSubmission,
  type ValidationErrors,
} from '../lib/validation';
import type { DemoSubmissionInput, DemoSubmissionRecord } from '../types/domain';

const INITIAL_FORM: DemoSubmissionInput = {
  artistName: '',
  email: '',
  location: '',
  projectTitle: '',
  streamingLink: '',
  genreOrStyle: '',
  notes: '',
  rightsConfirmed: false,
};

export function SubmitDemoPage() {
  const [form, setForm] = useState<DemoSubmissionInput>(INITIAL_FORM);
  const [errors, setErrors] = useState<ValidationErrors<DemoSubmissionInput>>({});
  const [submissions, setSubmissions] = useState<DemoSubmissionRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const latestSubmission = submissions[0] ?? null;

  const updateField = <K extends keyof DemoSubmissionInput>(
    field: K,
    value: DemoSubmissionInput[K]
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);
    const validationErrors = validateDemoSubmission(form);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    const record: DemoSubmissionRecord = {
      ...form,
      artistName: form.artistName.trim(),
      email: form.email.trim(),
      location: form.location.trim(),
      projectTitle: form.projectTitle.trim(),
      streamingLink: form.streamingLink.trim(),
      genreOrStyle: form.genreOrStyle.trim(),
      notes: form.notes.trim(),
      referenceId: createReferenceCode('CHN-DEMO'),
      submittedAt: new Date().toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }),
    };

    setSubmitting(true);
    try {
      let persisted = false;
      try {
        const res = await submitDemoViaBackendApi({
          referenceId: record.referenceId,
          artistName: record.artistName,
          email: record.email,
          location: record.location,
          projectTitle: record.projectTitle,
          streamingLink: record.streamingLink,
          genreOrStyle: record.genreOrStyle,
          notes: record.notes,
          rightsConfirmed: true,
          submittedAt: record.submittedAt,
        });
        persisted = res.firestoreSynced;
      } catch {
        // Fallback below persists directly to Firestore if backend API is temporarily unreachable
      }

      if (!persisted) {
        await submitDemoToFirestore(record);
      }

      setSubmissions((prev) => [record, ...prev]);
      setForm(INITIAL_FORM);
      setErrors({});
    } catch {
      setSubmitError(
        'Could not save your demo submission right now. Please try again or email support@chenabmedia.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        kicker="Submissions"
        title="Submit a Demo"
        description="Share unreleased or finished music via private streaming links for A&R review."
        meta="Streaming links only · Original rights required"
      />

      <section className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10 lg:py-20">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          {/* Guidelines Sidebar */}
          <div className="lg:col-span-4">
            <h2 className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">
              Guidelines
            </h2>
            <ul className="mt-5 space-y-6 border-t border-[#222222] pt-5 text-sm leading-relaxed text-[#AAAAAA]">
              <li>
                <p className="font-medium text-[#F5F5F5]">01. Private Streaming Links</p>
                <p className="mt-1.5 text-[#999999]">
                  Submit private links on SoundCloud, Google Drive, Dropbox, unlisted YouTube, or
                  Spotify. Avoid expiring links.
                </p>
              </li>
              <li>
                <p className="font-medium text-[#F5F5F5]">02. Selected Tracks</p>
                <p className="mt-1.5 text-[#999999]">
                  Send one to three focused tracks rather than large folders of rough drafts.
                </p>
              </li>
              <li>
                <p className="font-medium text-[#F5F5F5]">03. Rights &amp; Ownership</p>
                <p className="mt-1.5 text-[#999999]">
                  Submit only music you own or have clearance to share under our{' '}
                  <Link
                    href="/terms"
                    className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
                  >
                    Terms &amp; Conditions
                  </Link>
                  .
                </p>
              </li>
            </ul>

            {submissions.length > 0 ? (
              <div className="mt-10 border border-[#262626] bg-[#0E0E0E] p-5">
                <p className="font-mono text-[11px] tracking-[0.16em] text-[#999999] uppercase">
                  Session Submissions ({submissions.length})
                </p>
                <ul className="mt-4 space-y-3">
                  {submissions.map((item) => (
                    <li
                      key={item.referenceId}
                      className="border-t border-[#1D1D1D] pt-3 text-xs first:border-t-0 first:pt-0"
                    >
                      <p className="font-mono text-[#F5F5F5]">{item.referenceId}</p>
                      <p className="mt-0.5 text-[#CCCCCC]">
                        {item.projectTitle} — {item.artistName}
                      </p>
                      <p className="mt-0.5 text-[#777777]">{item.submittedAt}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          {/* Submission Form */}
          <div className="lg:col-span-8">
            {latestSubmission ? (
              <div
                role="status"
                aria-live="polite"
                className="mb-10 border border-[#3A3A3A] bg-[#111111] p-6 sm:p-8"
              >
                <div className="flex items-center gap-2.5 text-[#F5F5F5]">
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="font-mono text-xs tracking-[0.16em] uppercase">
                    Demo Submission Recorded
                  </p>
                </div>
                <h3 className="mt-3 font-display text-2xl font-medium text-[#F5F5F5]">
                  {latestSubmission.projectTitle}
                </h3>
                <p className="mt-2 text-sm text-[#CCCCCC]">
                  Reference ID:{' '}
                  <span className="font-mono text-[#F5F5F5]">{latestSubmission.referenceId}</span>{' '}
                  · Submitted by {latestSubmission.artistName} ({latestSubmission.email})
                </p>
                <p className="mt-3 text-xs leading-relaxed text-[#888888]">
                  Saved for A&amp;R review. Keep your reference ID if you follow up at{' '}
                  <a
                    href="mailto:support@chenabmedia"
                    className="text-[#CCCCCC] underline decoration-[#444444] underline-offset-4 hover:text-[#F5F5F5]"
                  >
                    support@chenabmedia
                  </a>
                  .
                </p>
              </div>
            ) : null}

            {submitError ? (
              <p
                role="alert"
                className="mb-8 border border-[#3A3A3A] bg-[#141414] px-5 py-4 text-xs text-[#F5F5F5]"
              >
                {submitError}
              </p>
            ) : null}

            <form
              onSubmit={handleSubmit}
              noValidate
              className="border border-[#222222] bg-[#0D0D0D] p-6 sm:p-10"
            >
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="demo-artist-name"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Artist / Project Name *
                  </label>
                  <input
                    id="demo-artist-name"
                    name="artistName"
                    type="text"
                    required
                    value={form.artistName}
                    onChange={(event) => updateField('artistName', event.target.value)}
                    aria-invalid={Boolean(errors.artistName)}
                    aria-describedby={errors.artistName ? 'demo-artist-name-error' : undefined}
                    placeholder="Your artist name"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.artistName ? (
                    <p id="demo-artist-name-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.artistName}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="demo-email"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Email Address *
                  </label>
                  <input
                    id="demo-email"
                    name="email"
                    type="email"
                    required
                    value={form.email}
                    onChange={(event) => updateField('email', event.target.value)}
                    aria-invalid={Boolean(errors.email)}
                    aria-describedby={errors.email ? 'demo-email-error' : undefined}
                    placeholder="artist@example.com"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.email ? (
                    <p id="demo-email-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.email}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="demo-location"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    City / Region *
                  </label>
                  <input
                    id="demo-location"
                    name="location"
                    type="text"
                    required
                    value={form.location}
                    onChange={(event) => updateField('location', event.target.value)}
                    aria-invalid={Boolean(errors.location)}
                    aria-describedby={errors.location ? 'demo-location-error' : undefined}
                    placeholder="e.g. Doda, Jammu, Srinagar, New Delhi"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.location ? (
                    <p id="demo-location-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.location}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="demo-genre"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Sound / Genre *
                  </label>
                  <input
                    id="demo-genre"
                    name="genreOrStyle"
                    type="text"
                    required
                    value={form.genreOrStyle}
                    onChange={(event) => updateField('genreOrStyle', event.target.value)}
                    aria-invalid={Boolean(errors.genreOrStyle)}
                    aria-describedby={errors.genreOrStyle ? 'demo-genre-error' : undefined}
                    placeholder="e.g. Underground Hip-Hop, Alternative R&B"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.genreOrStyle ? (
                    <p id="demo-genre-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.genreOrStyle}
                    </p>
                  ) : null}
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="demo-project-title"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Track / Project Title *
                  </label>
                  <input
                    id="demo-project-title"
                    name="projectTitle"
                    type="text"
                    required
                    value={form.projectTitle}
                    onChange={(event) => updateField('projectTitle', event.target.value)}
                    aria-invalid={Boolean(errors.projectTitle)}
                    aria-describedby={errors.projectTitle ? 'demo-project-title-error' : undefined}
                    placeholder="Title of the demo track or EP"
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.projectTitle ? (
                    <p id="demo-project-title-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.projectTitle}
                    </p>
                  ) : null}
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="demo-streaming-link"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Private Streaming Link *
                  </label>
                  <input
                    id="demo-streaming-link"
                    name="streamingLink"
                    type="url"
                    required
                    value={form.streamingLink}
                    onChange={(event) => updateField('streamingLink', event.target.value)}
                    aria-invalid={Boolean(errors.streamingLink)}
                    aria-describedby={
                      errors.streamingLink ? 'demo-streaming-link-error' : undefined
                    }
                    placeholder="https://soundcloud.com/..."
                    className="mt-2.5 h-11 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  {errors.streamingLink ? (
                    <p id="demo-streaming-link-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.streamingLink}
                    </p>
                  ) : null}
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="demo-notes"
                    className="block font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase"
                  >
                    Context / Production Credits (Optional)
                  </label>
                  <textarea
                    id="demo-notes"
                    name="notes"
                    rows={4}
                    value={form.notes}
                    onChange={(event) => updateField('notes', event.target.value)}
                    placeholder="Share relevant background, producer credits, or release plans."
                    className="mt-2.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3.5 text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="flex items-start gap-3 text-sm text-[#CCCCCC] cursor-pointer">
                    <input
                      id="demo-rights-confirmed"
                      type="checkbox"
                      checked={form.rightsConfirmed}
                      onChange={(event) => updateField('rightsConfirmed', event.target.checked)}
                      aria-invalid={Boolean(errors.rightsConfirmed)}
                      aria-describedby={errors.rightsConfirmed ? 'demo-rights-error' : undefined}
                      className="mt-1 h-4 w-4 accent-[#F5F5F5]"
                    />
                    <span>
                      I confirm this demo is original work or properly cleared, and I agree to the{' '}
                      <Link
                        href="/privacy"
                        className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
                      >
                        Privacy Policy
                      </Link>
                      .
                    </span>
                  </label>
                  {errors.rightsConfirmed ? (
                    <p id="demo-rights-error" className="mt-2 text-xs text-[#E5E5E5]">
                      {errors.rightsConfirmed}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="mt-8 border-t border-[#222222] pt-6">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[48px] items-center justify-center bg-[#F5F5F5] px-8 py-3 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? 'Submitting Demo...' : 'Submit Your Demo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>
    </>
  );
}
