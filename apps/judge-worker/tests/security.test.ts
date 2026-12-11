import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertAllowlistedSourceFileName,
  assertBoundedPayloadSizes,
  assertHardenedSandboxSpec,
  assertSafeArgv,
  buildHardenedContainerSpec,
  createJudgeLogger,
  MAX_SOURCE_BYTES,
  MAX_STDIN_BYTES,
  parseAndValidateJudgeJobMessage,
  resolveSafeWorkspacePath,
  SandboxPolicyViolationError,
  WorkspaceSecurityError,
} from '../src/index.js';

describe('Phases 6â€“8 Security Boundary Verification', () => {
  it('blocks command injection, shell invocation, null bytes, and unallowlisted filenames', () => {
    expect(() => assertSafeArgv(['/bin/sh', '-c', 'cat /etc/passwd'])).toThrow(
      WorkspaceSecurityError,
    );
    expect(() => assertSafeArgv(['bash', '-c', 'id'])).toThrow(WorkspaceSecurityError);
    expect(() => assertSafeArgv(['cmd.exe', '/c', 'whoami'])).toThrow(WorkspaceSecurityError);
    expect(() => assertSafeArgv(['/usr/bin/g++', 'main.cpp\u0000;id'])).toThrow(
      WorkspaceSecurityError,
    );
    expect(() => assertAllowlistedSourceFileName('../../etc/passwd')).toThrow(
      WorkspaceSecurityError,
    );
    expect(() => assertAllowlistedSourceFileName('evil.sh')).toThrow(WorkspaceSecurityError);
  });

  it('blocks path traversal and symlink escapes out of isolated workspaces', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'devarena-sec-'));
    const outsideDir = mkdtempSync(join(tmpdir(), 'devarena-outside-'));
    try {
      const linkPath = join(tempRoot, 'escape-link');
      symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

      expect(() => resolveSafeWorkspacePath(tempRoot, '../etc/passwd')).toThrow(
        WorkspaceSecurityError,
      );
      expect(() => resolveSafeWorkspacePath(tempRoot, '/etc/shadow')).toThrow(
        WorkspaceSecurityError,
      );
      expect(() => resolveSafeWorkspacePath(tempRoot, 'main.cpp\u0000')).toThrow(
        WorkspaceSecurityError,
      );
      expect(() => resolveSafeWorkspacePath(tempRoot, 'escape-link')).toThrow(
        WorkspaceSecurityError,
      );

      // Legitimate allowlisted file inside workspace resolves safely
      const safePath = resolveSafeWorkspacePath(tempRoot, 'main.cpp');
      expect(safePath.startsWith(tempRoot)).toBe(true);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it('rejects oversized source code and oversized stdin payloads', () => {
    expect(() => assertBoundedPayloadSizes('a'.repeat(MAX_SOURCE_BYTES + 1), '')).toThrow(
      WorkspaceSecurityError,
    );
    expect(() =>
      assertBoundedPayloadSizes('int main(){}', 'x'.repeat(MAX_STDIN_BYTES + 1)),
    ).toThrow(WorkspaceSecurityError);
  });

  it('enforces hardened container policy (no root, no network, no privileged, no secrets, no floating tags)', () => {
    const validSpec = buildHardenedContainerSpec({
      executionId: 'exec-1',
      correlationId: 'corr-1',
      stage: 'run',
      runtimeImage: 'devarena/judge-cpp:14.2.0-bookworm',
      workDirName: 'work-1',
      sourceFileName: 'main.cpp',
      sourceCode: 'int main() { return 0; }',
      argv: ['/work/solution'],
      stdin: '1 2\n',
      limits: {
        cpuTimeLimitMs: 1500,
        wallTimeLimitMs: 1750,
        memoryLimitMb: 256,
        outputLimitBytes: 1048576,
        maxProcesses: 16,
        maxOpenFiles: 32,
        tmpfsSizeMb: 32,
      },
    });
    expect(validSpec.networkMode).toBe('none');
    expect(validSpec.privileged).toBe(false);
    expect(validSpec.nonRootUser).toBe('65534:65534');
    expect(validSpec.hostMounts).toEqual([]);

    // Reject floating :latest tag
    expect(() =>
      buildHardenedContainerSpec({
        executionId: 'exec-2',
        correlationId: 'corr-2',
        stage: 'run',
        runtimeImage: 'devarena/judge-cpp:latest',
        workDirName: 'work-2',
        sourceFileName: 'main.cpp',
        sourceCode: 'int main() {}',
        argv: ['/work/solution'],
        stdin: '',
        limits: {
          cpuTimeLimitMs: 1500,
          wallTimeLimitMs: 1750,
          memoryLimitMb: 256,
          outputLimitBytes: 1048576,
          maxProcesses: 16,
          maxOpenFiles: 32,
          tmpfsSizeMb: 32,
        },
      }),
    ).toThrow(SandboxPolicyViolationError);

    // Reject tampered container specs (privileged, host network, leaked secrets, docker socket)
    expect(() =>
      assertHardenedSandboxSpec({
        ...validSpec,
        cleanEnvironment: { ...validSpec.cleanEnvironment, DATABASE_URL: 'postgresql://secret' },
      }),
    ).toThrow(SandboxPolicyViolationError);

    expect(() =>
      assertHardenedSandboxSpec({
        ...validSpec,
        argv: ['/work/solution', '/var/run/docker.sock'],
      }),
    ).toThrow(SandboxPolicyViolationError);
  });

  it('prevents log injection and redacts secrets, source code, and hidden test cases in logs', () => {
    const output: string[] = [];
    const logger = createJudgeLogger((line) => output.push(line));

    logger.log('info', 'submission_event\n{"forged":"admin"}', {
      correlationId: 'corr-1\r\nFAKE_LINE',
      details: {
        database_url: 'postgresql://user:pass@rds/db',
        sourceCode: 'int main() { /* secret */ }',
        expectedOutput: 'HIDDEN_ANSWER_999',
        safeMetric: 42,
      },
    });

    expect(output).toHaveLength(1);
    const line = output[0] ?? '';
    expect(line).not.toContain('\n');
    expect(line).not.toContain('\r');
    expect(line).not.toContain('postgresql://user:pass@rds/db');
    expect(line).not.toContain('HIDDEN_ANSWER_999');
    expect(line).toContain('[REDACTED]');
    expect(line).toContain('"safeMetric":42');
  });

  it('rejects forged authority fields in queue job messages', () => {
    expect(() =>
      parseAndValidateJudgeJobMessage(
        JSON.stringify({
          jobVersion: 1,
          submissionId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
          problemId: '10000000-0000-4000-8000-000000000001',
          languageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          source: 'SUBMIT',
          mode: 'PRACTICE',
          queuedAt: '2026-12-07T10:00:00.000Z',
          correlationId: 'corr-1',
          sourceCode: 'forged code',
        }),
      ),
    ).toThrow();
  });
});
