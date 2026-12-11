import { randomUUID } from 'node:crypto';
import { LanguageRunnerRegistry } from '../languages/language-runner.js';
import { createJudgeLogger, type JudgeLogger } from '../logger.js';
import {
  InvalidJobMessageError,
  parseAndValidateJudgeJobMessage,
  type JudgeQueueConsumerPort,
} from '../queue/queue.port.js';
import { FailClosedSandboxExecutor, type SandboxExecutorPort } from '../sandbox/sandbox.port.js';
import type {
  JudgeFinalizationInput,
  JudgeQueueDelivery,
  JudgeSubmissionBundle,
  JudgeTestCaseVerdictRecord,
  SubmissionStatus,
} from '../types.js';
import {
  classifySingleTestOutcome,
  evaluateAggregateVerdict,
} from '../verdict/verdict-evaluator.js';

export interface JudgeDataStorePort {
  loadSubmissionBundle(submissionId: string): Promise<JudgeSubmissionBundle | null>;
  claimSubmissionForJudging(
    submissionId: string,
    judgeJobId: string,
    maxAttempts: number,
  ): Promise<{ readonly claimed: boolean; readonly status: SubmissionStatus | null }>;
  finalizeSubmissionVerdict(
    input: JudgeFinalizationInput,
  ): Promise<{ readonly finalized: boolean; readonly status: SubmissionStatus | null }>;
  releaseClaimForRetry(submissionId: string): Promise<boolean>;
}

export interface JudgeWorkerOrchestratorDeps {
  readonly queue: JudgeQueueConsumerPort;
  readonly dataStore: JudgeDataStorePort;
  readonly sandbox?: SandboxExecutorPort | undefined;
  readonly registry?: LanguageRunnerRegistry | undefined;
  readonly logger?: JudgeLogger | undefined;
  readonly maxAttempts?: number | undefined;
  readonly retryBackoffBaseMs?: number | undefined;
  readonly nowFn?: (() => Date) | undefined;
}

export type DeliveryProcessingOutcome =
  'finalized' | 'skipped_duplicate_or_terminal' | 'dead_lettered' | 'requeued_transient';

function isTerminalStatus(status: SubmissionStatus): boolean {
  return status !== 'QUEUED' && status !== 'RUNNING';
}

export class JudgeWorkerOrchestrator {
  private readonly queue: JudgeQueueConsumerPort;
  private readonly dataStore: JudgeDataStorePort;
  private readonly sandbox: SandboxExecutorPort;
  private readonly registry: LanguageRunnerRegistry;
  private readonly logger: JudgeLogger;
  private readonly maxAttempts: number;
  private readonly retryBackoffBaseMs: number;
  private readonly nowFn: () => Date;

  public constructor(deps: JudgeWorkerOrchestratorDeps) {
    this.queue = deps.queue;
    this.dataStore = deps.dataStore;
    this.sandbox = deps.sandbox ?? new FailClosedSandboxExecutor();
    this.registry = deps.registry ?? new LanguageRunnerRegistry();
    this.logger = deps.logger ?? createJudgeLogger();
    this.maxAttempts = deps.maxAttempts ?? 3;
    this.retryBackoffBaseMs = deps.retryBackoffBaseMs ?? 2000;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  public async pollOnce(maxMessages = 1): Promise<readonly DeliveryProcessingOutcome[]> {
    const deliveries = await this.queue.receiveMessages(maxMessages);
    const outcomes: DeliveryProcessingOutcome[] = [];
    for (const delivery of deliveries) {
      const outcome = await this.processDelivery(delivery);
      outcomes.push(outcome);
    }
    return outcomes;
  }

  public async processDelivery(delivery: JudgeQueueDelivery): Promise<DeliveryProcessingOutcome> {
    // 1. Strict schema validation of queue payload (rejects forged/malformed messages)
    let job;
    try {
      job = parseAndValidateJudgeJobMessage(delivery.rawBody);
    } catch (err) {
      const reason =
        err instanceof InvalidJobMessageError ? err.message : 'Invalid queue job payload.';
      this.logger.log('warn', 'judge_job_invalid_payload', {
        jobId: delivery.messageId,
        details: { reason },
      });
      await this.queue.sendToDeadLetter(delivery, reason);
      return 'dead_lettered';
    }

    const logCtx = {
      correlationId: job.correlationId,
      submissionId: job.submissionId,
      jobId: delivery.messageId,
    };

    // 2. Load authoritative state from database (never trust queue payload as authority)
    const bundle = await this.dataStore.loadSubmissionBundle(job.submissionId);
    if (!bundle) {
      this.logger.log('warn', 'judge_job_submission_missing', logCtx);
      await this.queue.sendToDeadLetter(delivery, 'Referenced submission does not exist.');
      return 'dead_lettered';
    }

    // Verify queue references match authoritative DB record (prevents forged job metadata)
    if (
      bundle.problemId !== job.problemId ||
      bundle.languageId !== job.languageId ||
      bundle.source !== job.source ||
      bundle.mode !== job.mode
    ) {
      this.logger.log('error', 'judge_job_metadata_mismatch', logCtx);
      await this.queue.sendToDeadLetter(
        delivery,
        'Queue job metadata does not match stored submission record.',
      );
      return 'dead_lettered';
    }

    // 3. Skip already terminal / cancelled submissions safely
    if (isTerminalStatus(bundle.status)) {
      this.logger.log('info', 'judge_job_already_terminal', {
        ...logCtx,
        details: { status: bundle.status },
      });
      await this.queue.acknowledgeMessage(delivery.receiptHandle);
      return 'skipped_duplicate_or_terminal';
    }

    // 4. Exhausted retry attempts -> finalize INTERNAL_ERROR and route to DLQ
    if (bundle.judgeAttempts >= this.maxAttempts || delivery.receiveCount > this.maxAttempts) {
      await this.dataStore.finalizeSubmissionVerdict({
        submissionId: bundle.submissionId,
        finalStatus: 'INTERNAL_ERROR',
        score: 0,
        passedTests: 0,
        totalTests: bundle.testCases.length,
        executionTimeMs: null,
        memoryUsedKb: null,
        errorMessage: 'Judging failed after exhausting maximum retry attempts.',
        testResults: [],
        finishedAt: this.nowFn(),
      });
      await this.queue.sendToDeadLetter(delivery, 'Maximum retry attempts exhausted.');
      this.logger.log('error', 'judge_job_retries_exhausted', logCtx);
      return 'dead_lettered';
    }

    // 5. Atomic DB claim (prevents concurrent workers from claiming the same submission)
    const claim = await this.dataStore.claimSubmissionForJudging(
      bundle.submissionId,
      delivery.messageId,
      this.maxAttempts,
    );
    if (!claim.claimed) {
      this.logger.log('info', 'judge_job_claim_skipped', {
        ...logCtx,
        details: { currentStatus: claim.status },
      });
      if (claim.status === null || isTerminalStatus(claim.status)) {
        await this.queue.acknowledgeMessage(delivery.receiptHandle);
      }
      return 'skipped_duplicate_or_terminal';
    }

    this.logger.log('info', 'judge_job_claimed', logCtx);

    // 6. Verify problem/language eligibility and runner availability
    if (bundle.problemStatus !== 'PUBLISHED' || !bundle.languageIsActive) {
      await this.finalizeAndAck(
        delivery,
        {
          submissionId: bundle.submissionId,
          finalStatus: 'INTERNAL_ERROR',
          score: 0,
          passedTests: 0,
          totalTests: 0,
          executionTimeMs: null,
          memoryUsedKb: null,
          errorMessage: 'Problem or language is no longer active for judging.',
          testResults: [],
          finishedAt: this.nowFn(),
        },
        logCtx,
      );
      return 'finalized';
    }

    const runner = this.registry.getRunner(bundle.languageSlug);
    if (!runner) {
      await this.finalizeAndAck(
        delivery,
        {
          submissionId: bundle.submissionId,
          finalStatus: 'INTERNAL_ERROR',
          score: 0,
          passedTests: 0,
          totalTests: 0,
          executionTimeMs: null,
          memoryUsedKb: null,
          errorMessage: 'Configured language runner is unavailable.',
          testResults: [],
          finishedAt: this.nowFn(),
        },
        logCtx,
      );
      return 'finalized';
    }

    // 7. Fail-closed sandbox availability check
    const sandboxHealth = await this.sandbox.checkAvailability();
    if (!sandboxHealth.available) {
      this.logger.log('error', 'judge_sandbox_unavailable', {
        ...logCtx,
        details: { mode: sandboxHealth.mode },
      });
      await this.finalizeAndAck(
        delivery,
        {
          submissionId: bundle.submissionId,
          finalStatus: 'INTERNAL_ERROR',
          score: 0,
          passedTests: 0,
          totalTests: 0,
          executionTimeMs: null,
          memoryUsedKb: null,
          errorMessage: 'Isolated judging sandbox is currently unavailable.',
          testResults: [],
          finishedAt: this.nowFn(),
        },
        logCtx,
      );
      return 'finalized';
    }

    // 8. Select eligible test cases (RUN = public only; SUBMIT = all ordered test cases)
    const eligibleTests = (
      bundle.source === 'RUN' ? bundle.testCases.filter((tc) => tc.isPublic) : bundle.testCases
    )
      .slice()
      .sort((a, b) => a.sequence - b.sequence);

    if (eligibleTests.length === 0) {
      await this.finalizeAndAck(
        delivery,
        {
          submissionId: bundle.submissionId,
          finalStatus: 'INTERNAL_ERROR',
          score: 0,
          passedTests: 0,
          totalTests: 0,
          executionTimeMs: null,
          memoryUsedKb: null,
          errorMessage: 'No eligible test cases found for evaluation.',
          testResults: [],
          finishedAt: this.nowFn(),
        },
        logCtx,
      );
      return 'finalized';
    }

    // 9. Compile inside isolated sandbox
    const workDirName = `exec-${randomUUID()}`;
    const executionId = `job-${delivery.messageId}`;

    let compileResult;
    try {
      compileResult = await runner.compile(this.sandbox, {
        executionId,
        correlationId: job.correlationId,
        workDirName,
        sourceCode: bundle.sourceCode,
      });
    } catch {
      return await this.handleTransientInfraFailure(delivery, bundle, logCtx);
    }

    if (compileResult.infraFailure) {
      if (compileResult.outcome.infraErrorCode === 'SANDBOX_UNAVAILABLE') {
        await this.finalizeAndAck(
          delivery,
          {
            submissionId: bundle.submissionId,
            finalStatus: 'INTERNAL_ERROR',
            score: 0,
            passedTests: 0,
            totalTests: eligibleTests.length,
            executionTimeMs: null,
            memoryUsedKb: null,
            errorMessage: 'Isolated judging sandbox is unavailable.',
            testResults: [],
            finishedAt: this.nowFn(),
          },
          logCtx,
        );
        return 'finalized';
      }
      return await this.handleTransientInfraFailure(delivery, bundle, logCtx);
    }

    if (!compileResult.succeeded) {
      await this.finalizeAndAck(
        delivery,
        {
          submissionId: bundle.submissionId,
          finalStatus: 'COMPILATION_ERROR',
          score: 0,
          passedTests: 0,
          totalTests: eligibleTests.length,
          executionTimeMs: compileResult.outcome.executionTimeMs,
          memoryUsedKb: compileResult.outcome.memoryUsedKb,
          errorMessage: compileResult.stderr,
          testResults: [],
          finishedAt: this.nowFn(),
        },
        logCtx,
      );
      return 'finalized';
    }

    // 10. Execute each test case inside isolated sandbox
    const testResults: JudgeTestCaseVerdictRecord[] = [];
    for (const tc of eligibleTests) {
      let runOutcome;
      try {
        runOutcome = await runner.runTestCase(this.sandbox, {
          executionId: `${executionId}-tc-${tc.sequence}`,
          correlationId: job.correlationId,
          workDirName,
          sourceCode: bundle.sourceCode,
          stdin: tc.input,
          timeLimitMs: bundle.timeLimitMs,
          memoryLimitMb: bundle.memoryLimitMb,
          outputLimitBytes: bundle.outputLimitBytes,
        });
      } catch {
        return await this.handleTransientInfraFailure(delivery, bundle, logCtx);
      }

      if (!runOutcome.ok && runOutcome.infraErrorCode === 'SANDBOX_CRASH') {
        return await this.handleTransientInfraFailure(delivery, bundle, logCtx);
      }

      const classified = classifySingleTestOutcome({
        testCaseId: tc.id,
        outcome: runOutcome,
        expectedOutput: tc.expectedOutput,
        comparisonMode: bundle.comparisonMode,
        floatTolerance: bundle.floatTolerance,
        isPublic: tc.isPublic,
      });
      testResults.push(classified);
    }

    // 11. Aggregate deterministic verdict and persist BEFORE acknowledging queue message
    const evaluated = evaluateAggregateVerdict({
      expectedTotalTests: eligibleTests.length,
      testResults,
    });

    await this.finalizeAndAck(
      delivery,
      {
        submissionId: bundle.submissionId,
        finalStatus: evaluated.finalStatus,
        score: evaluated.score,
        passedTests: evaluated.passedTests,
        totalTests: evaluated.totalTests,
        executionTimeMs: evaluated.maxExecutionTimeMs,
        memoryUsedKb: evaluated.maxMemoryUsedKb,
        errorMessage: evaluated.errorMessage,
        testResults,
        finishedAt: this.nowFn(),
      },
      logCtx,
    );
    return 'finalized';
  }

  private async handleTransientInfraFailure(
    delivery: JudgeQueueDelivery,
    bundle: JudgeSubmissionBundle,
    logCtx: { correlationId: string; submissionId: string; jobId: string },
  ): Promise<DeliveryProcessingOutcome> {
    const attemptNumber = bundle.judgeAttempts + 1;
    if (attemptNumber >= this.maxAttempts) {
      await this.dataStore.finalizeSubmissionVerdict({
        submissionId: bundle.submissionId,
        finalStatus: 'INTERNAL_ERROR',
        score: 0,
        passedTests: 0,
        totalTests: bundle.testCases.length,
        executionTimeMs: null,
        memoryUsedKb: null,
        errorMessage: 'Judging failed due to repeated sandbox infrastructure errors.',
        testResults: [],
        finishedAt: this.nowFn(),
      });
      await this.queue.sendToDeadLetter(delivery, 'Repeated sandbox infrastructure failures.');
      this.logger.log('error', 'judge_job_infra_exhausted', logCtx);
      return 'dead_lettered';
    }

    await this.dataStore.releaseClaimForRetry(bundle.submissionId);
    const backoffMs = this.retryBackoffBaseMs * Math.pow(2, attemptNumber - 1);
    await this.queue.releaseForRetry(delivery.receiptHandle, backoffMs);
    this.logger.log('warn', 'judge_job_requeued_transient', {
      ...logCtx,
      details: { attemptNumber, backoffMs },
    });
    return 'requeued_transient';
  }

  private async finalizeAndAck(
    delivery: JudgeQueueDelivery,
    payload: JudgeFinalizationInput,
    logCtx: { correlationId: string; submissionId: string; jobId: string },
  ): Promise<void> {
    const result = await this.dataStore.finalizeSubmissionVerdict(payload);
    // Acknowledge ONLY after durable persistence succeeds
    await this.queue.acknowledgeMessage(delivery.receiptHandle);
    this.logger.log('info', 'judge_job_finalized', {
      ...logCtx,
      details: {
        finalized: result.finalized,
        finalStatus: result.status ?? payload.finalStatus,
        passedTests: payload.passedTests,
        totalTests: payload.totalTests,
      },
    });
  }
}
