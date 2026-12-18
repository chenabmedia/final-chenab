import type { Response } from 'express';

export class AdminValidationError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = 'ADMIN_VALIDATION_ERROR') {
    super(message);
    this.name = 'AdminValidationError';
    this.status = status;
    this.code = code;
  }
}

export class MediaForbiddenError extends Error {
  readonly status = 403;
  readonly code = 'MEDIA_URL_EDIT_FORBIDDEN';

  constructor(message: string) {
    super(message);
    this.name = 'MediaForbiddenError';
  }
}

export class MediaNotFoundError extends Error {
  readonly status = 404;
  readonly code = 'MEDIA_NOT_FOUND';

  constructor(message = 'Media record not found.') {
    super(message);
    this.name = 'MediaNotFoundError';
  }
}

/**
 * Scrubs PEM private keys, JSON key fields, bearer tokens, and common secret patterns
 * before any server-side diagnostic logging.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/"private_key"\s*:\s*"[^"]*"/gi, '"private_key":"[REDACTED]"')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\bprivate_[A-Za-z0-9_-]{8,}\b/g, 'private_[REDACTED]');
}

export function sanitizeErrorForLog(error: unknown): string {
  if (!error) return 'Unknown error';
  const err = error as { code?: unknown; name?: unknown; message?: unknown };
  const parts: string[] = [];
  if (typeof err.name === 'string' && err.name) parts.push(err.name);
  if (typeof err.code === 'string' || typeof err.code === 'number') {
    parts.push(`code=${String(err.code)}`);
  }
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof err.message === 'string'
        ? err.message
        : String(error);
  const scrubbed = redactSecrets(rawMessage).replace(/\s+/g, ' ').trim().slice(0, 240);
  if (scrubbed) parts.push(scrubbed);
  return parts.join(' | ') || 'Unknown error';
}

export function logServerError(context: string, error: unknown): void {
  console.error(`[${context}] ${sanitizeErrorForLog(error)}`);
}

export function sendSafeErrorResponse(
  res: Response,
  options: {
    status: number;
    code: string;
    message: string;
    context?: string;
    error?: unknown;
  }
): void {
  if (options.error !== undefined && options.context) {
    logServerError(options.context, options.error);
  }
  res.status(options.status).json({
    code: options.code,
    error: options.message,
  });
}
