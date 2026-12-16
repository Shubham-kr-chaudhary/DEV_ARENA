export type LogLevel = 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly service: 'judge-worker';
  readonly event: string;
  readonly correlationId?: string | undefined;
  readonly submissionId?: string | undefined;
  readonly jobId?: string | undefined;
  readonly details?: Readonly<Record<string, unknown>> | undefined;
}

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|cookie|database_url|credential|apikey|api_key|private|sourcecode|source_code|expectedoutput|expected_output|hidden|stdin|input/i;

/**
 * Strips control characters (`\r`, `\n`, ANSI/C0 controls) to prevent log injection.
 */
export function sanitizeLogString(value: string, maxLength = 512): string {
  const collapsed = value.replace(/[\r\n\t]+/g, ' ');
  let cleaned = '';
  for (let i = 0; i < collapsed.length; i += 1) {
    const code = collapsed.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += collapsed[i];
    }
  }
  cleaned = cleaned.trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLength)}...[truncated]`;
}

export function redactSensitiveFields(
  input: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [rawKey, value] of Object.entries(input)) {
    const key = sanitizeLogString(rawKey, 64);
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
      continue;
    }

    if (typeof value === 'string') {
      sanitized[key] = sanitizeLogString(value);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      sanitized[key] = value;
    } else if (Array.isArray(value)) {
      sanitized[key] = value
        .slice(0, 20)
        .map((item) =>
          typeof item === 'string'
            ? sanitizeLogString(item, 128)
            : typeof item === 'number' || typeof item === 'boolean'
              ? item
              : '[OBJECT]',
        );
    } else if (typeof value === 'object') {
      sanitized[key] = redactSensitiveFields(value as Record<string, unknown>);
    }
  }
  return sanitized;
}

export interface JudgeLogger {
  log(
    level: LogLevel,
    event: string,
    context?: {
      readonly correlationId?: string | undefined;
      readonly submissionId?: string | undefined;
      readonly jobId?: string | undefined;
      readonly details?: Readonly<Record<string, unknown>> | undefined;
    },
  ): StructuredLogEntry;
}

export function createJudgeLogger(
  sink: (serializedJson: string) => void = (line) => {
    console.log(line);
  },
): JudgeLogger {
  return {
    log(level, event, context) {
      const entry: StructuredLogEntry = {
        timestamp: new Date().toISOString(),
        level,
        service: 'judge-worker',
        event: sanitizeLogString(event, 120),
        ...(context?.correlationId
          ? { correlationId: sanitizeLogString(context.correlationId, 128) }
          : {}),
        ...(context?.submissionId
          ? { submissionId: sanitizeLogString(context.submissionId, 64) }
          : {}),
        ...(context?.jobId ? { jobId: sanitizeLogString(context.jobId, 128) } : {}),
        ...(context?.details ? { details: redactSensitiveFields(context.details) } : {}),
      };
      sink(JSON.stringify(entry));
      return entry;
    },
  };
}
