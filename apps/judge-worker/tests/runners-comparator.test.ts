import { describe, expect, it } from 'vitest';
import {
  classifySingleTestOutcome,
  compareOutputs,
  evaluateAggregateVerdict,
  LanguageRunnerRegistry,
  PINNED_LANGUAGE_RUNTIMES,
  type SandboxExecutionOutcome,
  type SandboxExecutorPort,
} from '../src/index.js';

function makeOutcome(overrides: Partial<SandboxExecutionOutcome> = {}): SandboxExecutionOutcome {
  return {
    ok: true,
    exitCode: 0,
    signal: null,
    stdout: '42\n',
    stderr: '',
    executionTimeMs: 10,
    memoryUsedKb: 2048,
    timedOut: false,
    oomKilled: false,
    outputLimitExceeded: false,
    ...overrides,
  };
}

describe('Phase 8 — Modular Language Runners (C++20 & Node.js 22)', () => {
  it('exposes pinned non-floating runtime specs and compiles/runs through sandbox port', async () => {
    const registry = new LanguageRunnerRegistry();
    const cpp = registry.getRunner('cpp');
    const js = registry.getRunner('javascript');
    expect(cpp).not.toBeNull();
    expect(js).not.toBeNull();
    expect(registry.getRunner('ruby')).toBeNull();

    expect(PINNED_LANGUAGE_RUNTIMES.cpp.compilerOrRuntimeVersion).toBe('14.2.0');
    expect(PINNED_LANGUAGE_RUNTIMES.cpp.pinnedImage).not.toContain(':latest');
    expect(PINNED_LANGUAGE_RUNTIMES.javascript.compilerOrRuntimeVersion).toBe('22.14.0');
    expect(PINNED_LANGUAGE_RUNTIMES.javascript.pinnedImage).not.toContain(':latest');

    const stubSandbox: SandboxExecutorPort = {
      async checkAvailability() {
        return { available: true, mode: 'stub' };
      },
      async executeInSandbox(req) {
        if (req.stage === 'compile' && req.sourceCode.includes('SYNTAX_ERROR')) {
          return makeOutcome({ exitCode: 1, stderr: 'error: expected semicolon' });
        }
        return makeOutcome({ stdout: '1 2\n' });
      },
    };

    const failCompile = await cpp!.compile(stubSandbox, {
      executionId: 'exec-1',
      correlationId: 'corr-1',
      workDirName: 'work-1',
      sourceCode: 'SYNTAX_ERROR',
    });
    expect(failCompile.succeeded).toBe(false);
    expect(failCompile.infraFailure).toBe(false);
    expect(failCompile.stderr).toContain('expected semicolon');

    const okCompile = await js!.compile(stubSandbox, {
      executionId: 'exec-2',
      correlationId: 'corr-2',
      workDirName: 'work-2',
      sourceCode: 'console.log("1 2");',
    });
    expect(okCompile.succeeded).toBe(true);
  });
});

describe('Phase 8 — Deterministic Output Comparison Policies', () => {
  it('enforces EXACT, TRIM_WHITESPACE, TOKEN_WHITESPACE, FLOAT_TOLERANCE, and fail-closed CUSTOM_CHECKER', () => {
    // EXACT: normalizes CRLF -> LF, but rejects trailing space or missing trailing newline
    expect(compareOutputs('hello\r\nworld\r\n', 'hello\nworld\n', 'EXACT').matched).toBe(true);
    expect(compareOutputs('hello \nworld\n', 'hello\nworld\n', 'EXACT').matched).toBe(false);
    expect(compareOutputs('hello\nworld', 'hello\nworld\n', 'EXACT').matched).toBe(false);
    expect(compareOutputs('', '', 'EXACT').matched).toBe(true);
    expect(compareOutputs('', '1\n', 'EXACT').matched).toBe(false);

    // TRIM_WHITESPACE: trims trailing line spaces and EOF blank lines, preserves leading/internal spaces
    expect(compareOutputs('1 2   \n\n', '1 2\n', 'TRIM_WHITESPACE').matched).toBe(true);
    expect(compareOutputs('  1 2\n', '1 2\n', 'TRIM_WHITESPACE').matched).toBe(false);
    expect(compareOutputs('1  2\n', '1 2\n', 'TRIM_WHITESPACE').matched).toBe(false);

    // TOKEN_WHITESPACE: compares whitespace-delimited tokens in exact order
    expect(compareOutputs('1\n2   3\t4\n', '1 2 3 4', 'TOKEN_WHITESPACE').matched).toBe(true);
    expect(compareOutputs('1 2 4 3', '1 2 3 4', 'TOKEN_WHITESPACE').matched).toBe(false);

    // FLOAT_TOLERANCE: relative/absolute tolerance and NaN rejection
    expect(compareOutputs('3.1415926', '3.1415927', 'FLOAT_TOLERANCE', 1e-6).matched).toBe(true);
    expect(compareOutputs('3.14', '3.1415927', 'FLOAT_TOLERANCE', 1e-6).matched).toBe(false);
    expect(compareOutputs('NaN', '3.14', 'FLOAT_TOLERANCE', 1e-6).matched).toBe(false);

    // CUSTOM_CHECKER fails closed
    expect(compareOutputs('1', '1', 'CUSTOM_CHECKER').matched).toBe(false);
  });
});

describe('Phase 8 — Verdict Classification, Precedence & Partial Test Protection', () => {
  it('classifies MLE, TLE, OLE, RTE, WA, ACCEPTED, and INTERNAL_ERROR deterministically', () => {
    const mle = classifySingleTestOutcome({
      testCaseId: 'tc-1',
      outcome: makeOutcome({ oomKilled: true, exitCode: 137 }),
      expectedOutput: '42\n',
      comparisonMode: 'TRIM_WHITESPACE',
      floatTolerance: null,
      isPublic: true,
    });
    expect(mle.status).toBe('MEMORY_LIMIT_EXCEEDED');

    const tle = classifySingleTestOutcome({
      testCaseId: 'tc-2',
      outcome: makeOutcome({ timedOut: true, exitCode: null }),
      expectedOutput: '42\n',
      comparisonMode: 'TRIM_WHITESPACE',
      floatTolerance: null,
      isPublic: true,
    });
    expect(tle.status).toBe('TIME_LIMIT_EXCEEDED');

    const ole = classifySingleTestOutcome({
      testCaseId: 'tc-3',
      outcome: makeOutcome({ outputLimitExceeded: true }),
      expectedOutput: '42\n',
      comparisonMode: 'TRIM_WHITESPACE',
      floatTolerance: null,
      isPublic: true,
    });
    expect(ole.status).toBe('OUTPUT_LIMIT_EXCEEDED');

    const rte = classifySingleTestOutcome({
      testCaseId: 'tc-4',
      outcome: makeOutcome({ exitCode: 139, signal: 'SIGSEGV' }),
      expectedOutput: '42\n',
      comparisonMode: 'TRIM_WHITESPACE',
      floatTolerance: null,
      isPublic: true,
    });
    expect(rte.status).toBe('RUNTIME_ERROR');

    // Sandbox infrastructure failure MUST NEVER become WRONG_ANSWER
    const infra = classifySingleTestOutcome({
      testCaseId: 'tc-5',
      outcome: makeOutcome({ ok: false, infraErrorCode: 'SANDBOX_UNAVAILABLE' }),
      expectedOutput: '42\n',
      comparisonMode: 'TRIM_WHITESPACE',
      floatTolerance: null,
      isPublic: true,
    });
    expect(infra.status).toBe('INTERNAL_ERROR');
  });

  it('enforces verdict precedence and refuses ACCEPTED on partial or empty test suites', () => {
    // Partial test completion (1 of 2 expected tests) -> INTERNAL_ERROR, never ACCEPTED
    const partial = evaluateAggregateVerdict({
      expectedTotalTests: 2,
      testResults: [
        {
          testCaseId: 'tc-1',
          status: 'ACCEPTED',
          executionTimeMs: 5,
          memoryUsedKb: 1024,
          actualOutput: '1\n',
          errorMessage: null,
        },
      ],
    });
    expect(partial.finalStatus).toBe('INTERNAL_ERROR');
    expect(partial.score).toBe(0);

    // Mixed WA + TLE + MLE -> MLE wins precedence
    const precedence = evaluateAggregateVerdict({
      expectedTotalTests: 3,
      testResults: [
        {
          testCaseId: 'tc-1',
          status: 'WRONG_ANSWER',
          executionTimeMs: 10,
          memoryUsedKb: 2048,
          actualOutput: null,
          errorMessage: 'Mismatch',
        },
        {
          testCaseId: 'tc-2',
          status: 'TIME_LIMIT_EXCEEDED',
          executionTimeMs: 1500,
          memoryUsedKb: 2048,
          actualOutput: null,
          errorMessage: 'TLE',
        },
        {
          testCaseId: 'tc-3',
          status: 'MEMORY_LIMIT_EXCEEDED',
          executionTimeMs: 50,
          memoryUsedKb: 262144,
          actualOutput: null,
          errorMessage: 'MLE',
        },
      ],
    });
    expect(precedence.finalStatus).toBe('MEMORY_LIMIT_EXCEEDED');
    expect(precedence.maxExecutionTimeMs).toBe(1500);
    expect(precedence.maxMemoryUsedKb).toBe(262144);
  });
});
