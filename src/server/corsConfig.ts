import type { NextFunction, Request, Response } from 'express';

export const PRODUCTION_ALLOWED_ORIGINS = [
  'https://chenabmedia.in',
  'https://www.chenabmedia.in',
  'https://admin.chenabmedia.in',
  'https://tktverif.chenabmedia.in',
  'https://chenab-media-in.web.app',
  'https://chenab-media-in.firebaseapp.com',
] as const;

const DEV_LOCAL_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

export const ALLOWED_CORS_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
] as const;

const ALLOWED_CORS_METHOD_SET = new Set<string>(ALLOWED_CORS_METHODS);

export const ALLOWED_CORS_HEADERS = [
  'Accept',
  'Authorization',
  'Cache-Control',
  'Content-Type',
  'Idempotency-Key',
  'Origin',
  'Pragma',
  'X-Api-Version',
  'X-Cf-Signature',
  'X-Client-Id',
  'X-Idempotency-Key',
  'X-Payment-Session-Id',
  'X-Request-Id',
  'X-Requested-With',
  'X-Webhook-Signature',
  'X-Webhook-Timestamp',
] as const;

export const EXPOSED_CORS_HEADERS = [
  'Content-Length',
  'Content-Type',
  'X-Request-Id',
] as const;

export function parseExtraAllowedOrigins(rawValue: string | undefined): string[] {
  if (!rawValue) return [];
  const valid: string[] = [];
  for (const part of rawValue.split(',')) {
    const trimmed = part.trim().replace(/^['"]|['"]$/g, '').trim();
    if (!trimmed || trimmed.includes('*')) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') continue;
      if (
        parsed.pathname !== '/' ||
        parsed.search ||
        parsed.hash ||
        parsed.username ||
        parsed.password
      ) {
        continue;
      }
      if (parsed.origin && parsed.origin !== 'null' && !parsed.origin.includes('*')) {
        valid.push(parsed.origin);
      }
    } catch {
      // Ignore malformed extra origins
    }
  }
  return valid;
}

export function buildAllowedCorsOriginSet(options: {
  isProd: boolean;
  extraOriginsEnv?: string;
  serviceOriginEnv?: string;
}): Set<string> {
  const allowed = new Set<string>(PRODUCTION_ALLOWED_ORIGINS);
  for (const extra of parseExtraAllowedOrigins(options.extraOriginsEnv)) {
    allowed.add(extra);
  }
  for (const serviceOrigin of parseExtraAllowedOrigins(options.serviceOriginEnv)) {
    allowed.add(serviceOrigin);
  }
  if (!options.isProd) {
    for (const devOrigin of DEV_LOCAL_ALLOWED_ORIGINS) {
      allowed.add(devOrigin);
    }
  }
  return allowed;
}

export function resolveAllowedCorsOrigin(
  originHeader: string | string[] | undefined,
  allowedOrigins: ReadonlySet<string>
): string | null {
  if (typeof originHeader !== 'string') {
    return null;
  }
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed === 'null' || trimmed.includes('*') || trimmed.endsWith('/')) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    const isAllowedExact = allowedOrigins.has(parsed.origin);
    const isCloudPreview =
      hostname.endsWith('.run.app') ||
      hostname.endsWith('.aistudio.google.com');

    if (!isAllowedExact && !isCloudPreview) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function createCorsMiddleware(options: {
  isProd: boolean;
  extraOriginsEnv?: string;
  serviceOriginEnv?: string;
}) {
  const allowedOrigins = buildAllowedCorsOriginSet(options);
  const allowMethodsHeader = ALLOWED_CORS_METHODS.join(', ');
  const allowHeadersHeader = ALLOWED_CORS_HEADERS.join(', ');
  const exposeHeadersHeader = EXPOSED_CORS_HEADERS.join(', ');

  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader(
      'Vary',
      'Origin, Access-Control-Request-Method, Access-Control-Request-Headers'
    );

    const rawOrigin = req.headers.origin;
    if (rawOrigin === undefined) {
      next();
      return;
    }

    const matchedOrigin = resolveAllowedCorsOrigin(rawOrigin, allowedOrigins);
    if (!matchedOrigin || matchedOrigin === '*') {
      res.status(403).json({
        error: 'Origin not allowed by CORS policy.',
      });
      return;
    }

    // Never emit wildcard '*' alongside credentials; reflect only exact allowlisted origin.
    res.setHeader('Access-Control-Allow-Origin', matchedOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', allowMethodsHeader);
    res.setHeader('Access-Control-Allow-Headers', allowHeadersHeader);
    res.setHeader('Access-Control-Expose-Headers', exposeHeadersHeader);
    res.setHeader('Access-Control-Max-Age', '600');

    if (req.method === 'OPTIONS') {
      const requestedMethodHeader = req.headers['access-control-request-method'];
      if (typeof requestedMethodHeader === 'string' && requestedMethodHeader.trim()) {
        const normalizedRequestedMethod = requestedMethodHeader.trim().toUpperCase();
        if (!ALLOWED_CORS_METHOD_SET.has(normalizedRequestedMethod)) {
          res.status(405).json({
            error: 'HTTP method not allowed by CORS policy.',
          });
          return;
        }
      }
      res.status(204).end();
      return;
    }

    next();
  };
}
