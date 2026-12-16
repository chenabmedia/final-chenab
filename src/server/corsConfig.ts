import type { NextFunction, Request, Response } from 'express';

export const PRODUCTION_ALLOWED_ORIGINS = [
  'https://chenabmedia.in',
  'https://www.chenabmedia.in',
  'https://admin.chenabmedia.in',
  'https://chenab-media-production.web.app',
  'https://chenab-media-production.firebaseapp.com',
] as const;

const DEV_LOCAL_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

export function parseExtraAllowedOrigins(rawValue: string | undefined): string[] {
  if (!rawValue) return [];
  const valid: string[] = [];
  for (const part of rawValue.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || trimmed.includes('*')) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') continue;
      if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
        continue;
      }
      valid.push(parsed.origin);
    } catch {
      // Ignore malformed extra origins
    }
  }
  return valid;
}

export function buildAllowedCorsOriginSet(options: {
  isProd: boolean;
  extraOriginsEnv?: string;
}): Set<string> {
  const allowed = new Set<string>(PRODUCTION_ALLOWED_ORIGINS);
  for (const extra of parseExtraAllowedOrigins(options.extraOriginsEnv)) {
    allowed.add(extra);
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
  if (!trimmed || trimmed === 'null' || trimmed.includes('*')) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin !== trimmed) {
      return null;
    }
    return allowedOrigins.has(parsed.origin) ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function createCorsMiddleware(options: {
  isProd: boolean;
  extraOriginsEnv?: string;
}) {
  const allowedOrigins = buildAllowedCorsOriginSet(options);

  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Vary', 'Origin');

    const rawOrigin = req.headers.origin;
    if (rawOrigin === undefined) {
      next();
      return;
    }

    const matchedOrigin = resolveAllowedCorsOrigin(rawOrigin, allowedOrigins);
    if (!matchedOrigin) {
      res.status(403).json({
        error: 'Origin not allowed by CORS policy.',
      });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', matchedOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
