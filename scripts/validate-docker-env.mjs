const PLACEHOLDER_PATTERNS = [
  /^your[_-]/i,
  /^replace[_-]/i,
  /^placeholder/i,
  /^remixed-/i,
  /^my[_-]/i,
  /^example/i,
  /^<.*>$/,
];

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ ok: boolean; errors: string[] }}
 */
export function validateDockerBuildEnv(env = {}) {
  const errors = [];

  const apiKey = typeof env.VITE_FIREBASE_API_KEY === 'string' ? env.VITE_FIREBASE_API_KEY.trim() : '';
  if (!apiKey) {
    errors.push(
      'Missing required build argument VITE_FIREBASE_API_KEY. Supply --build-arg VITE_FIREBASE_API_KEY=<value> without hardcoding it.'
    );
  } else if (/\s/.test(apiKey) || PLACEHOLDER_PATTERNS.some((re) => re.test(apiKey))) {
    errors.push(
      'Invalid build argument VITE_FIREBASE_API_KEY. Provide a valid non-placeholder key without whitespace.'
    );
  }

  const rawApiBaseUrl =
    typeof env.VITE_API_BASE_URL === 'string' ? env.VITE_API_BASE_URL.trim() : '';
  if (rawApiBaseUrl) {
    if (/\s/.test(rawApiBaseUrl) || PLACEHOLDER_PATTERNS.some((re) => re.test(rawApiBaseUrl))) {
      errors.push('Invalid build argument VITE_API_BASE_URL: placeholder or whitespace detected.');
    } else {
      try {
        const parsed = new URL(rawApiBaseUrl);
        const isLoopback =
          parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1';
        if (parsed.protocol !== 'https:' && !(isLoopback && parsed.protocol === 'http:')) {
          errors.push('Invalid build argument VITE_API_BASE_URL: must use https:// in production.');
        }
      } catch {
        errors.push('Invalid build argument VITE_API_BASE_URL: must be an absolute URL.');
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

const isMain =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (isMain) {
  const result = validateDockerBuildEnv(process.env);
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(`Docker build configuration error: ${err}`);
    }
    process.exit(1);
  }
}
