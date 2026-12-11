import type { SandboxExecutorPort } from '../sandbox/sandbox.port.js';
import type {
  SandboxExecutionOutcome,
  SandboxExecutionRequest,
  SandboxResourceLimits,
  SupportedLanguageSlug,
} from '../types.js';

export interface PinnedLanguageRuntimeSpec {
  readonly slug: SupportedLanguageSlug;
  readonly displayName: string;
  readonly compilerOrRuntimeVersion: string;
  readonly pinnedImage: string;
  readonly sourceFileName: 'main.cpp' | 'solution.mjs';
  readonly compileArgv: readonly string[];
  readonly runArgv: readonly string[];
  readonly compileLimits: SandboxResourceLimits;
  readonly defaultRunMaxProcesses: number;
  readonly defaultRunMaxOpenFiles: number;
  readonly defaultTmpfsSizeMb: number;
}

export interface LanguageRunnerCompileResult {
  readonly succeeded: boolean;
  readonly infraFailure: boolean;
  readonly stderr: string;
  readonly outcome: SandboxExecutionOutcome;
}

export interface LanguageRunner {
  readonly spec: PinnedLanguageRuntimeSpec;
  compile(
    sandbox: SandboxExecutorPort,
    params: {
      readonly executionId: string;
      readonly correlationId: string;
      readonly workDirName: string;
      readonly sourceCode: string;
    },
  ): Promise<LanguageRunnerCompileResult>;
  runTestCase(
    sandbox: SandboxExecutorPort,
    params: {
      readonly executionId: string;
      readonly correlationId: string;
      readonly workDirName: string;
      readonly sourceCode: string;
      readonly stdin: string;
      readonly timeLimitMs: number;
      readonly memoryLimitMb: number;
      readonly outputLimitBytes: number;
    },
  ): Promise<SandboxExecutionOutcome>;
}

const MAX_COMPILER_STDERR_CHARS = 8192;

function truncateCompilerError(stderr: string): string {
  const trimmed = stderr.trim();
  if (trimmed.length <= MAX_COMPILER_STDERR_CHARS) {
    return trimmed;
  }
  return `${trimmed.slice(0, MAX_COMPILER_STDERR_CHARS)}\n...[compiler output truncated]`;
}

export const PINNED_LANGUAGE_RUNTIMES: Readonly<
  Record<SupportedLanguageSlug, PinnedLanguageRuntimeSpec>
> = {
  cpp: {
    slug: 'cpp',
    displayName: 'C++20 (GCC 14.2.0)',
    compilerOrRuntimeVersion: '14.2.0',
    pinnedImage: 'devarena/judge-cpp:14.2.0-bookworm',
    sourceFileName: 'main.cpp',
    compileArgv: [
      '/usr/bin/g++',
      '-std=c++20',
      '-O2',
      '-pipe',
      '-o',
      '/work/solution',
      '/work/main.cpp',
    ],
    runArgv: ['/work/solution'],
    compileLimits: {
      cpuTimeLimitMs: 10_000,
      wallTimeLimitMs: 12_000,
      memoryLimitMb: 512,
      outputLimitBytes: 262_144,
      maxProcesses: 32,
      maxOpenFiles: 64,
      tmpfsSizeMb: 32,
    },
    defaultRunMaxProcesses: 16,
    defaultRunMaxOpenFiles: 32,
    defaultTmpfsSizeMb: 32,
  },
  javascript: {
    slug: 'javascript',
    displayName: 'JavaScript (Node.js 22.14.0 LTS)',
    compilerOrRuntimeVersion: '22.14.0',
    pinnedImage: 'devarena/judge-node:22.14.0-bookworm',
    sourceFileName: 'solution.mjs',
    compileArgv: ['/usr/bin/node', '--check', '/work/solution.mjs'],
    runArgv: [
      '/usr/bin/node',
      '--max-old-space-size=192',
      '--disallow-code-generation-from-strings',
      '/work/solution.mjs',
    ],
    compileLimits: {
      cpuTimeLimitMs: 5_000,
      wallTimeLimitMs: 6_000,
      memoryLimitMb: 256,
      outputLimitBytes: 131_072,
      maxProcesses: 16,
      maxOpenFiles: 32,
      tmpfsSizeMb: 16,
    },
    defaultRunMaxProcesses: 16,
    defaultRunMaxOpenFiles: 32,
    defaultTmpfsSizeMb: 16,
  },
};

function createRunnerFromSpec(spec: PinnedLanguageRuntimeSpec): LanguageRunner {
  return {
    spec,
    async compile(sandbox, params): Promise<LanguageRunnerCompileResult> {
      const request: SandboxExecutionRequest = {
        executionId: `${params.executionId}-compile`,
        correlationId: params.correlationId,
        stage: 'compile',
        runtimeImage: spec.pinnedImage,
        workDirName: params.workDirName,
        sourceFileName: spec.sourceFileName,
        sourceCode: params.sourceCode,
        argv: spec.compileArgv,
        stdin: '',
        limits: spec.compileLimits,
      };

      const outcome = await sandbox.executeInSandbox(request);
      if (!outcome.ok || outcome.infraErrorCode !== undefined) {
        return {
          succeeded: false,
          infraFailure: true,
          stderr: 'Isolated compilation sandbox unavailable.',
          outcome,
        };
      }

      const succeeded =
        outcome.exitCode === 0 &&
        outcome.signal === null &&
        !outcome.timedOut &&
        !outcome.oomKilled &&
        !outcome.outputLimitExceeded;

      return {
        succeeded,
        infraFailure: false,
        stderr: succeeded
          ? ''
          : truncateCompilerError(
              outcome.stderr ||
                (outcome.timedOut
                  ? 'Compilation exceeded time limit.'
                  : outcome.oomKilled
                    ? 'Compilation exceeded memory limit.'
                    : 'Compilation failed.'),
            ),
        outcome,
      };
    },

    async runTestCase(sandbox, params): Promise<SandboxExecutionOutcome> {
      const clampedCpuMs = Math.max(100, Math.min(params.timeLimitMs, 15_000));
      const clampedMemMb = Math.max(16, Math.min(params.memoryLimitMb, 1024));
      const clampedOutputBytes = Math.max(1024, Math.min(params.outputLimitBytes, 16_777_216));

      const request: SandboxExecutionRequest = {
        executionId: params.executionId,
        correlationId: params.correlationId,
        stage: 'run',
        runtimeImage: spec.pinnedImage,
        workDirName: params.workDirName,
        sourceFileName: spec.sourceFileName,
        sourceCode: params.sourceCode,
        argv: spec.runArgv,
        stdin: params.stdin,
        limits: {
          cpuTimeLimitMs: clampedCpuMs,
          wallTimeLimitMs: Math.min(clampedCpuMs + 250, 15_500),
          memoryLimitMb: clampedMemMb,
          outputLimitBytes: clampedOutputBytes,
          maxProcesses: spec.defaultRunMaxProcesses,
          maxOpenFiles: spec.defaultRunMaxOpenFiles,
          tmpfsSizeMb: spec.defaultTmpfsSizeMb,
        },
      };

      return await sandbox.executeInSandbox(request);
    },
  };
}

export class LanguageRunnerRegistry {
  private readonly runners = new Map<string, LanguageRunner>();

  public constructor() {
    this.runners.set('cpp', createRunnerFromSpec(PINNED_LANGUAGE_RUNTIMES.cpp));
    this.runners.set('javascript', createRunnerFromSpec(PINNED_LANGUAGE_RUNTIMES.javascript));
  }

  public getRunner(languageSlug: string): LanguageRunner | null {
    return this.runners.get(languageSlug.trim().toLowerCase()) ?? null;
  }

  public listSupportedSpecs(): readonly PinnedLanguageRuntimeSpec[] {
    return Array.from(this.runners.values()).map((r) => r.spec);
  }
}
