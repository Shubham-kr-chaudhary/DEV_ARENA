import type { SandboxExecutionOutcome, SandboxExecutionRequest } from '../types.js';
import { buildHardenedContainerSpec } from './hardened-spec.js';

export interface SandboxAvailabilityResult {
  readonly available: boolean;
  readonly mode: string;
  readonly reason?: string | undefined;
}

/**
 * Narrow, validated boundary between `apps/judge-worker` and the isolated execution service.
 * The worker never executes user code directly in-process or via unrestricted host shells.
 */
export interface SandboxExecutorPort {
  checkAvailability(): Promise<SandboxAvailabilityResult>;
  executeInSandbox(request: SandboxExecutionRequest): Promise<SandboxExecutionOutcome>;
}

/**
 * Default fail-closed sandbox executor.
 *
 * Security invariant (Section 1.6): When a verified hardened Linux sandbox (`nsjail` /
 * `bubblewrap` + cgroups v2 + seccomp-BPF or gVisor/Firecracker) is not provisioned on
 * the host, execution MUST fail closed with `SANDBOX_UNAVAILABLE` rather than falling
 * back to host execution or unrestricted Docker.
 */
export class FailClosedSandboxExecutor implements SandboxExecutorPort {
  private readonly reason: string;

  public constructor(
    reason = 'Isolated Linux sandbox runtime (nsjail/cgroups v2/seccomp or gVisor/Firecracker) is not provisioned on this host.',
  ) {
    this.reason = reason;
  }

  public async checkAvailability(): Promise<SandboxAvailabilityResult> {
    return {
      available: false,
      mode: 'fail_closed',
      reason: this.reason,
    };
  }

  public async executeInSandbox(
    request: SandboxExecutionRequest,
  ): Promise<SandboxExecutionOutcome> {
    // Still validate the request against hardened sandbox policy so malformed/hostile specs fail early
    buildHardenedContainerSpec(request);

    return {
      ok: false,
      infraErrorCode: 'SANDBOX_UNAVAILABLE',
      infraErrorMessage: this.reason,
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
}
