import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import type {
  DistributedRateLimitBackendPort,
  RateLimitCheckResult,
} from './rate-limit.middleware.js';

export interface ParsedRedisUrl {
  readonly host: string;
  readonly port: number;
  readonly useTls: boolean;
  readonly username?: string | undefined;
  readonly password?: string | undefined;
  readonly db: number;
}

export function parseRedisUrl(redisUrl: string): ParsedRedisUrl {
  const parsed = new URL(redisUrl);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error(`Unsupported Redis protocol '${parsed.protocol}'. Expected redis: or rediss:.`);
  }
  const host = parsed.hostname;
  if (!host) {
    throw new Error('Redis URL must include a hostname.');
  }
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : 6379;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid Redis port '${parsed.port}'.`);
  }

  const dbSegment = parsed.pathname.replace(/^\//, '').trim();
  const db = dbSegment.length > 0 ? Number.parseInt(dbSegment, 10) : 0;
  if (!Number.isInteger(db) || db < 0 || db > 15) {
    throw new Error(`Invalid Redis database index '${dbSegment}'.`);
  }

  const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
  const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;

  return {
    host,
    port,
    useTls: parsed.protocol === 'rediss:',
    ...(username !== undefined ? { username } : {}),
    ...(password !== undefined ? { password } : {}),
    db,
  };
}

/**
 * Encodes a Redis command array into RESP2 wire format.
 */
export function encodeRespCommand(parts: readonly string[]): string {
  let out = `*${parts.length}\r\n`;
  for (const part of parts) {
    const byteLen = Buffer.byteLength(part, 'utf8');
    out += `$${byteLen}\r\n${part}\r\n`;
  }
  return out;
}

export type RespValue = string | number | null | RespValue[];

/**
 * Parses a single RESP2 value from a buffer starting at `offset`.
 * Returns `null` if the buffer does not yet contain a complete frame.
 */
export function parseRespValue(
  buf: Buffer,
  offset = 0,
): { readonly value: RespValue; readonly nextOffset: number } | null {
  if (offset >= buf.length) {
    return null;
  }

  const prefix = buf[offset];
  const lineEnd = buf.indexOf('\r\n', offset);
  if (lineEnd === -1) {
    return null;
  }

  const line = buf.subarray(offset + 1, lineEnd).toString('utf8');

  // Simple String (+)
  if (prefix === 43) {
    return { value: line, nextOffset: lineEnd + 2 };
  }
  // Error (-)
  if (prefix === 45) {
    throw new Error(`Redis error: ${line}`);
  }
  // Integer (:)
  if (prefix === 58) {
    const num = Number.parseInt(line, 10);
    if (!Number.isFinite(num)) {
      throw new Error(`Invalid Redis integer response: '${line}'.`);
    }
    return { value: num, nextOffset: lineEnd + 2 };
  }
  // Bulk String ($)
  if (prefix === 36) {
    const len = Number.parseInt(line, 10);
    if (len === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const bodyStart = lineEnd + 2;
    const bodyEnd = bodyStart + len;
    if (bodyEnd + 2 > buf.length) {
      return null;
    }
    return {
      value: buf.subarray(bodyStart, bodyEnd).toString('utf8'),
      nextOffset: bodyEnd + 2,
    };
  }
  // Array (*)
  if (prefix === 42) {
    const count = Number.parseInt(line, 10);
    if (count === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const items: RespValue[] = [];
    let cursor = lineEnd + 2;
    for (let i = 0; i < count; i += 1) {
      const parsedItem = parseRespValue(buf, cursor);
      if (!parsedItem) {
        return null;
      }
      items.push(parsedItem.value);
      cursor = parsedItem.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }

  throw new Error(`Unexpected RESP prefix byte: ${String(prefix)}`);
}

export interface RedisCommandExecutorPort {
  executePipeline(commands: readonly (readonly string[])[]): Promise<readonly RespValue[]>;
}

/**
 * Minimal zero-dependency TCP/TLS RESP2 command pipeline executor for Redis.
 */
export class SocketRedisCommandExecutor implements RedisCommandExecutorPort {
  private readonly target: ParsedRedisUrl;
  private readonly timeoutMs: number;

  public constructor(target: ParsedRedisUrl, timeoutMs = 1_500) {
    this.target = target;
    this.timeoutMs = timeoutMs;
  }

  public async executePipeline(
    commands: readonly (readonly string[])[],
  ): Promise<readonly RespValue[]> {
    const allCommands: Array<readonly string[]> = [];
    if (this.target.password) {
      allCommands.push(
        this.target.username
          ? ['AUTH', this.target.username, this.target.password]
          : ['AUTH', this.target.password],
      );
    }
    if (this.target.db > 0) {
      allCommands.push(['SELECT', String(this.target.db)]);
    }
    const preludeCount = allCommands.length;
    allCommands.push(...commands);

    const payload = allCommands.map((cmd) => encodeRespCommand(cmd)).join('');

    return new Promise<readonly RespValue[]>((resolve, reject) => {
      let settled = false;
      let buffer: Buffer = Buffer.alloc(0);
      const responses: RespValue[] = [];

      const socket = this.target.useTls
        ? tls.connect({
            host: this.target.host,
            port: this.target.port,
            servername: this.target.host,
          })
        : net.connect({
            host: this.target.host,
            port: this.target.port,
          });

      const fail = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        socket.destroy();
        reject(error);
      };

      socket.setTimeout(this.timeoutMs, () => {
        fail(new Error(`Redis connection timed out after ${this.timeoutMs}ms.`));
      });

      socket.on('error', (err) => fail(err));

      socket.on('connect', () => {
        socket.write(payload, 'utf8');
      });

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        try {
          let offset = 0;
          while (responses.length < allCommands.length) {
            const parsed = parseRespValue(buffer, offset);
            if (!parsed) {
              break;
            }
            responses.push(parsed.value);
            offset = parsed.nextOffset;
          }
          if (offset > 0) {
            buffer = buffer.subarray(offset);
          }
          if (responses.length === allCommands.length && !settled) {
            settled = true;
            socket.end();
            resolve(responses.slice(preludeCount));
          }
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      });

      socket.on('close', () => {
        if (!settled) {
          fail(new Error('Redis socket closed before full pipeline response was received.'));
        }
      });
    });
  }
}

/**
 * Concrete Redis-backed sliding-window rate-limit backend using sorted sets (`ZSET`).
 *
 * Uses `ZREMRANGEBYSCORE` + `ZCARD` + `ZRANGE 0 0 WITHSCORES` + conditional `ZADD` + `PEXPIRE`
 * inside a Redis `MULTI`/`EXEC` transaction so concurrent API instances share a single
 * authoritative sliding window per key.
 */
export class RedisRespRateLimitBackend implements DistributedRateLimitBackendPort {
  private readonly executor: RedisCommandExecutorPort;
  private readonly keyPrefix: string;

  public constructor(options: {
    readonly redisUrl?: string | undefined;
    readonly executor?: RedisCommandExecutorPort | undefined;
    readonly keyPrefix?: string | undefined;
    readonly timeoutMs?: number | undefined;
  }) {
    this.keyPrefix = options.keyPrefix ?? 'devarena:rl:';
    if (options.executor) {
      this.executor = options.executor;
    } else if (options.redisUrl) {
      this.executor = new SocketRedisCommandExecutor(
        parseRedisUrl(options.redisUrl),
        options.timeoutMs ?? 1_500,
      );
    } else {
      throw new Error('RedisRespRateLimitBackend requires either redisUrl or executor.');
    }
  }

  public async consumeWindow(
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number,
  ): Promise<RateLimitCheckResult> {
    const redisKey = `${this.keyPrefix}${key}`;
    const windowStart = nowMs - windowMs;
    const member = `${nowMs}:${randomUUID()}`;

    const results = await this.executor.executePipeline([
      ['MULTI'],
      ['ZREMRANGEBYSCORE', redisKey, '-inf', String(windowStart)],
      ['ZCARD', redisKey],
      ['ZRANGE', redisKey, '0', '0', 'WITHSCORES'],
      ['EXEC'],
    ]);

    const execResult = results[results.length - 1];
    if (!Array.isArray(execResult) || execResult.length < 3) {
      throw new Error('Unexpected Redis MULTI/EXEC response for sliding-window check.');
    }

    const currentCount = typeof execResult[1] === 'number' ? execResult[1] : 0;
    const oldestEntry = Array.isArray(execResult[2]) ? execResult[2] : [];
    const oldestScoreRaw = oldestEntry[1];
    const oldestTimestamp =
      typeof oldestScoreRaw === 'string' && Number.isFinite(Number(oldestScoreRaw))
        ? Number(oldestScoreRaw)
        : nowMs;

    if (currentCount >= limit) {
      const resetAtMs = oldestTimestamp + windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
      };
    }

    await this.executor.executePipeline([
      ['MULTI'],
      ['ZADD', redisKey, String(nowMs), member],
      ['PEXPIRE', redisKey, String(Math.max(1_000, windowMs))],
      ['EXEC'],
    ]);

    const newCount = currentCount + 1;
    const effectiveOldest = currentCount === 0 ? nowMs : oldestTimestamp;
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - newCount),
      resetAtMs: effectiveOldest + windowMs,
      retryAfterSeconds: 0,
    };
  }

  public async resetKey(key?: string): Promise<void> {
    if (key !== undefined) {
      await this.executor.executePipeline([['DEL', `${this.keyPrefix}${key}`]]);
    }
  }
}
