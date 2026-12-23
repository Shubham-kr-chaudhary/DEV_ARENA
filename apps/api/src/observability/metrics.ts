export interface HttpMetricObservation {
  readonly method: string;
  readonly routeGroup: string;
  readonly statusCode: number;
  readonly durationMs: number;
}

export interface ApiMetricsSnapshot {
  readonly totalRequests: number;
  readonly requestsByKey: Readonly<Record<string, number>>;
  readonly rateLimitRejectionsByNamespace: Readonly<Record<string, number>>;
  readonly adminAuditEventsByOutcome: Readonly<Record<string, number>>;
  readonly requestDurationMsSum: number;
  readonly requestDurationMsMax: number;
}

function escapePrometheusLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

/**
 * Normalizes a request path into a low-cardinality route group so high-cardinality
 * IDs/slugs never cause unbounded metric memory growth.
 */
export function normalizeRouteGroup(path: string): string {
  if (path === '/health' || path === '/ready' || path === '/metrics') {
    return path;
  }
  const segments = path.split('/').filter(Boolean);
  if (segments.length >= 3 && segments[0] === 'api' && segments[1] === 'v1') {
    const resource = segments[2] ?? 'unknown';
    if (resource === 'admin' && segments[3]) {
      return `/api/v1/admin/${segments[3]}`;
    }
    return `/api/v1/${resource}`;
  }
  return '/other';
}

export class ApiMetricsRegistry {
  private totalRequests = 0;
  private requestDurationMsSum = 0;
  private requestDurationMsMax = 0;
  private readonly requestsByKey = new Map<string, number>();
  private readonly rateLimitRejections = new Map<string, number>();
  private readonly adminAuditEvents = new Map<string, number>();

  public recordHttpRequest(observation: HttpMetricObservation): void {
    const statusClass = `${Math.floor(observation.statusCode / 100)}xx`;
    const key = `${observation.method.toUpperCase()}|${observation.routeGroup}|${statusClass}`;
    this.totalRequests += 1;
    this.requestsByKey.set(key, (this.requestsByKey.get(key) ?? 0) + 1);

    const safeDuration = Number.isFinite(observation.durationMs)
      ? Math.max(0, observation.durationMs)
      : 0;
    this.requestDurationMsSum += safeDuration;
    if (safeDuration > this.requestDurationMsMax) {
      this.requestDurationMsMax = safeDuration;
    }
  }

  public recordRateLimitRejection(namespace: string): void {
    this.rateLimitRejections.set(namespace, (this.rateLimitRejections.get(namespace) ?? 0) + 1);
  }

  public recordAdminAuditEvent(outcome: string): void {
    this.adminAuditEvents.set(outcome, (this.adminAuditEvents.get(outcome) ?? 0) + 1);
  }

  public getSnapshot(): ApiMetricsSnapshot {
    return {
      totalRequests: this.totalRequests,
      requestsByKey: Object.fromEntries(this.requestsByKey.entries()),
      rateLimitRejectionsByNamespace: Object.fromEntries(this.rateLimitRejections.entries()),
      adminAuditEventsByOutcome: Object.fromEntries(this.adminAuditEvents.entries()),
      requestDurationMsSum: this.requestDurationMsSum,
      requestDurationMsMax: this.requestDurationMsMax,
    };
  }

  public toPrometheusText(): string {
    const lines: string[] = [
      '# HELP devarena_api_http_requests_total Total HTTP requests handled by DevArena API.',
      '# TYPE devarena_api_http_requests_total counter',
    ];

    for (const [compositeKey, count] of [...this.requestsByKey.entries()].sort()) {
      const [method = 'GET', routeGroup = '/other', statusClass = '2xx'] = compositeKey.split('|');
      lines.push(
        `devarena_api_http_requests_total{method="${escapePrometheusLabelValue(method)}",route="${escapePrometheusLabelValue(routeGroup)}",status_class="${escapePrometheusLabelValue(statusClass)}"} ${count}`,
      );
    }

    lines.push(
      '# HELP devarena_api_http_request_duration_ms_sum Cumulative HTTP request duration in milliseconds.',
      '# TYPE devarena_api_http_request_duration_ms_sum counter',
      `devarena_api_http_request_duration_ms_sum ${this.requestDurationMsSum.toFixed(2)}`,
      '# HELP devarena_api_http_request_duration_ms_max Maximum observed HTTP request duration in milliseconds.',
      '# TYPE devarena_api_http_request_duration_ms_max gauge',
      `devarena_api_http_request_duration_ms_max ${this.requestDurationMsMax.toFixed(2)}`,
      '# HELP devarena_api_rate_limit_rejections_total Total rate-limit rejections by namespace.',
      '# TYPE devarena_api_rate_limit_rejections_total counter',
    );

    for (const [namespace, count] of [...this.rateLimitRejections.entries()].sort()) {
      lines.push(
        `devarena_api_rate_limit_rejections_total{namespace="${escapePrometheusLabelValue(namespace)}"} ${count}`,
      );
    }

    lines.push(
      '# HELP devarena_api_admin_audit_events_total Total admin audit events by outcome.',
      '# TYPE devarena_api_admin_audit_events_total counter',
    );

    for (const [outcome, count] of [...this.adminAuditEvents.entries()].sort()) {
      lines.push(
        `devarena_api_admin_audit_events_total{outcome="${escapePrometheusLabelValue(outcome)}"} ${count}`,
      );
    }

    return `${lines.join('\n')}\n`;
  }
}
