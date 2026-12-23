import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  buildDockerRunArgs,
  buildHardenedContainerSpec,
  buildMinimalDockerCliEnv,
  createSandboxExecutor,
  createWorkerHealthServer,
  DockerHardenedSandboxExecutor,
  FailClosedSandboxExecutor,
  NodeChildProcessRunner,
  WorkerMetricsRegistry,
  type ProcessRunnerPort,
  type SandboxExecutionRequest,
} from '../src/index.js';

function makeSampleRequest(
  overrides: Partial<SandboxExecutionRequest> = {},
): SandboxExecutionRequest {
  return {
    executionId: 'exec-12345678',
    correlationId: 'corr-12345678',
    stage: 'run',
    runtimeImage: 'devarena/judge-node:22.14.0',
    workDirName: 'job-1',
    sourceFileName: 'solution.mjs',
    sourceCode: 'console.log("42");',
    argv: ['node', '/work/solution.mjs'],
    stdin: '1 2\n',
    limits: {
      cpuTimeLimitMs: 1_000,
      wallTimeLimitMs: 2_000,
      memoryLimitMb: 256,
      outputLimitBytes: 65_536,
      maxProcesses: 16,
      maxOpenFiles: 64,
      tmpfsSizeMb: 32,
    },
    ...overrides,
  };
}

describe('Phase 12 — Hardened Docker Sandbox & Worker Observability', () => {
  it('constructs a strict minimal allowlisted Docker CLI env without host secrets', () => {
    const poisonedHostEnv: Record<string, string> = {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      DOCKER_HOST: 'unix:///var/run/docker.sock',
      DOCKER_CONTEXT: 'default',
      DOCKER_TLS_VERIFY: '1',
      DOCKER_CERT_PATH: '/etc/docker/certs',
      HOME: '/home/worker',
      XDG_RUNTIME_DIR: '/run/user/1000',
      SYSTEMROOT: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\worker',
      DATABASE_URL: 'postgresql://secret:secret@db:5432/devarena',
      SESSION_SECRET: 'super-secret-session-key',
      AWS_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      AWS_SECRET_ACCESS_KEY: 'secret-aws-key',
      SQS_QUEUE_URL: 'https://sqs.ap-south-1.amazonaws.com/123456/queue',
      METRICS_AUTH_TOKEN: 'metrics-secret',
      REDIS_URL: 'redis://:secret@redis:6379',
    };

    const linuxEnv = buildMinimalDockerCliEnv(poisonedHostEnv, 'linux');
    expect(linuxEnv).toEqual({
      PATH: '/usr/local/bin:/usr/bin:/bin',
      DOCKER_HOST: 'unix:///var/run/docker.sock',
      DOCKER_CONTEXT: 'default',
      DOCKER_TLS_VERIFY: '1',
      DOCKER_CERT_PATH: '/etc/docker/certs',
      HOME: '/home/worker',
      XDG_RUNTIME_DIR: '/run/user/1000',
    });
    expect(linuxEnv.DATABASE_URL).toBeUndefined();
    expect(linuxEnv.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(linuxEnv.SYSTEMROOT).toBeUndefined();

    const winEnv = buildMinimalDockerCliEnv(poisonedHostEnv, 'win32');
    expect(winEnv).toEqual({
      PATH: '/usr/local/bin:/usr/bin:/bin',
      DOCKER_HOST: 'unix:///var/run/docker.sock',
      DOCKER_CONTEXT: 'default',
      DOCKER_TLS_VERIFY: '1',
      DOCKER_CERT_PATH: '/etc/docker/certs',
      SYSTEMROOT: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\worker',
    });
    expect(winEnv.DATABASE_URL).toBeUndefined();
    expect(winEnv.SESSION_SECRET).toBeUndefined();
    expect(winEnv.HOME).toBeUndefined();
  });

  it('proves NodeChildProcessRunner passes only the allowlisted env to spawned child processes', async () => {
    const runner = new NodeChildProcessRunner();
    const sentinelKey = 'DEVARENA_HOST_SECRET_SHOULD_NOT_LEAK';
    process.env[sentinelKey] = 'top-secret-credential';

    try {
      const explicitEnv: Record<string, string> = {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        ...(process.platform === 'win32' && process.env.SYSTEMROOT
          ? { SYSTEMROOT: process.env.SYSTEMROOT }
          : {}),
        DOCKER_CONTEXT: 'devarena-test',
      };

      const result = await runner.run({
        command: process.execPath,
        args: ['-e', 'process.stdout.write(JSON.stringify(process.env))'],
        stdin: '',
        timeoutMs: 5_000,
        maxOutputBytes: 32_768,
        env: explicitEnv,
      });

      expect(result.exitCode).toBe(0);
      const childEnv = JSON.parse(result.stdout) as Record<string, string>;
      expect(childEnv[sentinelKey]).toBeUndefined();
      expect(childEnv.DOCKER_CONTEXT).toBe('devarena-test');
      expect(childEnv.DATABASE_URL).toBeUndefined();
      expect(childEnv.SESSION_SECRET).toBeUndefined();
      expect(childEnv.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    } finally {
      delete process.env[sentinelKey];
    }
  });

  it('builds strict hardened docker run args with zero host mounts or privileges', () => {
    const spec = buildHardenedContainerSpec(makeSampleRequest(), '/etc/devarena/seccomp.json');
    const args = buildDockerRunArgs(spec, 'devarena-sbx-test1');

    expect(args).toContain('--rm');
    expect(args).toContain('--init');
    expect(args).toContain('--user');
    expect(args).toContain('65534:65534');
    expect(args).toContain('--network=none');
    expect(args).toContain('--read-only');
    expect(args).toContain('--cap-drop=ALL');
    expect(args).toContain('--security-opt=no-new-privileges:true');
    expect(args).toContain('--security-opt=seccomp=/etc/devarena/seccomp.json');
    expect(args).toContain('--pids-limit=16');
    expect(args).toContain('--memory=256m');
    expect(args).toContain('--memory-swap=256m');
    expect(args).not.toContain('--privileged');
    expect(args).not.toContain('-v');
    expect(args).not.toContain('--volume');
    expect(args.join(' ')).not.toContain('docker.sock');
  });

  it('fails closed when seccomp profile is missing or docker binary is unavailable', async () => {
    const missingSeccompExecutor = new DockerHardenedSandboxExecutor({
      seccompProfilePath: '/nonexistent/seccomp.json',
      fileExistsFn: () => false,
    });

    const availability = await missingSeccompExecutor.checkAvailability();
    expect(availability.available).toBe(false);
    expect(availability.reason).toContain('Seccomp profile not found');

    const outcome = await missingSeccompExecutor.executeInSandbox(makeSampleRequest());
    expect(outcome.ok).toBe(false);
    expect(outcome.infraErrorCode).toBe('SANDBOX_UNAVAILABLE');

    const missingDockerRunner: ProcessRunnerPort = {
      async run() {
        return {
          exitCode: null,
          signal: null,
          stdout: '',
          stderr: '',
          executionTimeMs: 5,
          timedOut: false,
          outputLimitExceeded: false,
          spawnErrorCode: 'ENOENT',
          spawnErrorMessage: 'spawn docker ENOENT',
        };
      },
    };
    const missingDockerExecutor = new DockerHardenedSandboxExecutor({
      fileExistsFn: () => true,
      processRunner: missingDockerRunner,
    });
    const dockerMissingOutcome = await missingDockerExecutor.executeInSandbox(makeSampleRequest());
    expect(dockerMissingOutcome.ok).toBe(false);
    expect(dockerMissingOutcome.infraErrorCode).toBe('SANDBOX_UNAVAILABLE');
  });

  it('captures stdout, OOM kills (exit 137), and forces awaited container removal on BOTH timeout and output-limit exceeded', async () => {
    const invokedCommands: Array<{
      command: string;
      args: readonly string[];
      env: Readonly<Record<string, string>> | undefined;
    }> = [];

    const mockRunner: ProcessRunnerPort = {
      async run(options) {
        invokedCommands.push({ command: options.command, args: options.args, env: options.env });
        if (options.args[0] === 'run' && options.stdin === 'oom') {
          return {
            exitCode: 137,
            signal: null,
            stdout: '',
            stderr: 'Killed',
            executionTimeMs: 120,
            timedOut: false,
            outputLimitExceeded: false,
          };
        }
        if (options.args[0] === 'run' && options.stdin === 'timeout') {
          options.onAbort?.('timeout');
          return {
            exitCode: null,
            signal: 'SIGKILL',
            stdout: '',
            stderr: '',
            executionTimeMs: 2_000,
            timedOut: true,
            outputLimitExceeded: false,
          };
        }
        if (options.args[0] === 'run' && options.stdin === 'output_flood') {
          options.onAbort?.('output_limit');
          return {
            exitCode: null,
            signal: 'SIGKILL',
            stdout: 'A'.repeat(64),
            stderr: '',
            executionTimeMs: 40,
            timedOut: false,
            outputLimitExceeded: true,
          };
        }
        return {
          exitCode: 0,
          signal: null,
          stdout: '42\n',
          stderr: '',
          executionTimeMs: 18,
          timedOut: false,
          outputLimitExceeded: false,
        };
      },
    };

    const minimalEnv = { PATH: '/usr/bin:/bin' };
    const executor = new DockerHardenedSandboxExecutor({
      fileExistsFn: () => true,
      processRunner: mockRunner,
      cliEnv: minimalEnv,
    });

    const okResult = await executor.executeInSandbox(makeSampleRequest());
    expect(okResult.ok).toBe(true);
    expect(okResult.exitCode).toBe(0);
    expect(okResult.stdout).toBe('42\n');
    expect(okResult.oomKilled).toBe(false);

    const oomResult = await executor.executeInSandbox(makeSampleRequest({ stdin: 'oom' }));
    expect(oomResult.ok).toBe(true);
    expect(oomResult.oomKilled).toBe(true);
    expect(oomResult.memoryUsedKb).toBe(256 * 1024);

    const timeoutResult = await executor.executeInSandbox(
      makeSampleRequest({ executionId: 'exec-timeout-1', stdin: 'timeout' }),
    );
    expect(timeoutResult.ok).toBe(true);
    expect(timeoutResult.timedOut).toBe(true);
    const timeoutRmCalls = invokedCommands.filter(
      (c) =>
        c.args[0] === 'rm' && c.args[1] === '-f' && c.args[2] === 'devarena-sbx-exec-timeout-1',
    );
    expect(timeoutRmCalls).toHaveLength(1);
    expect(timeoutRmCalls[0]?.env).toEqual(minimalEnv);

    const floodResult = await executor.executeInSandbox(
      makeSampleRequest({ executionId: 'exec-flood-1', stdin: 'output_flood' }),
    );
    expect(floodResult.ok).toBe(true);
    expect(floodResult.outputLimitExceeded).toBe(true);
    const floodRmCalls = invokedCommands.filter(
      (c) => c.args[0] === 'rm' && c.args[1] === '-f' && c.args[2] === 'devarena-sbx-exec-flood-1',
    );
    expect(floodRmCalls).toHaveLength(1);
    expect(floodRmCalls[0]?.env).toEqual(minimalEnv);
  });

  it('selects executor strictly via createSandboxExecutor factory', () => {
    const dockerExec = createSandboxExecutor({
      SANDBOX_MODE: 'docker_hardened',
      SANDBOX_SECCOMP_PROFILE_PATH: 'infra/judge/seccomp-profile.json',
    });
    expect(dockerExec).toBeInstanceOf(DockerHardenedSandboxExecutor);

    const failClosedExec = createSandboxExecutor({
      SANDBOX_MODE: 'fail_closed',
      SANDBOX_SECCOMP_PROFILE_PATH: 'infra/judge/seccomp-profile.json',
    });
    expect(failClosedExec).toBeInstanceOf(FailClosedSandboxExecutor);

    const nsjailExec = createSandboxExecutor({
      SANDBOX_MODE: 'nsjail_linux',
      SANDBOX_SECCOMP_PROFILE_PATH: 'infra/judge/seccomp-profile.json',
    });
    expect(nsjailExec).toBeInstanceOf(FailClosedSandboxExecutor);
  });

  it('exposes /health, /ready, and token-protected /metrics on worker health server', async () => {
    const metrics = new WorkerMetricsRegistry();
    metrics.incrementActiveJobs();
    metrics.recordJobCompleted('ACCEPTED', 45);
    metrics.decrementActiveJobs();
    metrics.recordDeadLetter();

    let sandboxAvailable = true;
    const server = createWorkerHealthServer({
      getHealthState: () => ({
        service: 'judge-worker',
        status: 'ok',
        ready: true,
        queueConfigured: true,
      }),
      checkSandboxAvailability: async () => ({
        available: sandboxAvailable,
        mode: 'docker_hardened',
      }),
      metricsRegistry: metrics,
      isProduction: true,
      metricsAuthToken: 'worker-metrics-secret-token',
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);

      const readyUpRes = await fetch(`${baseUrl}/ready`);
      expect(readyUpRes.status).toBe(200);

      sandboxAvailable = false;
      const readyDownRes = await fetch(`${baseUrl}/ready`);
      expect(readyDownRes.status).toBe(503);

      const unauthMetrics = await fetch(`${baseUrl}/metrics`);
      expect(unauthMetrics.status).toBe(401);

      const authMetrics = await fetch(`${baseUrl}/metrics`, {
        headers: { Authorization: 'Bearer worker-metrics-secret-token' },
      });
      expect(authMetrics.status).toBe(200);
      const text = await authMetrics.text();
      expect(text).toContain('devarena_judge_jobs_processed_total 1');
      expect(text).toContain('devarena_judge_verdicts_total{status="ACCEPTED"} 1');
      expect(text).toContain('devarena_judge_dlq_total 1');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
