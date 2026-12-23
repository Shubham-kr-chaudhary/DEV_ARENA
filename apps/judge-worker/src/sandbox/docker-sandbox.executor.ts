import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SandboxExecutionOutcome, SandboxExecutionRequest } from '../types.js';
import {
  assertHardenedSandboxSpec,
  buildHardenedContainerSpec,
  type HardenedContainerSpec,
} from './hardened-spec.js';
import type { SandboxAvailabilityResult, SandboxExecutorPort } from './sandbox.port.js';

export type ProcessAbortReason = 'timeout' | 'output_limit';

export const DOCKER_CLI_COMMON_ALLOWED_ENV_KEYS = [
  'PATH',
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DOCKER_TLS_VERIFY',
  'DOCKER_CERT_PATH',
] as const;

export const DOCKER_CLI_POSIX_ALLOWED_ENV_KEYS = ['HOME', 'XDG_RUNTIME_DIR'] as const;
export const DOCKER_CLI_WINDOWS_ALLOWED_ENV_KEYS = ['SYSTEMROOT', 'USERPROFILE'] as const;

/**
 * Constructs a minimal, strictly allowlisted environment object for spawning the
 * local `docker` CLI process without inheriting arbitrary host worker variables
 * (such as `DATABASE_URL`, `SESSION_SECRET`, `AWS_*`, `SQS_*`, or `METRICS_AUTH_TOKEN`).
 *
 * Inside the sandbox container itself, `buildDockerRunArgs` separately enforces a
 * clean 3-variable environment (`PATH`, `HOME=/work`, `LANG=C.UTF-8`) via `--env`
 * so submitted user code never sees even these Docker CLI variables.
 */
export function buildMinimalDockerCliEnv(
  sourceEnv: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): Readonly<Record<string, string>> {
  const allowedKeys: readonly string[] =
    platform === 'win32'
      ? [...DOCKER_CLI_COMMON_ALLOWED_ENV_KEYS, ...DOCKER_CLI_WINDOWS_ALLOWED_ENV_KEYS]
      : [...DOCKER_CLI_COMMON_ALLOWED_ENV_KEYS, ...DOCKER_CLI_POSIX_ALLOWED_ENV_KEYS];

  const env: Record<string, string> = {};
  for (const key of allowedKeys) {
    const rawValue = sourceEnv[key];
    if (typeof rawValue === 'string' && rawValue.trim().length > 0) {
      env[key] = rawValue;
    }
  }

  if (!env.PATH) {
    env.PATH = '/usr/bin:/bin';
  }

  return env;
}

export interface ProcessRunResult {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly executionTimeMs: number;
  readonly timedOut: boolean;
  readonly outputLimitExceeded: boolean;
  readonly spawnErrorCode?: string | undefined;
  readonly spawnErrorMessage?: string | undefined;
}

export interface ProcessRunnerPort {
  run(options: {
    readonly command: string;
    readonly args: readonly string[];
    readonly stdin: string;
    readonly timeoutMs: number;
    readonly maxOutputBytes: number;
    readonly env?: Readonly<Record<string, string>> | undefined;
    readonly onAbort?: ((reason: ProcessAbortReason) => void) | undefined;
  }): Promise<ProcessRunResult>;
}

/**
 * Default Node.js `child_process` runner.
 *
 * Security invariants:
 * - ALWAYS spawns with `shell: false`.
 * - ALWAYS passes an explicit minimal allowlisted `env` (never blindly inherits `process.env`).
 * - Triggers `onAbort` on BOTH wall-clock timeout and stdout/stderr output-limit exceeded so
 *   callers can force-remove backing containers immediately.
 */
export class NodeChildProcessRunner implements ProcessRunnerPort {
  public async run(options: {
    readonly command: string;
    readonly args: readonly string[];
    readonly stdin: string;
    readonly timeoutMs: number;
    readonly maxOutputBytes: number;
    readonly env?: Readonly<Record<string, string>> | undefined;
    readonly onAbort?: ((reason: ProcessAbortReason) => void) | undefined;
  }): Promise<ProcessRunResult> {
    const startedAt = Date.now();
    const resolvedEnv: NodeJS.ProcessEnv = options.env
      ? { ...options.env }
      : { ...buildMinimalDockerCliEnv() };

    return new Promise<ProcessRunResult>((resolvePromise) => {
      let stdoutBytes = 0;
      let stderrBytes = 0;
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let timedOut = false;
      let outputLimitExceeded = false;
      let abortNotified = false;
      let settled = false;

      const child = spawn(options.command, [...options.args], {
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: resolvedEnv,
      });

      const triggerAbort = (reason: ProcessAbortReason): void => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Child process may have already exited
        }
        if (!abortNotified) {
          abortNotified = true;
          options.onAbort?.(reason);
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        triggerAbort('timeout');
      }, options.timeoutMs);

      const finish = (
        exitCode: number | null,
        signal: string | null,
        spawnErrorCode?: string,
        spawnErrorMessage?: string,
      ): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolvePromise({
          exitCode,
          signal,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          executionTimeMs: Math.max(0, Date.now() - startedAt),
          timedOut,
          outputLimitExceeded,
          ...(spawnErrorCode !== undefined ? { spawnErrorCode } : {}),
          ...(spawnErrorMessage !== undefined ? { spawnErrorMessage } : {}),
        });
      };

      child.on('error', (error: NodeJS.ErrnoException) => {
        finish(null, null, error.code ?? 'SPAWN_ERROR', error.message);
      });

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdoutBytes + chunk.length > options.maxOutputBytes) {
          const allowed = Math.max(0, options.maxOutputBytes - stdoutBytes);
          if (allowed > 0) {
            stdoutChunks.push(chunk.subarray(0, allowed));
            stdoutBytes += allowed;
          }
          outputLimitExceeded = true;
          triggerAbort('output_limit');
          return;
        }
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      });

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrBytes + chunk.length > options.maxOutputBytes) {
          const allowed = Math.max(0, options.maxOutputBytes - stderrBytes);
          if (allowed > 0) {
            stderrChunks.push(chunk.subarray(0, allowed));
            stderrBytes += allowed;
          }
          outputLimitExceeded = true;
          triggerAbort('output_limit');
          return;
        }
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      });

      child.on('close', (code, signal) => {
        finish(code, signal);
      });

      if (options.stdin.length > 0) {
        child.stdin.write(options.stdin, 'utf8');
      }
      child.stdin.end();
    });
  }
}

const CONTAINER_NAME_SAFE_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,63}$/;

/**
 * Translates a verified `HardenedContainerSpec` into strict `docker run` CLI arguments.
 *
 * Security invariants:
 * - Zero host bind mounts, zero Docker socket mounts, never `--privileged`.
 * - Non-root `65534:65534`, `--network=none`, `--read-only`, `--cap-drop=ALL`.
 * - `no-new-privileges:true`, pinned seccomp profile, bounded `tmpfs` `/work`.
 * - Explicit PIDs, memory, swap, CPU, and open-file ulimits.
 * - Clean container environment (`PATH`, `HOME=/work`, `LANG=C.UTF-8` only).
 */
export function buildDockerRunArgs(
  spec: HardenedContainerSpec,
  containerName: string,
): readonly string[] {
  assertHardenedSandboxSpec(spec);

  if (!CONTAINER_NAME_SAFE_REGEX.test(containerName)) {
    throw new Error(`Invalid sandbox container name: '${containerName}'.`);
  }

  const args: string[] = [
    'run',
    '--rm',
    '--init',
    '-i',
    '--name',
    containerName,
    '--user',
    spec.nonRootUser,
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    `--security-opt=seccomp=${spec.seccompProfilePath}`,
    `--pids-limit=${spec.pidsLimit}`,
    `--memory=${spec.memoryLimitMb}m`,
    `--memory-swap=${spec.memorySwapLimitMb}m`,
    `--cpus=${spec.cpuQuotaCores}`,
    '--ulimit',
    `nofile=${spec.maxOpenFiles}:${spec.maxOpenFiles}`,
    '--tmpfs',
    spec.tmpfsWorkMount,
    '-w',
    '/work',
  ];

  for (const [key, value] of Object.entries(spec.cleanEnvironment)) {
    args.push('--env', `${key}=${value}`);
  }

  args.push(spec.runtimeImage, ...spec.argv);
  return args;
}

export interface DockerHardenedSandboxOptions {
  readonly dockerBinary?: string | undefined;
  readonly seccompProfilePath?: string | undefined;
  readonly processRunner?: ProcessRunnerPort | undefined;
  readonly fileExistsFn?: ((path: string) => boolean) | undefined;
  readonly cliEnv?: Readonly<Record<string, string>> | undefined;
}

/**
 * Live hardened container sandbox executor for Linux/Docker judge hosts.
 *
 * Security invariants:
 * - Fails closed (`SANDBOX_UNAVAILABLE`) if Docker is unreachable or the seccomp profile is missing.
 * - Runs the Docker CLI with an explicit minimal allowlisted environment (`buildMinimalDockerCliEnv`).
 * - Force-removes (`docker rm -f`) the named container and awaits cleanup whenever execution is
 *   terminated by wall-clock timeout or output-limit exceeded so no orphan containers remain running.
 */
export class DockerHardenedSandboxExecutor implements SandboxExecutorPort {
  private readonly dockerBinary: string;
  private readonly seccompProfilePath: string;
  private readonly processRunner: ProcessRunnerPort;
  private readonly fileExistsFn: (path: string) => boolean;
  private readonly cliEnv: Readonly<Record<string, string>>;

  public constructor(options: DockerHardenedSandboxOptions = {}) {
    this.dockerBinary = options.dockerBinary ?? 'docker';
    this.seccompProfilePath = resolve(
      options.seccompProfilePath ?? 'infra/judge/seccomp-profile.json',
    );
    this.processRunner = options.processRunner ?? new NodeChildProcessRunner();
    this.fileExistsFn = options.fileExistsFn ?? existsSync;
    this.cliEnv = options.cliEnv ?? buildMinimalDockerCliEnv();
  }

  public async checkAvailability(): Promise<SandboxAvailabilityResult> {
    if (!this.fileExistsFn(this.seccompProfilePath)) {
      return {
        available: false,
        mode: 'docker_hardened',
        reason: `Seccomp profile not found at '${this.seccompProfilePath}'.`,
      };
    }

    const probe = await this.processRunner.run({
      command: this.dockerBinary,
      args: ['info', '--format', '{{.ServerVersion}}'],
      stdin: '',
      timeoutMs: 3_000,
      maxOutputBytes: 4_096,
      env: this.cliEnv,
    });

    if (probe.spawnErrorCode || probe.exitCode !== 0) {
      return {
        available: false,
        mode: 'docker_hardened',
        reason: probe.spawnErrorMessage ?? (probe.stderr.trim() || 'Docker daemon is unavailable.'),
      };
    }

    return {
      available: true,
      mode: 'docker_hardened',
    };
  }

  public async executeInSandbox(
    request: SandboxExecutionRequest,
  ): Promise<SandboxExecutionOutcome> {
    const spec = buildHardenedContainerSpec(request, this.seccompProfilePath);

    if (!this.fileExistsFn(this.seccompProfilePath)) {
      return {
        ok: false,
        infraErrorCode: 'SANDBOX_UNAVAILABLE',
        infraErrorMessage: `Seccomp profile missing: '${this.seccompProfilePath}'.`,
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: '',
        executionTimeMs: 0,
        memoryUsedKb: 0,
        timedOut: false,
        oomKilled: false,
        outputLimitExceeded: false,
      };
    }

    const sanitizedId = request.executionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'job';
    const containerName = `devarena-sbx-${sanitizedId}`;
    const args = buildDockerRunArgs(spec, containerName);

    let cleanupPromise: Promise<ProcessRunResult> | null = null;
    const ensureContainerRemoved = (): Promise<ProcessRunResult> => {
      if (!cleanupPromise) {
        cleanupPromise = this.processRunner.run({
          command: this.dockerBinary,
          args: ['rm', '-f', containerName],
          stdin: '',
          timeoutMs: 3_000,
          maxOutputBytes: 1_024,
          env: this.cliEnv,
        });
      }
      return cleanupPromise;
    };

    const runResult = await this.processRunner.run({
      command: this.dockerBinary,
      args,
      stdin: request.stdin,
      timeoutMs: request.limits.wallTimeLimitMs,
      maxOutputBytes: request.limits.outputLimitBytes,
      env: this.cliEnv,
      onAbort: () => {
        void ensureContainerRemoved();
      },
    });

    if (runResult.timedOut || runResult.outputLimitExceeded || cleanupPromise !== null) {
      await ensureContainerRemoved();
    }

    if (runResult.spawnErrorCode) {
      return {
        ok: false,
        infraErrorCode:
          runResult.spawnErrorCode === 'ENOENT' ? 'SANDBOX_UNAVAILABLE' : 'SANDBOX_STARTUP_FAILED',
        infraErrorMessage: runResult.spawnErrorMessage ?? 'Failed to start sandbox container.',
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: '',
        executionTimeMs: runResult.executionTimeMs,
        memoryUsedKb: 0,
        timedOut: false,
        oomKilled: false,
        outputLimitExceeded: false,
      };
    }

    const oomKilled = !runResult.timedOut && runResult.exitCode === 137;

    return {
      ok: true,
      exitCode: runResult.exitCode,
      signal: runResult.signal,
      stdout: runResult.stdout,
      stderr: runResult.stderr,
      executionTimeMs: runResult.executionTimeMs,
      memoryUsedKb: oomKilled ? request.limits.memoryLimitMb * 1024 : 0,
      timedOut: runResult.timedOut,
      oomKilled,
      outputLimitExceeded: runResult.outputLimitExceeded,
    };
  }
}
