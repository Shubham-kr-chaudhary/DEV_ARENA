import { describe, expect, it } from 'vitest';
import { buildWebSecurityHeaders } from '../lib/security-headers';

describe('Phase 12 — Web Security Headers', () => {
  it('returns core security headers and CSP with Monaco worker and API connect support', () => {
    const headers = buildWebSecurityHeaders({
      isProduction: false,
      apiBaseUrl: 'https://api.devarena.example',
    });

    const byKey = new Map(headers.map((entry) => [entry.key, entry.value]));
    expect(byKey.get('X-Content-Type-Options')).toBe('nosniff');
    expect(byKey.get('X-Frame-Options')).toBe('DENY');
    expect(byKey.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(byKey.get('Strict-Transport-Security')).toBeUndefined();

    const csp = byKey.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("connect-src 'self' https://api.devarena.example");
  });

  it('adds Strict-Transport-Security in production mode', () => {
    const headers = buildWebSecurityHeaders({
      isProduction: true,
      apiBaseUrl: 'https://api.devarena.example',
    });

    const hsts = headers.find((entry) => entry.key === 'Strict-Transport-Security');
    expect(hsts?.value).toBe('max-age=31536000; includeSubDomains');
  });
});
