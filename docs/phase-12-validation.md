# DevArena — Phase 12 Validation Report (Security Hardening, Live Sandbox & Observability)

## Scope

- **API Security Hardening (`apps/api`)**:
  - Defense-in-depth HTTP security headers (`createSecurityHeadersMiddleware`): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-site`, API-only `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cache-Control: no-store` on auth/admin/personal endpoints, and production HSTS.
  - Concrete zero-dependency Redis RESP2 sliding-window rate-limit backend (`RedisRespRateLimitBackend` + `DistributedRateLimitStore` with fail-closed default) wired into `createApp` startup whenever `REDIS_URL` is configured, plus global `/api/v1/*` rate limiting driven by `API_GLOBAL_RATE_LIMIT_MAX`.
  - Structured security audit logging (`StructuredSecurityAuditLogger`) for admin mutations and `403` access denials.
- **API Observability (`apps/api`)**:
  - Redacting structured JSON logger (`createApiLogger`, `redactApiLogFields`) stripping passwords, tokens, cookies, auth headers, and user source code.
  - Low-cardinality Prometheus metrics registry (`ApiMetricsRegistry`, `normalizeRouteGroup`) exposed at `GET /metrics` with timing-safe bearer token auth (`METRICS_AUTH_TOKEN`) and fail-closed `403` in production when unconfigured.
- **Live Hardened Container Sandbox & Worker Observability (`apps/judge-worker`)**:
  - `DockerHardenedSandboxExecutor` + `buildDockerRunArgs` enforcing non-root `65534:65534`, `--network=none`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges:true`, pinned seccomp profile (`infra/judge/seccomp-profile.json`), bounded `tmpfs` `/work`, PID/memory/swap/CPU/nofile limits, `shell: false`, output-byte capping, OOM detection (`exitCode === 137`), and fail-closed `SANDBOX_UNAVAILABLE` fallback.
  - Explicit allowlisted Docker CLI environment (`buildMinimalDockerCliEnv`) passed to `spawn(..., { shell: false, env })` so host worker credentials (`DATABASE_URL`, `SESSION_SECRET`, `AWS_*`, `SQS_*`, `METRICS_AUTH_TOKEN`, `REDIS_URL`) are never inherited by child processes.
  - Deduplicated, awaited container force-removal (`docker rm -f <containerName>`) on BOTH wall-clock timeout and stdout/stderr output-limit exceeded so no orphan container can remain running in `dockerd`.
  - `createSandboxExecutor` factory driven by `SANDBOX_MODE`.
  - `WorkerMetricsRegistry` + `createWorkerHealthServer` serving `/health`, `/ready` (lifecycle + sandbox availability), and bearer-protected `/metrics` on `WORKER_HEALTH_PORT`.
- **Web Security Headers (`apps/web`)**:
  - `buildWebSecurityHeaders` wired into `apps/web/next.config.ts` (`headers()`) with CSP supporting Monaco Editor workers and HTTPS avatars, plus production HSTS.

## Local Validation Commands (Windows)

```powershell
Remove-Item -Recurse -Force apps\web\.next -ErrorAction SilentlyContinue
pnpm install --frozen-lockfile
pnpm validate:foundation
pnpm format
pnpm format:check
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
