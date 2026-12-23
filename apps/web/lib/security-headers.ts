export interface WebSecurityHeaderEntry {
  readonly key: string;
  readonly value: string;
}

export interface WebSecurityHeaderOptions {
  readonly isProduction: boolean;
  readonly apiBaseUrl?: string | undefined;
}

function extractOrigin(url: string | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Builds defense-in-depth HTTP security headers for the Next.js web application.
 *
 * Keeps Monaco Editor workers (`worker-src 'self' blob:`) and public HTTPS profile
 * avatars (`img-src 'self' https: data:`) functional while locking down framing,
 * object embeds, and base-URI hijacking.
 */
export function buildWebSecurityHeaders(
  options: WebSecurityHeaderOptions,
): WebSecurityHeaderEntry[] {
  const apiOrigin = extractOrigin(options.apiBaseUrl ?? 'http://localhost:4000');
  const connectSources = ["'self'", ...(apiOrigin ? [apiOrigin] : [])];

  const cspDirectives = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    `connect-src ${connectSources.join(' ')}`,
  ];

  const headers: WebSecurityHeaderEntry[] = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Content-Security-Policy', value: cspDirectives.join('; ') },
  ];

  if (options.isProduction) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    });
  }

  return headers;
}
