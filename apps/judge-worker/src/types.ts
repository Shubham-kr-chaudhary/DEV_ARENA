export type SubmissionStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'ACCEPTED'
  | 'WRONG_ANSWER'
  | 'COMPILATION_ERROR'
  | 'RUNTIME_ERROR'
  | 'TIME_LIMIT_EXCEEDED'
  | 'MEMORY_LIMIT_EXCEEDED'
  | 'OUTPUT_LIMIT_EXCEEDED'
  | 'INTERNAL_ERROR'
  | 'CANCELLED';

export type SubmissionSource = 'RUN' | 'SUBMIT';
export type ExecutionMode = 'PRACTICE' | 'CONTEST';
export type ComparisonMode =
  'EXACT' | 'TRIM_WHITESPACE' | 'TOKEN_WHITESPACE' | 'FLOAT_TOLERANCE' | 'CUSTOM_CHECKER';

export type SupportedLanguageSlug = 'cpp' | 'javascript';

export interface JudgeJobMessage {
  readonly jobVersion: 1;
  readonly submissionId: string;
  readonly problemId: string;
  readonly languageId: string;
  readonly source: SubmissionSource;
  readonly mode: ExecutionMode;
  readonly queuedAt: string;
  readonly correlationId: string;
}

export interface JudgeQueueDelivery {
  readonly receiptHandle: string;
  readonly messageId: string;
  readonly receiveCount: number;
  readonly rawBody: string;
}

export interface JudgeTestCaseRecord {
  readonly id: string;
  readonly sequence: number;
  readonly input: string;
  readonly expectedOutput: string;
  readonly isPublic: boolean;
  readonly weight: number;
}

export interface JudgeSubmissionBundle {
  readonly submissionId: string;
  readonly userId: string;
  readonly problemId: string;
  readonly problemStatus: 'DRAFT' | 'REVIEW' | 'PUBLISHED' | 'ARCHIVED';
  readonly languageId: string;
  readonly languageSlug: string;
  readonly languageIsActive: boolean;
  readonly sourceCode: string;
  readonly source: SubmissionSource;
  readonly mode: ExecutionMode;
  readonly status: SubmissionStatus;
  readonly judgeAttempts: number;
  readonly timeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly outputLimitBytes: number;
  readonly sourceSizeLimitBytes: number;
  readonly comparisonMode: ComparisonMode;
  readonly floatTolerance: number | null;
  readonly testCases: readonly JudgeTestCaseRecord[];
}

export interface SandboxResourceLimits {
  readonly cpuTimeLimitMs: number;
  readonly wallTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly outputLimitBytes: number;
  readonly maxProcesses: number;
  readonly maxOpenFiles: number;
  readonly tmpfsSizeMb: number;
}

export interface SandboxExecutionRequest {
  readonly executionId: string;
  readonly correlationId: string;
  readonly stage: 'compile' | 'run';
  readonly runtimeImage: string;
  readonly workDirName: string;
  readonly sourceFileName: string;
  readonly sourceCode: string;
  readonly argv: readonly string[];
  readonly stdin: string;
  readonly limits: SandboxResourceLimits;
}

export interface SandboxExecutionOutcome {
  readonly ok: boolean;
  readonly infraErrorCode?:
    'SANDBOX_UNAVAILABLE' | 'SANDBOX_STARTUP_FAILED' | 'SANDBOX_CRASH' | undefined;
  readonly infraErrorMessage?: string | undefined;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly executionTimeMs: number;
  readonly memoryUsedKb: number;
  readonly timedOut: boolean;
  readonly oomKilled: boolean;
  readonly outputLimitExceeded: boolean;
}

export interface JudgeTestCaseVerdictRecord {
  readonly testCaseId: string;
  readonly status: SubmissionStatus;
  readonly executionTimeMs: number | null;
  readonly memoryUsedKb: number | null;
  readonly actualOutput: string | null;
  readonly errorMessage: string | null;
}

export interface JudgeFinalizationInput {
  readonly submissionId: string;
  readonly finalStatus: SubmissionStatus;
  readonly score: number;
  readonly passedTests: number;
  readonly totalTests: number;
  readonly executionTimeMs: number | null;
  readonly memoryUsedKb: number | null;
  readonly errorMessage: string | null;
  readonly testResults: readonly JudgeTestCaseVerdictRecord[];
  readonly finishedAt: Date;
}
