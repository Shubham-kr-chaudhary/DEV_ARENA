import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { WorkerMetricsRegistry } from '../observability/worker-metrics.js';
import type { SandboxAvailabilityResult } from '../sandbox/sandbox.port.js';

export interface WorkerHealthProbeState {
  readonly service: 'judge-worker';
  readonly status: 'ok' | 'shutting_down';
  readonly ready: boolean;
  readonly queueConfigured: boolean;
}

export interface WorkerHealthServerOptions {
  readonly getHealthState: () => WorkerHealthProbeState;
  readonly checkSandboxAvailability: () => Promise<SandboxAvailabilityResult>;
  readonly metricsRegistry: WorkerMetricsRegistry;
  readonly isProduction: boolean;
  readonly metricsAuthToken?: string | undefined;
}

function constantTimeTokenMatch(expected: string, actual: string): boolean {
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  const actualDigest = createHash('sha256').update(actual, 'utf8').digest();
  return timingSafeEqual(expectedDigest, actualDigest);
}

function writeJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

/**
 * Lightweight HTTP probe & Prometheus metrics server for `apps/judge-worker`.
 * Serves `/health`, `/ready`, and `/metrics` on `WORKER_HEALTH_PORT`.
 */
export function createWorkerHealthServer(options: WorkerHealthServerOptions): Server {
  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    const path = (req.url ?? '/').split('?')[0] ?? '/';

    if (method !== 'GET') {
      writeJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    if (path === '/health') {
      const state = options.getHealthState();
      writeJson(res, state.status === 'ok' ? 200 : 503, state);
      return;
    }

    if (path === '/ready') {
      const state = options.getHealthState();
      const sandbox = await options.checkSandboxAvailability();
      const ready = state.ready && sandbox.available;
      writeJson(res, ready ? 200 : 503, {
        service: 'judge-worker',
        status: ready ? 'ready' : 'not_ready',
        checks: {
          lifecycle: state.ready ? 'up' : 'shutting_down',
          sandbox: sandbox.available ? 'up' : 'down',
          sandboxMode: sandbox.mode,
          queueConfigured: state.queueConfigured,
        },
      });
      return;
    }

    if (path === '/metrics') {
      const configuredToken = options.metricsAuthToken;
      if (configuredToken) {
        const authHeader = req.headers.authorization ?? '';
        const prefix = 'Bearer ';
        const provided = authHeader.startsWith(prefix) ? authHeader.slice(prefix.length) : '';
        if (!provided || !constantTimeTokenMatch(configuredToken, provided)) {
          writeJson(res, 401, { error: 'UNAUTHORIZED' });
          return;
        }
      } else if (options.isProduction) {
        writeJson(res, 403, { error: 'FORBIDDEN' });
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(options.metricsRegistry.toPrometheusText());
      return;
    }

    writeJson(res, 404, { error: 'NOT_FOUND' });
  };

  return createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        writeJson(res, 500, { error: 'INTERNAL_ERROR' });
      }
    });
  });
}
