import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  DistributedRateLimitStore,
  encodeRespCommand,
  parseRedisUrl,
  parseRespValue,
  RedisRespRateLimitBackend,
  type DistributedRateLimitBackendPort,
  type RedisCommandExecutorPort,
  type RespValue,
} from '../src/middleware/index.js';
import {
  ApiMetricsRegistry,
  createApiLogger,
  normalizeRouteGroup,
  redactApiLogFields,
  type StructuredApiLogEntry,
} from '../src/observability/index.js';

describe('Phase 12 — API Security Hardening & Observability', () => {
  it('applies defense-in-depth security headers and HSTS in production', async () => {
    const devApp = createApp({
      config: { NODE_ENV: 'test' },
    });
    const devRes = await devApp.request('/health');
    expect(devRes.status).toBe(200);
    expect(devRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(devRes.headers.get('x-frame-options')).toBe('DENY');
    expect(devRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(devRes.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(devRes.headers.get('cross-origin-resource-policy')).toBe('same-site');
    expect(devRes.headers.get('strict-transport-security')).toBeNull();

    const prodApp = createApp({
      config: {
        NODE_ENV: 'production',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
      },
    });
    const prodRes = await prodApp.request('/health');
    expect(prodRes.status).toBe(200);
    expect(prodRes.headers.get('strict-transport-security')).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('sets Cache-Control: no-store on sensitive auth and admin routes', async () => {
    const app = createApp({
      config: { NODE_ENV: 'test' },
    });

    const authRes = await app.request('/api/v1/auth/me');
    expect(authRes.headers.get('cache-control')).toBe('no-store');

    const adminRes = await app.request('/api/v1/admin/session');
    expect(adminRes.headers.get('cache-control')).toBe('no-store');
  });

  it('serves Prometheus metrics and enforces bearer-token / production fail-closed protection', async () => {
    const metricsRegistry = new ApiMetricsRegistry();
    const devApp = createApp({
      config: { NODE_ENV: 'test' },
      metricsRegistry,
    });

    await devApp.request('/health');
    const metricsRes = await devApp.request('/metrics');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.headers.get('content-type')).toContain('text/plain');
    const body = await metricsRes.text();
    expect(body).toContain('devarena_api_http_requests_total');
    expect(body).toContain('route="/health"');

    // Production without token fails closed (403)
    const prodNoTokenApp = createApp({
      config: {
        NODE_ENV: 'production',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
        METRICS_AUTH_TOKEN: undefined,
      },
    });
    const prodBlocked = await prodNoTokenApp.request('/metrics');
    expect(prodBlocked.status).toBe(403);

    // Configured token requires exact Bearer match
    const tokenApp = createApp({
      config: {
        NODE_ENV: 'production',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
        METRICS_AUTH_TOKEN: 'super-secret-metrics-token-12345',
      },
    });
    const missingToken = await tokenApp.request('/metrics');
    expect(missingToken.status).toBe(401);

    const wrongToken = await tokenApp.request('/metrics', {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    expect(wrongToken.status).toBe(401);

    const validToken = await tokenApp.request('/metrics', {
      headers: { Authorization: 'Bearer super-secret-metrics-token-12345' },
    });
    expect(validToken.status).toBe(200);
  });

  it('redacts secrets and user source code in structured API logs', () => {
    const entries: StructuredApiLogEntry[] = [];
    const logger = createApiLogger((entry) => entries.push(entry));

    logger.info('auth.attempt', {
      userId: 'user-123',
      password: 'plain-password',
      sessionToken: 'raw-session-token',
      sourceCode: 'int main() { return 0; }',
      nested: {
        authorization: 'Bearer abc',
        safe: 'ok',
      },
    });

    expect(entries).toHaveLength(1);
    const fields = entries[0]?.fields;
    expect(fields?.userId).toBe('user-123');
    expect(fields?.password).toBe('[REDACTED]');
    expect(fields?.sessionToken).toBe('[REDACTED]');
    expect(fields?.sourceCode).toBe('[REDACTED]');
    expect((fields?.nested as Record<string, unknown>)?.authorization).toBe('[REDACTED]');
    expect((fields?.nested as Record<string, unknown>)?.safe).toBe('ok');

    const redacted = redactApiLogFields({ cookie: 'devarena_session=xyz' });
    expect(redacted.cookie).toBe('[REDACTED]');
  });

  it('normalizes route groups to prevent high-cardinality metric explosion', () => {
    expect(normalizeRouteGroup('/health')).toBe('/health');
    expect(normalizeRouteGroup('/api/v1/problems/two-sum-indices')).toBe('/api/v1/problems');
    expect(normalizeRouteGroup('/api/v1/admin/contests/12345/finalize')).toBe(
      '/api/v1/admin/contests',
    );
    expect(normalizeRouteGroup('/unknown/path/123')).toBe('/other');
  });

  it('enforces fail-closed and fail-open policies in DistributedRateLimitStore', async () => {
    const failingBackend: DistributedRateLimitBackendPort = {
      async consumeWindow() {
        throw new Error('Redis connection refused');
      },
    };

    const failClosedStore = new DistributedRateLimitStore({
      backend: failingBackend,
      failClosed: true,
    });
    const blocked = await failClosedStore.consume('auth:ip:1.2.3.4', 5, 60_000, 1_000_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    const failOpenStore = new DistributedRateLimitStore({
      backend: failingBackend,
      failClosed: false,
    });
    const allowed = await failOpenStore.consume('public:ip:1.2.3.4', 100, 60_000, 1_000_000);
    expect(allowed.allowed).toBe(true);
  });

  it('parses Redis URLs, encodes/parses RESP2 frames, and runs sliding-window queries in RedisRespRateLimitBackend', async () => {
    const parsed = parseRedisUrl('rediss://default:s3cr3t@redis.internal:6380/2');
    expect(parsed).toEqual({
      host: 'redis.internal',
      port: 6380,
      useTls: true,
      username: 'default',
      password: 's3cr3t',
      db: 2,
    });

    expect(encodeRespCommand(['PING'])).toBe('*1\r\n$4\r\nPING\r\n');
    const respParsed = parseRespValue(Buffer.from('*2\r\n:3\r\n$2\r\nOK\r\n', 'utf8'));
    expect(respParsed?.value).toEqual([3, 'OK']);

    let storedCount = 0;
    const mockExecutor: RedisCommandExecutorPort = {
      async executePipeline(commands) {
        const isCheck = commands.some((c) => c[0] === 'ZCARD');
        if (isCheck) {
          const execPayload: RespValue = [0, storedCount, ['member-1', '1000000']];
          return ['OK', 'QUEUED', 'QUEUED', 'QUEUED', execPayload];
        }
        storedCount += 1;
        return ['OK', 'QUEUED', 'QUEUED', [1, 1]];
      },
    };

    const backend = new RedisRespRateLimitBackend({ executor: mockExecutor });
    const first = await backend.consumeWindow('api:global:ip:1.2.3.4', 2, 60_000, 1_000_000);
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(1);

    const second = await backend.consumeWindow('api:global:ip:1.2.3.4', 2, 60_000, 1_000_500);
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);

    const third = await backend.consumeWindow('api:global:ip:1.2.3.4', 2, 60_000, 1_001_000);
    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('wires REDIS_URL and API_GLOBAL_RATE_LIMIT_MAX into createApp startup', async () => {
    // 1. Global rate limit enforcement on /api/v1/*
    const limitedApp = createApp({
      config: {
        NODE_ENV: 'test',
        API_GLOBAL_RATE_LIMIT_MAX: 10,
      },
    });
    for (let i = 0; i < 10; i += 1) {
      const res = await limitedApp.request('/api/v1/auth/me');
      expect(res.status).not.toBe(429);
    }
    const eleventh = await limitedApp.request('/api/v1/auth/me');
    expect(eleventh.status).toBe(429);

    // 2. When REDIS_URL is configured and unreachable, createApp uses DistributedRateLimitStore (fail-closed -> 429)
    const redisWiredApp = createApp({
      config: {
        NODE_ENV: 'test',
        REDIS_URL: 'redis://127.0.0.1:1',
      },
    });
    const blockedRes = await redisWiredApp.request('/api/v1/auth/me');
    expect(blockedRes.status).toBe(429);
  });
});
