import { randomUUID } from 'node:crypto';
import type { JudgeJobMessage, JudgeQueueDelivery } from '../types.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_JOB_KEYS = new Set([
  'jobVersion',
  'submissionId',
  'problemId',
  'languageId',
  'source',
  'mode',
  'queuedAt',
  'correlationId',
]);

export class InvalidJobMessageError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'InvalidJobMessageError';
  }
}

/**
 * Strictly validates a queue job payload.
 * Rejects malformed JSON, missing UUIDs, or forged authority fields (`sourceCode`, `verdict`,
 * `score`, `userId`, `compilerCommand`, etc.).
 */
export function parseAndValidateJudgeJobMessage(rawBody: string): JudgeJobMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new InvalidJobMessageError('Queue message body is not valid JSON.');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new InvalidJobMessageError('Queue message must be a JSON object.');
  }

  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_JOB_KEYS.has(key)) {
      throw new InvalidJobMessageError(
        `Unexpected or forbidden field in queue job payload: '${key}'.`,
      );
    }
  }

  if (record.jobVersion !== 1) {
    throw new InvalidJobMessageError('Unsupported jobVersion in queue message.');
  }
  if (typeof record.submissionId !== 'string' || !UUID_REGEX.test(record.submissionId)) {
    throw new InvalidJobMessageError('submissionId must be a valid UUID.');
  }
  if (typeof record.problemId !== 'string' || !UUID_REGEX.test(record.problemId)) {
    throw new InvalidJobMessageError('problemId must be a valid UUID.');
  }
  if (typeof record.languageId !== 'string' || !UUID_REGEX.test(record.languageId)) {
    throw new InvalidJobMessageError('languageId must be a valid UUID.');
  }
  if (record.source !== 'RUN' && record.source !== 'SUBMIT') {
    throw new InvalidJobMessageError('source must be RUN or SUBMIT.');
  }
  if (record.mode !== 'PRACTICE' && record.mode !== 'CONTEST') {
    throw new InvalidJobMessageError('mode must be PRACTICE or CONTEST.');
  }
  if (typeof record.queuedAt !== 'string' || Number.isNaN(Date.parse(record.queuedAt))) {
    throw new InvalidJobMessageError('queuedAt must be a valid ISO-8601 timestamp.');
  }
  if (
    typeof record.correlationId !== 'string' ||
    record.correlationId.trim().length === 0 ||
    record.correlationId.length > 128
  ) {
    throw new InvalidJobMessageError('correlationId must be a non-empty string (<= 128 chars).');
  }

  return {
    jobVersion: 1,
    submissionId: record.submissionId,
    problemId: record.problemId,
    languageId: record.languageId,
    source: record.source,
    mode: record.mode,
    queuedAt: record.queuedAt,
    correlationId: record.correlationId,
  };
}

export interface JudgeQueueConsumerPort {
  receiveMessages(maxMessages: number): Promise<readonly JudgeQueueDelivery[]>;
  acknowledgeMessage(receiptHandle: string): Promise<void>;
  releaseForRetry(receiptHandle: string, backoffMs: number): Promise<void>;
  sendToDeadLetter(delivery: JudgeQueueDelivery, reason: string): Promise<void>;
}

interface StoredQueueItem {
  readonly messageId: string;
  readonly rawBody: string;
  receiveCount: number;
  visibleAtMs: number;
  inFlightReceipt: string | null;
}

/**
 * Deterministic in-memory queue adapter with visibility timeout, bounded backoff,
 * receipt-handle acknowledgement, and dead-letter routing for integration testing.
 */
export class InMemoryJudgeQueue implements JudgeQueueConsumerPort {
  private readonly items: StoredQueueItem[] = [];
  public readonly deadLetters: Array<{
    readonly messageId: string;
    readonly rawBody: string;
    readonly reason: string;
  }> = [];
  private readonly visibilityTimeoutMs: number;
  private readonly nowMsFn: () => number;

  public constructor(options?: {
    readonly visibilityTimeoutMs?: number | undefined;
    readonly nowMsFn?: (() => number) | undefined;
  }) {
    this.visibilityTimeoutMs = options?.visibilityTimeoutMs ?? 30_000;
    this.nowMsFn = options?.nowMsFn ?? (() => Date.now());
  }

  public enqueueRaw(rawBody: string): string {
    const messageId = randomUUID();
    this.items.push({
      messageId,
      rawBody,
      receiveCount: 0,
      visibleAtMs: this.nowMsFn(),
      inFlightReceipt: null,
    });
    return messageId;
  }

  public enqueueJob(job: JudgeJobMessage): string {
    return this.enqueueRaw(JSON.stringify(job));
  }

  public getPendingCount(): number {
    return this.items.length;
  }

  public async receiveMessages(maxMessages: number): Promise<readonly JudgeQueueDelivery[]> {
    const now = this.nowMsFn();
    const deliveries: JudgeQueueDelivery[] = [];

    for (const item of this.items) {
      if (deliveries.length >= maxMessages) {
        break;
      }
      if (item.visibleAtMs <= now) {
        item.receiveCount += 1;
        item.visibleAtMs = now + this.visibilityTimeoutMs;
        const receiptHandle = `rcpt-${randomUUID()}`;
        item.inFlightReceipt = receiptHandle;
        deliveries.push({
          receiptHandle,
          messageId: item.messageId,
          receiveCount: item.receiveCount,
          rawBody: item.rawBody,
        });
      }
    }

    return deliveries;
  }

  public async acknowledgeMessage(receiptHandle: string): Promise<void> {
    const idx = this.items.findIndex((item) => item.inFlightReceipt === receiptHandle);
    if (idx !== -1) {
      this.items.splice(idx, 1);
    }
  }

  public async releaseForRetry(receiptHandle: string, backoffMs: number): Promise<void> {
    const item = this.items.find((entry) => entry.inFlightReceipt === receiptHandle);
    if (item) {
      item.visibleAtMs = this.nowMsFn() + Math.max(0, backoffMs);
      item.inFlightReceipt = null;
    }
  }

  public async sendToDeadLetter(delivery: JudgeQueueDelivery, reason: string): Promise<void> {
    this.deadLetters.push({
      messageId: delivery.messageId,
      rawBody: delivery.rawBody,
      reason,
    });
    await this.acknowledgeMessage(delivery.receiptHandle);
  }
}

/**
 * Fail-closed placeholder queue adapter when SQS_QUEUE_URL is not configured or AWS SQS
 * transport is not wired in the local host environment.
 */
export class UnconfiguredQueueAdapter implements JudgeQueueConsumerPort {
  public async receiveMessages(): Promise<readonly JudgeQueueDelivery[]> {
    return [];
  }
  public async acknowledgeMessage(): Promise<void> {
    return;
  }
  public async releaseForRetry(): Promise<void> {
    return;
  }
  public async sendToDeadLetter(): Promise<void> {
    return;
  }
}
