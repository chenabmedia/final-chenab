export class ApiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiConfigurationError';
  }
}

export type ApiBaseUrlResolution =
  | { ok: true; mode: 'relative'; baseUrl: '' }
  | { ok: true; mode: 'absolute'; baseUrl: string }
  | { ok: false; error: string };

const PLACEHOLDER_API_URL_PATTERNS = [
  /^your[_-]/i,
  /^replace[_-]/i,
  /^placeholder/i,
  /^my[_-]/i,
  /^<.*>$/,
];

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

export function resolveApiBaseUrl(options?: {
  apiBaseUrl?: unknown;
  isDev?: boolean;
}): ApiBaseUrlResolution {
  const hasImportMetaEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env);
  const isDev = options?.isDev ?? Boolean(hasImportMetaEnv && import.meta.env.DEV);

  // Preserve relative /api/* routing in local development (Vite middleware / local Express on port 3000).
  if (isDev) {
    return { ok: true, mode: 'relative', baseUrl: '' };
  }

  const rawValue =
    options && 'apiBaseUrl' in options
      ? options.apiBaseUrl
      : hasImportMetaEnv
        ? import.meta.env.VITE_API_BASE_URL
        : undefined;

  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!trimmed) {
    return {
      ok: false,
      error:
        'Admin backend API URL is not configured for production. Set VITE_API_BASE_URL to your separately hosted Express API origin (for example, https://api.chenabmedia.in) before building.',
    };
  }

  if (/\s/.test(trimmed) || PLACEHOLDER_API_URL_PATTERNS.some((re) => re.test(trimmed))) {
    return {
      ok: false,
      error:
        'VITE_API_BASE_URL is invalid. Provide a valid https:// origin for the Express API backend without whitespace or placeholder text.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error:
        'VITE_API_BASE_URL must be an absolute URL (for example, https://api.chenabmedia.in). Relative "/api" paths are disabled in production.',
    };
  }

  const allowHttp = isLoopbackHostname(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    return {
      ok: false,
      error:
        'VITE_API_BASE_URL must use https:// in production (http:// is permitted only for localhost/127.0.0.1).',
    };
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return {
      ok: false,
      error:
        'VITE_API_BASE_URL must not include credentials, query parameters, or URL fragments.',
    };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return {
    ok: true,
    mode: 'absolute',
    baseUrl: `${parsed.origin}${normalizedPath}`,
  };
}

function normalizeApiPath(apiPath: string): string {
  const trimmed = apiPath.trim();
  const prefixed = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (prefixed !== '/api' && !prefixed.startsWith('/api/')) {
    throw new ApiConfigurationError(`Invalid API endpoint path "${apiPath}". Expected "/api/...".`);
  }
  return prefixed;
}

export function resolveApiUrl(
  apiPath: string,
  options?: { apiBaseUrl?: unknown; isDev?: boolean }
): string {
  const normalizedPath = normalizeApiPath(apiPath);
  const resolved = resolveApiBaseUrl(options);
  if (!resolved.ok) {
    throw new ApiConfigurationError(resolved.error);
  }
  return `${resolved.baseUrl}${normalizedPath}`;
}

export function tryResolveApiUrl(
  apiPath: string,
  options?: { apiBaseUrl?: unknown; isDev?: boolean }
): string | null {
  const resolved = resolveApiBaseUrl(options);
  if (!resolved.ok) {
    return null;
  }
  return `${resolved.baseUrl}${normalizeApiPath(apiPath)}`;
}

export function getAdminBackendConfigError(options?: {
  apiBaseUrl?: unknown;
  isDev?: boolean;
}): string | null {
  const resolved = resolveApiBaseUrl(options);
  return resolved.ok ? null : resolved.error;
}
