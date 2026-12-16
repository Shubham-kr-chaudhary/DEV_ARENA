import { ApiHttpError } from '../errors/http-error.js';

export interface AvatarStoragePort {
  /**
   * Validates and normalizes an avatar reference without performing any
   * server-side network fetch against user-supplied URLs.
   */
  validateAndNormalizeAvatarUrl(rawUrl: string | null | undefined): string | null;
}

const MAX_AVATAR_URL_LENGTH = 2048;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv6 private/link-local ranges (fc00::/7, fe80::/10)
  if (host.includes(':')) {
    if (
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
    return false;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4Match) {
    return false;
  }

  const a = Number(ipv4Match[1]);
  const b = Number(ipv4Match[2]);
  if (a === 10 || a === 127 || a === 0) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  return false;
}

/**
 * Default avatar storage adapter for Phase 9.
 * Accepts only syntactically valid public HTTPS URLs (never fetches them server-side),
 * while preserving the `AvatarStoragePort` boundary for future controlled S3 uploads.
 */
export class ValidatedHttpsAvatarUrlAdapter implements AvatarStoragePort {
  private readonly allowedHosts: ReadonlySet<string> | null;

  public constructor(allowedHostsCsv?: string | undefined) {
    const hosts = (allowedHostsCsv ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.length > 0);
    this.allowedHosts = hosts.length > 0 ? new Set(hosts) : null;
  }

  public validateAndNormalizeAvatarUrl(rawUrl: string | null | undefined): string | null {
    if (rawUrl === null || rawUrl === undefined) {
      return null;
    }

    const trimmed = rawUrl.trim();
    if (trimmed.length === 0) {
      return null;
    }

    if (trimmed.length > MAX_AVATAR_URL_LENGTH) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        `Avatar URL must be at most ${MAX_AVATAR_URL_LENGTH} characters.`,
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Avatar URL must be a valid HTTPS URL.');
    }

    if (parsed.protocol !== 'https:') {
      throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Avatar URL must use the https:// scheme.');
    }

    if (parsed.username.length > 0 || parsed.password.length > 0) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Avatar URL must not contain embedded credentials.',
      );
    }

    const hostname = parsed.hostname.toLowerCase();
    if (hostname.length === 0 || !hostname.includes('.') || isPrivateOrLoopbackHost(hostname)) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Avatar URL must point to a valid public HTTPS host.',
      );
    }

    if (this.allowedHosts && !this.allowedHosts.has(hostname)) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Avatar URL host is not in the configured allowlist.',
      );
    }

    return parsed.toString();
  }
}
