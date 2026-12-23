import type { MiddlewareHandler } from 'hono';

export interface SecurityHeadersOptions {
  readonly isProduction: boolean;
}

const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), interest-cohort=()';
const SENSITIVE_NO_STORE_PREFIXES = ['/api/v1/auth', '/api/v1/admin', '/api/v1/users/me'];

/**
 * Defense-in-depth HTTP security headers middleware for the Hono API.
 *
 * - Sets strict API-only CSP (`default-src 'none'; frame-ancestors 'none'`).
 * - Prevents MIME sniffing, framing, referrer leakage, and browser feature abuse.
 * - Forces `Cache-Control: no-store` on auth, admin, and personal account endpoints.
 * - Adds HSTS (`max-age=31536000; includeSubDomains`) in production.
 */
export function createSecurityHeadersMiddleware(
  options: SecurityHeadersOptions,
): MiddlewareHandler {
  return async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', PERMISSIONS_POLICY);
    c.header('Cross-Origin-Resource-Policy', 'same-site');
    c.header('Content-Security-Policy', API_CONTENT_SECURITY_POLICY);

    if (options.isProduction) {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const path = c.req.path;
    if (SENSITIVE_NO_STORE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');
    }

    await next();
  };
}
