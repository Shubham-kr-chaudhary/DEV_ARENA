import { compareOutputs } from '../comparator/output-comparator.js';
import type {
  ComparisonMode,
  JudgeTestCaseVerdictRecord,
  SandboxExecutionOutcome,
  SubmissionStatus,
} from '../types.js';

const VERDICT_SEVERITY_RANK: Readonly<Record<SubmissionStatus, number>> = {
  INTERNAL_ERROR: 100,
  COMPILATION_ERROR: 90,
  MEMORY_LIMIT_EXCEEDED: 80,
  TIME_LIMIT_EXCEEDED: 70,
  OUTPUT_LIMIT_EXCEEDED: 60,
  RUNTIME_ERROR: 50,
  WRONG_ANSWER: 40,
  CANCELLED: 30,
  RUNNING: 20,
  QUEUED: 10,
  ACCEPTED: 0,
};

export interface EvaluatedSubmissionVerdict {
  readonly finalStatus: SubmissionStatus;
  readonly score: number;
  readonly passedTests: number;
  readonly totalTests: number;
  readonly maxExecutionTimeMs: number | null;
  readonly maxMemoryUsedKb: number | null;
  readonly errorMessage: string | null;
}

/**
 * Classifies a single sandbox test execution outcome deterministically.
 * Infrastructure/sandbox failures ALWAYS produce `INTERNAL_ERROR`—never `WRONG_ANSWER`.
 */
export function classifySingleTestOutcome(params: {
  readonly testCaseId: string;
  readonly outcome: SandboxExecutionOutcome;
  readonly expectedOutput: string;
  readonly comparisonMode: ComparisonMode;
  readonly floatTolerance: number | null;
  readonly isPublic: boolean;
}): JudgeTestCaseVerdictRecord {
  const { outcome, expectedOutput, comparisonMode, floatTolerance, testCaseId, isPublic } = params;

  if (!outcome.ok || outcome.infraErrorCode !== undefined) {
    return {
      testCaseId,
      status: 'INTERNAL_ERROR',
      executionTimeMs: null,
      memoryUsedKb: null,
      actualOutput: null,
      errorMessage: 'Isolated sandbox execution failed.',
    };
  }

  if (outcome.oomKilled) {
    return {
      testCaseId,
      status: 'MEMORY_LIMIT_EXCEEDED',
      executionTimeMs: outcome.executionTimeMs,
      memoryUsedKb: outcome.memoryUsedKb,
      actualOutput: null,
      errorMessage: 'Memory limit exceeded.',
    };
  }

  if (outcome.timedOut) {
    return {
      testCaseId,
      status: 'TIME_LIMIT_EXCEEDED',
      executionTimeMs: outcome.executionTimeMs,
      memoryUsedKb: outcome.memoryUsedKb,
      actualOutput: null,
      errorMessage: 'Time limit exceeded.',
    };
  }

  if (outcome.outputLimitExceeded) {
    return {
      testCaseId,
      status: 'OUTPUT_LIMIT_EXCEEDED',
      executionTimeMs: outcome.executionTimeMs,
      memoryUsedKb: outcome.memoryUsedKb,
      actualOutput: null,
      errorMessage: 'Output limit exceeded.',
    };
  }

  if (outcome.exitCode !== 0 || outcome.signal !== null) {
    const safeErr = outcome.signal
      ? `Process terminated by signal ${outcome.signal}.`
      : `Process exited with non-zero code ${outcome.exitCode ?? 'unknown'}.`;
    return {
      testCaseId,
      status: 'RUNTIME_ERROR',
      executionTimeMs: outcome.executionTimeMs,
      memoryUsedKb: outcome.memoryUsedKb,
      actualOutput: isPublic ? outcome.stdout : null,
      errorMessage: safeErr,
    };
  }

  if (comparisonMode === 'CUSTOM_CHECKER') {
    return {
      testCaseId,
      status: 'INTERNAL_ERROR',
      executionTimeMs: outcome.executionTimeMs,
      memoryUsedKb: outcome.memoryUsedKb,
      actualOutput: null,
      errorMessage: 'Custom checker mode is not enabled on this judge worker.',
    };
  }

  const comparison = compareOutputs(outcome.stdout, expectedOutput, comparisonMode, floatTolerance);
  return {
    testCaseId,
    status: comparison.matched ? 'ACCEPTED' : 'WRONG_ANSWER',
    executionTimeMs: outcome.executionTimeMs,
    memoryUsedKb: outcome.memoryUsedKb,
    actualOutput: isPublic ? outcome.stdout : null,
    errorMessage: comparison.matched ? null : comparison.reason,
  };
}

/**
 * Aggregates per-test verdicts using strict deterministic precedence.
 *
 * Security & correctness invariants:
 * - Never marks a submission `ACCEPTED` if `expectedTotalTests === 0` or if fewer than
 *   `expectedTotalTests` results were produced (partial test completion -> `INTERNAL_ERROR`).
 * - Precedence: `INTERNAL_ERROR` > `COMPILATION_ERROR` > `MEMORY_LIMIT_EXCEEDED` >
 *   `TIME_LIMIT_EXCEEDED` > `OUTPUT_LIMIT_EXCEEDED` > `RUNTIME_ERROR` > `WRONG_ANSWER` > `ACCEPTED`.
 */
export function evaluateAggregateVerdict(params: {
  readonly expectedTotalTests: number;
  readonly testResults: readonly JudgeTestCaseVerdictRecord[];
}): EvaluatedSubmissionVerdict {
  const { expectedTotalTests, testResults } = params;

  if (expectedTotalTests <= 0 || testResults.length !== expectedTotalTests) {
    return {
      finalStatus: 'INTERNAL_ERROR',
      score: 0,
      passedTests: testResults.filter((r) => r.status === 'ACCEPTED').length,
      totalTests: expectedTotalTests,
      maxExecutionTimeMs: null,
      maxMemoryUsedKb: null,
      errorMessage:
        expectedTotalTests <= 0
          ? 'No eligible test cases were configured for evaluation.'
          : `Incomplete test evaluation: expected ${expectedTotalTests}, received ${testResults.length}.`,
    };
  }

  let worstStatus: SubmissionStatus = 'ACCEPTED';
  let passedTests = 0;
  let maxTime: number | null = null;
  let maxMem: number | null = null;
  let firstFailureMessage: string | null = null;

  for (const result of testResults) {
    if (result.status === 'ACCEPTED') {
      passedTests += 1;
    } else if (firstFailureMessage === null && result.errorMessage !== null) {
      firstFailureMessage = result.errorMessage;
    }

    if (VERDICT_SEVERITY_RANK[result.status] > VERDICT_SEVERITY_RANK[worstStatus]) {
      worstStatus = result.status;
    }

    if (result.executionTimeMs !== null) {
      maxTime =
        maxTime === null ? result.executionTimeMs : Math.max(maxTime, result.executionTimeMs);
    }
    if (result.memoryUsedKb !== null) {
      maxMem = maxMem === null ? result.memoryUsedKb : Math.max(maxMem, result.memoryUsedKb);
    }
  }

  const score =
    worstStatus === 'ACCEPTED' ? 100 : Math.floor((passedTests / expectedTotalTests) * 100);

  return {
    finalStatus: worstStatus,
    score: worstStatus === 'INTERNAL_ERROR' ? 0 : score,
    passedTests,
    totalTests: expectedTotalTests,
    maxExecutionTimeMs: maxTime,
    maxMemoryUsedKb: maxMem,
    errorMessage: worstStatus === 'ACCEPTED' ? null : firstFailureMessage,
  };
}
