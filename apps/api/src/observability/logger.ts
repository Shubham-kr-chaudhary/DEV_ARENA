export type ApiLogLevel = 'info' | 'warn' | 'error';

export interface StructuredApiLogEntry {
  readonly timestamp: string;
  readonly level: ApiLogLevel;
  readonly service: 'api';
  readonly event: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface ApiLogger {
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
  error(event: string, fields?: Readonly<Record<string, unknown>>): void;
}

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|cookie|authorization|sourcecode|source_code|stdin|stdout|stderr|expectedoutput|apikey|privatekey/i;

export function sanitizeApiLogString(value: string, maxLength = 512): string {
  const cleaned = value.replace(/[\r\n\t]+/g, ' ').trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLength)}...[truncated]`;
}

export function redactApiLogFields(
  fields: Readonly<Record<string, unknown>>,
  depth = 0,
): Readonly<Record<string, unknown>> {
  if (depth > 4) {
    return { truncated: true };
  }

  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      output[key] = '[REDACTED]';
      continue;
    }

    if (typeof value === 'string') {
      output[key] = sanitizeApiLogString(value);
    } else if (Array.isArray(value)) {
      output[key] = value
        .slice(0, 20)
        .map((item) =>
          typeof item === 'string'
            ? sanitizeApiLogString(item)
            : item && typeof item === 'object'
              ? redactApiLogFields(item as Record<string, unknown>, depth + 1)
              : item,
        );
    } else if (value && typeof value === 'object') {
      output[key] = redactApiLogFields(value as Record<string, unknown>, depth + 1);
    } else {
      output[key] = value;
    }
  }

  return output;
}

export function createApiLogger(
  sink?: (entry: StructuredApiLogEntry) => void,
  nowFn: () => Date = () => new Date(),
): ApiLogger {
  const emit = (
    level: ApiLogLevel,
    event: string,
    fields: Readonly<Record<string, unknown>> = {},
  ): void => {
    const entry: StructuredApiLogEntry = {
      timestamp: nowFn().toISOString(),
      level,
      service: 'api',
      event: sanitizeApiLogString(event, 128),
      fields: redactApiLogFields(fields),
    };

    if (sink) {
      sink(entry);
      return;
    }

    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}
