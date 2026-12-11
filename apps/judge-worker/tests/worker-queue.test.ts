import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createJudgeLogger,
  FailClosedSandboxExecutor,
  InMemoryJudgeQueue,
  JudgeWorkerOrchestrator,
  type JudgeDataStorePort,
  type JudgeFinalizationInput,
  type JudgeJobMessage,
  type JudgeSubmissionBundle,
  type SandboxExecutionOutcome,
  type SandboxExecutionRequest,
  type SandboxExecutorPort,
} from '../src/index.js';

function createMockDataStore(initial: JudgeSubmissionBundle) {
  let state: JudgeSubmissionBundle = { ...initial };
  const finalizedPayloads: JudgeFinalizationInput[] = [];
  let claimCalls = 0;

  const dataStore: JudgeDataStorePort = {
    async loadSubmissionBundle(submissionId: string) {
      return submissionId === state.submissionId ? { ...state } : null;
    },
    async claimSubmissionForJudging(submissionId: string, _jobId: string, maxAttempts: number) {
      claimCalls += 1;
      if (submissionId !== state.submissionId) {
        return { claimed: false, status: null };
      }
      if (state.status !== 'QUEUED' || state.judgeAttempts >= maxAttempts) {
        return { claimed: false, status: state.status };
      }
      state = {
        ...state,
        status: 'RUNNING',
        judgeAttempts: state.judgeAttempts + 1,
      };
      return { claimed: true, status: 'RUNNING' };
    },
    async finalizeSubmissionVerdict(input: JudgeFinalizationInput) {
      if (state.status !== 'QUEUED' && state.status !== 'RUNNING') {
        return { finalized: false, status: state.status };
      }
      state = { ...state, status: input.finalStatus };
      finalizedPayloads.push(input);
      return { finalized: true, status: input.finalStatus };
    },
    async releaseClaimForRetry(submissionId: string) {
      if (submissionId !== state.submissionId || state.status !== 'RUNNING') {
        return false;
      }
      state = { ...state, status: 'QUEUED' };
      return true;
    },
  };

  return {
    dataStore,
    getState: () => state,
    setState: (next: Partial<JudgeSubmissionBundle>) => {
      state = { ...state, ...next };
    },
    finalizedPayloads,
    getClaimCalls: () => claimCalls,
  };
}

function createBaseBundle(overrides: Partial<JudgeSubmissionBundle> = {}): JudgeSubmissionBundle {
  return {
    submissionId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    userId: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
    problemId: '10000000-0000-4000-8000-000000000001',
    problemStatus: 'PUBLISHED',
    languageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    languageSlug: 'cpp',
    languageIsActive: true,
    sourceCode: '#include <iostream>\nint main() { std::cout << "1 2\\n"; return 0; }\n',
    source: 'SUBMIT',
    mode: 'PRACTICE',
    status: 'QUEUED',
    judgeAttempts: 0,
    timeLimitMs: 1500,
    memoryLimitMb: 256,
    outputLimitBytes: 1048576,
    sourceSizeLimitBytes: 65536,
    comparisonMode: 'TRIM_WHITESPACE',
    floatTolerance: null,
    testCases: [
      {
        id: '20000000-0000-4000-8000-000000000001',
        sequence: 1,
        input: '4 9\n2 7 11 15\n',
        expectedOutput: '1 2\n',
        isPublic: true,
        weight: 1,
      },
      {
        id: '20000000-0000-4000-8000-000000000002',
        sequence: 2,
        input: 'SECRET_HIDDEN_INPUT\n',
        expectedOutput: '1 2\n',
        isPublic: false,
        weight: 1,
      },
    ],
    ...overrides,
  };
}

function createJobForBundle(bundle: JudgeSubmissionBundle): JudgeJobMessage {
  return {
    jobVersion: 1,
    submissionId: bundle.submissionId,
    problemId: bundle.problemId,
    languageId: bundle.languageId,
    source: bundle.source,
    mode: bundle.mode,
    queuedAt: '2026-12-07T10:00:00.000Z',
    correlationId: `corr-${randomUUID()}`,
  };
}

function createPassingSandbox(): SandboxExecutorPort & {
  readonly requests: SandboxExecutionRequest[];
} {
  const requests: SandboxExecutionRequest[] = [];
  return {
    requests,
    async checkAvailability() {
      return { available: true, mode: 'test_stub_isolated' };
    },
    async executeInSandbox(req: SandboxExecutionRequest): Promise<SandboxExecutionOutcome> {
      requests.push(req);
      return {
        ok: true,
        exitCode: 0,
        signal: null,
        stdout: req.stage === 'compile' ? '' : '1 2\n',
        stderr: '',
        executionTimeMs: 14,
        memoryUsedKb: 4096,
        timedOut: false,
        oomKilled: false,
        outputLimitExceeded: false,
      };
    },
  };
}

describe('Phase 7 Judge Worker â€” Queue Reliability, Atomic Claim & Fail-Closed Sandbox', () => {
  it('fails closed with INTERNAL_ERROR when default sandbox is unavailable (never fabricates verdict)', async () => {
    const bundle = createBaseBundle();
    const store = createMockDataStore(bundle);
    const queue = new InMemoryJudgeQueue();
    queue.enqueueJob(createJobForBundle(bundle));

    const logs: string[] = [];
    const worker = new JudgeWorkerOrchestrator({
      queue,
      dataStore: store.dataStore,
      sandbox: new FailClosedSandboxExecutor(),
      logger: createJudgeLogger((line) => logs.push(line)),
    });

    const outcomes = await worker.pollOnce(1);
    expect(outcomes).toEqual(['finalized']);
    expect(store.getState().status).toBe('INTERNAL_ERROR');
    expect(store.finalizedPayloads[0]?.finalStatus).toBe('INTERNAL_ERROR');
    expect(queue.getPendingCount()).toBe(0);
  });

  it('rejects malformed or forged job payloads and routes them to the dead-letter queue', async () => {
    const bundle = createBaseBundle();
    const store = createMockDataStore(bundle);
    const queue = new InMemoryJudgeQueue();

    // 1. Forged payload attempting to inject verdict/score
    queue.enqueueRaw(
      JSON.stringify({
        ...createJobForBundle(bundle),
        verdict: 'ACCEPTED',
        score: 100,
      }),
    );

    // 2. Metadata mismatch (problemId altered in queue message)
    queue.enqueueJob({
      ...createJobForBundle(bundle),
      problemId: '99999999-9999-4999-8999-999999999999',
    });

    const worker = new JudgeWorkerOrchestrator({
      queue,
      dataStore: store.dataStore,
      sandbox: createPassingSandbox(),
      logger: createJudgeLogger(() => {}),
    });

    const outcomes = await worker.pollOnce(2);
    expect(outcomes).toEqual(['dead_lettered', 'dead_lettered']);
    expect(queue.deadLetters).toHaveLength(2);
    expect(store.getState().status).toBe('QUEUED');
    expect(store.getClaimCalls()).toBe(0);
  });

  it('handles duplicate delivery, concurrent claim prevention, and cancelled terminal submissions', async () => {
    const bundle = createBaseBundle();
    const store = createMockDataStore(bundle);
    const queue = new InMemoryJudgeQueue();
    const sandbox = createPassingSandbox();

    // Enqueue the same submission twice (simulating at-least-once SQS duplicate delivery)
    const job = createJobForBundle(bundle);
    queue.enqueueJob(job);
    queue.enqueueJob(job);

    const worker = new JudgeWorkerOrchestrator({
      queue,
      dataStore: store.dataStore,
      sandbox,
      logger: createJudgeLogger(() => {}),
    });

    const outcomes = await worker.pollOnce(2);
    expect(outcomes).toEqual(['finalized', 'skipped_duplicate_or_terminal']);
    expect(store.finalizedPayloads).toHaveLength(1);
    expect(store.finalizedPayloads[0]?.finalStatus).toBe('ACCEPTED');
    expect(queue.getPendingCount()).toBe(0);

    // Cancelled submission is never executed or overwritten
    const cancelledBundle = createBaseBundle({ status: 'CANCELLED' });
    const cancelledStore = createMockDataStore(cancelledBundle);
    const cancelledQueue = new InMemoryJudgeQueue();
    cancelledQueue.enqueueJob(createJobForBundle(cancelledBundle));

    const cancelledWorker = new JudgeWorkerOrchestrator({
      queue: cancelledQueue,
      dataStore: cancelledStore.dataStore,
      sandbox: createPassingSandbox(),
      logger: createJudgeLogger(() => {}),
    });
    const cancelOutcome = await cancelledWorker.pollOnce(1);
    expect(cancelOutcome).toEqual(['skipped_duplicate_or_terminal']);
    expect(cancelledStore.getState().status).toBe('CANCELLED');
  });

  it('retries transient sandbox crashes with backoff and routes to DLQ after maxAttempts', async () => {
    let clockMs = 1_700_000_000_000;
    const bundle = createBaseBundle();
    const store = createMockDataStore(bundle);
    const queue = new InMemoryJudgeQueue({ nowMsFn: () => clockMs });
    queue.enqueueJob(createJobForBundle(bundle));

    const crashingSandbox: SandboxExecutorPort = {
      async checkAvailability() {
        return { available: true, mode: 'test_crash' };
      },
      async executeInSandbox() {
        throw new Error('Transient container runtime socket timeout');
      },
    };

    const worker = new JudgeWorkerOrchestrator({
      queue,
      dataStore: store.dataStore,
      sandbox: crashingSandbox,
      maxAttempts: 2,
      retryBackoffBaseMs: 1000,
      logger: createJudgeLogger(() => {}),
    });

    // Attempt 1 -> transient requeue back to QUEUED
    const attempt1 = await worker.pollOnce(1);
    expect(attempt1).toEqual(['requeued_transient']);
    expect(store.getState().status).toBe('QUEUED');
    expect(queue.getPendingCount()).toBe(1);

    // Advance clock past backoff -> Attempt 2 exhausts maxAttempts -> INTERNAL_ERROR + DLQ
    clockMs += 5000;
    const attempt2 = await worker.pollOnce(1);
    expect(attempt2).toEqual(['dead_lettered']);
    expect(store.getState().status).toBe('INTERNAL_ERROR');
    expect(queue.deadLetters).toHaveLength(1);
    expect(queue.getPendingCount()).toBe(0);
  });

  it('executes ONLY public test cases for RUN jobs and all test cases for SUBMIT jobs', async () => {
    const runBundle = createBaseBundle({ source: 'RUN' });
    const runStore = createMockDataStore(runBundle);
    const runQueue = new InMemoryJudgeQueue();
    const runSandbox = createPassingSandbox();
    runQueue.enqueueJob(createJobForBundle(runBundle));

    const worker = new JudgeWorkerOrchestrator({
      queue: runQueue,
      dataStore: runStore.dataStore,
      sandbox: runSandbox,
      logger: createJudgeLogger(() => {}),
    });

    await worker.pollOnce(1);
    // 1 compile + 1 public test case (hidden test case MUST NOT be executed on RUN)
    expect(runSandbox.requests).toHaveLength(2);
    expect(runSandbox.requests.some((r) => r.stdin.includes('SECRET_HIDDEN_INPUT'))).toBe(false);
    expect(runStore.finalizedPayloads[0]?.totalTests).toBe(1);

    // SUBMIT executes compile + 2 test cases, and strips actualOutput for hidden test case
    const submitBundle = createBaseBundle({ source: 'SUBMIT' });
    const submitStore = createMockDataStore(submitBundle);
    const submitQueue = new InMemoryJudgeQueue();
    const submitSandbox = createPassingSandbox();
    submitQueue.enqueueJob(createJobForBundle(submitBundle));

    const submitWorker = new JudgeWorkerOrchestrator({
      queue: submitQueue,
      dataStore: submitStore.dataStore,
      sandbox: submitSandbox,
      logger: createJudgeLogger(() => {}),
    });

    await submitWorker.pollOnce(1);
    expect(submitSandbox.requests).toHaveLength(3);
    const results = submitStore.finalizedPayloads[0]?.testResults ?? [];
    expect(results).toHaveLength(2);
    expect(results[0]?.actualOutput).toBe('1 2\n');
    expect(results[1]?.actualOutput).toBeNull();
  });
});
