import type { ApiLogger } from './logger.js';

export type SecurityAuditCategory = 'ADMIN_MUTATION' | 'AUTH_SECURITY' | 'ACCESS_DENIED';

export interface SecurityAuditEvent {
  readonly category: SecurityAuditCategory;
  readonly action: string;
  readonly actorUserId: string | null;
  readonly actorRole: string | null;
  readonly requestId: string | undefined;
  readonly clientIp: string;
  readonly method: string;
  readonly path: string;
  readonly statusCode: number;
  readonly timestamp: string;
}

export interface SecurityAuditLoggerPort {
  record(event: Omit<SecurityAuditEvent, 'timestamp'>): void;
}

export class StructuredSecurityAuditLogger implements SecurityAuditLoggerPort {
  private readonly logger: ApiLogger;
  private readonly nowFn: () => Date;
  private readonly onEvent?: ((event: SecurityAuditEvent) => void) | undefined;

  public constructor(options: {
    readonly logger: ApiLogger;
    readonly nowFn?: (() => Date) | undefined;
    readonly onEvent?: ((event: SecurityAuditEvent) => void) | undefined;
  }) {
    this.logger = options.logger;
    this.nowFn = options.nowFn ?? (() => new Date());
    this.onEvent = options.onEvent;
  }

  public record(event: Omit<SecurityAuditEvent, 'timestamp'>): void {
    const fullEvent: SecurityAuditEvent = {
      ...event,
      timestamp: this.nowFn().toISOString(),
    };

    if (this.onEvent) {
      this.onEvent(fullEvent);
    }

    const level = fullEvent.statusCode >= 400 ? 'warn' : 'info';
    this.logger[level]('security.audit', {
      category: fullEvent.category,
      action: fullEvent.action,
      actorUserId: fullEvent.actorUserId,
      actorRole: fullEvent.actorRole,
      requestId: fullEvent.requestId ?? null,
      clientIp: fullEvent.clientIp,
      method: fullEvent.method,
      path: fullEvent.path,
      statusCode: fullEvent.statusCode,
    });
  }
}
