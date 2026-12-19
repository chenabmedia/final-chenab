export interface TicketEmailItem {
  ticketId: string;
  seatNumber: number;
  categoryName: string;
  qrPngBuffer: Buffer;
}

export interface TicketConfirmationEmailInput {
  toEmail: string;
  attendeeName: string;
  bookingReferenceId: string;
  eventTitle: string;
  eventDate?: string;
  doorsOpen?: string;
  venueName?: string;
  venueAddress?: string;
  posterImageUrl?: string;
  totalAmountInr: number;
  tickets: TicketEmailItem[];
}

export interface ResendEmailResult {
  sent: boolean;
  messageId?: string;
  reason?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpsPosterUrl(url: string | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function isResendConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return Boolean((env.RESEND_API_KEY ?? '').trim());
}

export function buildTicketConfirmationHtml(input: TicketConfirmationEmailInput): string {
  const safePoster = isSafeHttpsPosterUrl(input.posterImageUrl);
  const ticketCards = input.tickets
    .map(
      (ticket, idx) => `
      <tr>
        <td style="padding:18px;border:1px solid #262626;background:#111111;border-radius:10px;">
          <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
            <tr>
              <td style="vertical-align:top;padding-right:16px;">
                <p style="margin:0;font-family:monospace;font-size:11px;letter-spacing:0.14em;color:#888888;text-transform:uppercase;">
                  Pass ${ticket.seatNumber} of ${input.tickets.length}
                </p>
                <p style="margin:6px 0 0;font-size:16px;font-weight:600;color:#F5F5F5;">
                  ${escapeHtml(ticket.categoryName)}
                </p>
                <p style="margin:6px 0 0;font-family:monospace;font-size:12px;color:#CCCCCC;">
                  ${escapeHtml(ticket.ticketId)}
                </p>
                <p style="margin:8px 0 0;font-size:12px;color:#888888;">
                  Attendee: ${escapeHtml(input.attendeeName)}
                </p>
              </td>
              <td width="136" style="vertical-align:top;text-align:right;">
                <img src="cid:chenab-qr-${idx}" alt="QR Code for ${escapeHtml(ticket.ticketId)}" width="128" height="128" style="display:block;border:8px solid #FFFFFF;border-radius:8px;background:#FFFFFF;" />
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr><td style="height:12px;"></td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#0A0A0A;color:#F5F5F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#0A0A0A;padding:24px 12px;">
      <tr>
        <td align="center">
          <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;background:#0D0D0D;border:1px solid #222222;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;border-bottom:1px solid #222222;">
                <p style="margin:0;font-family:monospace;font-size:11px;letter-spacing:0.2em;color:#888888;text-transform:uppercase;">
                  CHENAB Media · Booking Confirmed
                </p>
                <h1 style="margin:10px 0 0;font-size:24px;font-weight:600;color:#F5F5F5;">
                  ${escapeHtml(input.eventTitle)}
                </h1>
                <p style="margin:8px 0 0;font-size:13px;color:#AAAAAA;">
                  Booking Reference: <strong style="font-family:monospace;color:#F5F5F5;">${escapeHtml(input.bookingReferenceId)}</strong>
                </p>
              </td>
            </tr>
            ${
              safePoster
                ? `<tr>
              <td style="padding:20px 28px 0;">
                <img src="${escapeHtml(safePoster)}" alt="${escapeHtml(input.eventTitle)} poster" style="width:100%;max-height:360px;object-fit:cover;border-radius:10px;border:1px solid #242424;display:block;" />
              </td>
            </tr>`
                : ''
            }
            <tr>
              <td style="padding:20px 28px;">
                <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="border-top:1px solid #222222;border-bottom:1px solid #222222;">
                  <tr>
                    <td style="padding:12px 0;font-size:12px;color:#888888;">Date &amp; Time</td>
                    <td style="padding:12px 0;font-size:13px;color:#F5F5F5;text-align:right;">
                      ${escapeHtml([input.eventDate, input.doorsOpen].filter(Boolean).join(' · ') || 'See event listing')}
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:12px 0;font-size:12px;color:#888888;border-top:1px solid #1C1C1C;">Venue</td>
                    <td style="padding:12px 0;font-size:13px;color:#F5F5F5;text-align:right;border-top:1px solid #1C1C1C;">
                      ${escapeHtml([input.venueName, input.venueAddress].filter(Boolean).join(', ') || 'CHENAB Media Venue')}
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:12px 0;font-size:12px;color:#888888;border-top:1px solid #1C1C1C;">Total Paid</td>
                    <td style="padding:12px 0;font-family:monospace;font-size:13px;color:#F5F5F5;text-align:right;border-top:1px solid #1C1C1C;">
                      INR ${input.totalAmountInr.toLocaleString('en-IN')}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 28px 16px;">
                <p style="margin:0 0 12px;font-family:monospace;font-size:11px;letter-spacing:0.16em;color:#999999;text-transform:uppercase;">
                  Your Digital Entry Passes (${input.tickets.length})
                </p>
                <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                  ${ticketCards}
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px 26px;border-top:1px solid #222222;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#888888;">
                  Present each QR code at the venue entrance along with valid photo ID. Each QR code is valid for a single entry scan only. For help or refund inquiries, contact <a href="mailto:support@chenabmedia.in" style="color:#CCCCCC;">support@chenabmedia.in</a>.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendTicketConfirmationEmail(
  input: TicketConfirmationEmailInput,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  }
): Promise<ResendEmailResult> {
  const env = options?.env ?? process.env;
  const apiKey = (env.RESEND_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      sent: false,
      reason: 'RESEND_API_KEY is not configured.',
    };
  }
  if (!input.tickets.length) {
    return {
      sent: false,
      reason: 'No issued tickets supplied for email delivery.',
    };
  }

  const fromEmail =
    (env.RESEND_FROM_EMAIL ?? 'CHENAB Media <tickets@chenabmedia.in>').trim() ||
    'CHENAB Media <tickets@chenabmedia.in>';
  const fetchImpl = options?.fetchImpl ?? fetch;

  const attachments = input.tickets.map((ticket, idx) => ({
    filename: `${ticket.ticketId}.png`,
    content: ticket.qrPngBuffer.toString('base64'),
    content_type: 'image/png',
    content_id: `chenab-qr-${idx}`,
  }));

  const html = buildTicketConfirmationHtml(input);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [input.toEmail],
        subject: `Tickets Confirmed: ${input.eventTitle} (${input.bookingReferenceId})`,
        html,
        attachments,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        sent: false,
        reason: `Resend rejected email request (${response.status}).`,
      };
    }

    const payload = (await response.json()) as { id?: string };
    return {
      sent: true,
      messageId: typeof payload.id === 'string' ? payload.id : undefined,
    };
  } catch (error) {
    return {
      sent: false,
      reason: error instanceof Error && error.name === 'AbortError' ? 'Resend timeout.' : 'Resend network error.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export interface DemoSubmissionEmailInput {
  referenceId: string;
  artistName: string;
  email: string;
  location: string;
  projectTitle: string;
  streamingLink: string;
  genreOrStyle: string;
  notes?: string;
  submittedAt: string;
}

export interface DemoReviewDecisionEmailInput {
  referenceId: string;
  artistName: string;
  email: string;
  projectTitle: string;
  decision: 'shortlisted' | 'archived';
  reviewerNotes?: string;
}

export const DEFAULT_DEMO_NOTIFICATION_EMAIL = 'chenabmedia.in@gmail.com';

export function buildDemoInternalNotificationHtml(input: DemoSubmissionEmailInput): string {
  const safeStreamUrl = isSafeHttpsPosterUrl(input.streamingLink);
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#0A0A0A;color:#F5F5F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#0A0A0A;padding:24px 12px;">
      <tr>
        <td align="center">
          <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;background:#0D0D0D;border:1px solid #222222;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;border-bottom:1px solid #222222;">
                <p style="margin:0;font-family:monospace;font-size:11px;letter-spacing:0.18em;color:#888888;text-transform:uppercase;">
                  CHENAB Media · New Demo Submission
                </p>
                <h1 style="margin:10px 0 0;font-size:22px;font-weight:600;color:#F5F5F5;">
                  ${escapeHtml(input.projectTitle)}
                </h1>
                <p style="margin:6px 0 0;font-size:13px;color:#AAAAAA;">
                  by ${escapeHtml(input.artistName)} · <span style="font-family:monospace;color:#F5F5F5;">${escapeHtml(input.referenceId)}</span>
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 28px;">
                <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                  <tr>
                    <td style="padding:10px 0;font-size:12px;color:#888888;">Artist Email</td>
                    <td style="padding:10px 0;font-size:13px;color:#F5F5F5;text-align:right;">${escapeHtml(input.email)}</td>
                  </tr>
                  <tr>
                    <td style="padding:10px 0;font-size:12px;color:#888888;border-top:1px solid #1C1C1C;">Location</td>
                    <td style="padding:10px 0;font-size:13px;color:#F5F5F5;text-align:right;border-top:1px solid #1C1C1C;">${escapeHtml(input.location)}</td>
                  </tr>
                  <tr>
                    <td style="padding:10px 0;font-size:12px;color:#888888;border-top:1px solid #1C1C1C;">Genre / Style</td>
                    <td style="padding:10px 0;font-size:13px;color:#F5F5F5;text-align:right;border-top:1px solid #1C1C1C;">${escapeHtml(input.genreOrStyle)}</td>
                  </tr>
                  <tr>
                    <td style="padding:10px 0;font-size:12px;color:#888888;border-top:1px solid #1C1C1C;">Submitted</td>
                    <td style="padding:10px 0;font-size:13px;color:#CCCCCC;text-align:right;border-top:1px solid #1C1C1C;">${escapeHtml(input.submittedAt)}</td>
                  </tr>
                </table>
                ${
                  safeStreamUrl
                    ? `<p style="margin:20px 0 0;">
                  <a href="${escapeHtml(safeStreamUrl)}" style="display:inline-block;padding:12px 20px;background:#F5F5F5;color:#0A0A0A;text-decoration:none;border-radius:8px;font-size:12px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;">Open Streaming Link</a>
                </p>`
                    : `<p style="margin:16px 0 0;font-size:12px;color:#AAAAAA;">Link: ${escapeHtml(input.streamingLink)}</p>`
                }
                ${
                  input.notes?.trim()
                    ? `<div style="margin-top:20px;padding:14px;border:1px solid #222222;border-radius:8px;background:#111111;">
                  <p style="margin:0 0 6px;font-family:monospace;font-size:10px;letter-spacing:0.14em;color:#888888;text-transform:uppercase;">Artist Notes</p>
                  <p style="margin:0;font-size:13px;line-height:1.6;color:#CCCCCC;">${escapeHtml(input.notes.trim())}</p>
                </div>`
                    : ''
                }
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px 22px;border-top:1px solid #222222;font-size:12px;color:#888888;">
                Review and manage this submission in the CHENAB Admin Portal under Demo Submissions.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildDemoAcknowledgementHtml(input: DemoSubmissionEmailInput): string {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#0A0A0A;color:#F5F5F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#0A0A0A;padding:24px 12px;">
      <tr>
        <td align="center">
          <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;background:#0D0D0D;border:1px solid #222222;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="padding:26px 28px;border-bottom:1px solid #222222;">
                <p style="margin:0;font-family:monospace;font-size:11px;letter-spacing:0.18em;color:#888888;text-transform:uppercase;">
                  CHENAB Media · A&amp;R Receipt
                </p>
                <h1 style="margin:10px 0 0;font-size:22px;font-weight:600;color:#F5F5F5;">
                  Demo Received
                </h1>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 28px;font-size:14px;line-height:1.7;color:#CCCCCC;">
                <p style="margin:0;">Hi ${escapeHtml(input.artistName)},</p>
                <p style="margin:14px 0 0;">
                  We have received your demo submission <strong style="color:#F5F5F5;">${escapeHtml(input.projectTitle)}</strong>.
                  Your reference ID is <strong style="font-family:monospace;color:#F5F5F5;">${escapeHtml(input.referenceId)}</strong>.
                </p>
                <p style="margin:14px 0 0;color:#AAAAAA;font-size:13px;">
                  Our A&amp;R team reviews submissions periodically. Please note that submitting a demo does not constitute an offer of representation, release, or agreement. We will reach out directly if there is a fit for further review.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px 24px;border-top:1px solid #222222;font-size:12px;color:#888888;">
                CHENAB Media · Chenab Valley, Jammu &amp; Kashmir, India
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildDemoReviewDecisionHtml(input: DemoReviewDecisionEmailInput): string {
  const isShortlisted = input.decision === 'shortlisted';
  const heading = isShortlisted ? 'Submission Shortlisted for Review' : 'Update on Your Demo Submission';
  const bodyCopy = isShortlisted
    ? `Thank you for sharing <strong style="color:#F5F5F5;">${escapeHtml(input.projectTitle)}</strong> with CHENAB Media. Our A&amp;R team has shortlisted your submission for further listening and internal review. This update does not constitute a contract or release commitment; if we would like to schedule a follow-up conversation, our team will contact you directly.`
    : `Thank you for sharing <strong style="color:#F5F5F5;">${escapeHtml(input.projectTitle)}</strong> with CHENAB Media. After reviewing your submission, we have decided not to move forward with it at this time. This decision is strictly about current release fit, and we wish you the best with your upcoming music.`;

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#0A0A0A;color:#F5F5F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#0A0A0A;padding:24px 12px;">
      <tr>
        <td align="center">
          <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;background:#0D0D0D;border:1px solid #222222;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="padding:26px 28px;border-bottom:1px solid #222222;">
                <p style="margin:0;font-family:monospace;font-size:11px;letter-spacing:0.18em;color:#888888;text-transform:uppercase;">
                  CHENAB Media · A&amp;R Update
                </p>
                <h1 style="margin:10px 0 0;font-size:22px;font-weight:600;color:#F5F5F5;">
                  ${heading}
                </h1>
                <p style="margin:6px 0 0;font-family:monospace;font-size:11px;color:#888888;">
                  Ref: ${escapeHtml(input.referenceId)}
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 28px;font-size:14px;line-height:1.7;color:#CCCCCC;">
                <p style="margin:0;">Hi ${escapeHtml(input.artistName)},</p>
                <p style="margin:14px 0 0;">${bodyCopy}</p>
                ${
                  input.reviewerNotes?.trim()
                    ? `<div style="margin-top:18px;padding:14px;border:1px solid #222222;border-radius:8px;background:#111111;">
                  <p style="margin:0 0 6px;font-family:monospace;font-size:10px;letter-spacing:0.14em;color:#888888;text-transform:uppercase;">Note from A&amp;R</p>
                  <p style="margin:0;font-size:13px;line-height:1.6;color:#CCCCCC;">${escapeHtml(input.reviewerNotes.trim())}</p>
                </div>`
                    : ''
                }
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px 24px;border-top:1px solid #222222;font-size:12px;color:#888888;">
                CHENAB Media · Chenab Valley, Jammu &amp; Kashmir, India
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function sendResendSimpleEmail(params: {
  to: string[];
  subject: string;
  html: string;
  replyTo?: string;
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
}): Promise<ResendEmailResult> {
  const apiKey = (params.env.RESEND_API_KEY ?? '').trim();
  if (!apiKey) {
    return { sent: false, reason: 'RESEND_API_KEY is not configured.' };
  }
  const fromEmail =
    (params.env.RESEND_FROM_EMAIL ?? 'CHENAB Media <tickets@chenabmedia.in>').trim() ||
    'CHENAB Media <tickets@chenabmedia.in>';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await params.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: params.to,
        subject: params.subject,
        html: params.html,
        ...(params.replyTo ? { reply_to: params.replyTo } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { sent: false, reason: `Resend rejected email request (${response.status}).` };
    }
    const payload = (await response.json()) as { id?: string };
    return {
      sent: true,
      messageId: typeof payload.id === 'string' ? payload.id : undefined,
    };
  } catch (error) {
    return {
      sent: false,
      reason: error instanceof Error && error.name === 'AbortError' ? 'Resend timeout.' : 'Resend network error.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendDemoSubmissionEmails(
  input: DemoSubmissionEmailInput,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  }
): Promise<{
  internal: ResendEmailResult;
  acknowledgement: ResendEmailResult;
}> {
  const env = options?.env ?? process.env;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const notifyTo =
    (env.DEMO_NOTIFICATION_EMAIL ?? DEFAULT_DEMO_NOTIFICATION_EMAIL).trim() ||
    DEFAULT_DEMO_NOTIFICATION_EMAIL;

  const [internal, acknowledgement] = await Promise.all([
    sendResendSimpleEmail({
      to: [notifyTo],
      subject: `New Demo: ${input.projectTitle} — ${input.artistName} (${input.referenceId})`,
      html: buildDemoInternalNotificationHtml(input),
      replyTo: input.email,
      env,
      fetchImpl,
    }),
    sendResendSimpleEmail({
      to: [input.email],
      subject: `Demo Received: ${input.projectTitle} (${input.referenceId})`,
      html: buildDemoAcknowledgementHtml(input),
      env,
      fetchImpl,
    }),
  ]);

  return { internal, acknowledgement };
}

export async function sendDemoReviewDecisionEmail(
  input: DemoReviewDecisionEmailInput,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  }
): Promise<ResendEmailResult> {
  const env = options?.env ?? process.env;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const subject =
    input.decision === 'shortlisted'
      ? `CHENAB Media A&R Update: ${input.projectTitle} (${input.referenceId})`
      : `Update on Your Demo: ${input.projectTitle} (${input.referenceId})`;

  return sendResendSimpleEmail({
    to: [input.email],
    subject,
    html: buildDemoReviewDecisionHtml(input),
    env,
    fetchImpl,
  });
}
