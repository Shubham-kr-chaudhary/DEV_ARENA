import type { WorkerConfig } from '@devarena/config';
import {
  DockerHardenedSandboxExecutor,
  type DockerHardenedSandboxOptions,
} from './docker-sandbox.executor.js';
import { FailClosedSandboxExecutor, type SandboxExecutorPort } from './sandbox.port.js';

/**
 * Selects the sandbox executor strictly according to `SANDBOX_MODE`.
 *
 * Security invariant: Unprovisioned or unknown modes always fail closed with
 * `FailClosedSandboxExecutor` rather than falling back to host execution.
 */
export function createSandboxExecutor(
  config: Pick<WorkerConfig, 'SANDBOX_MODE' | 'SANDBOX_SECCOMP_PROFILE_PATH'>,
  dockerOptions?: Omit<DockerHardenedSandboxOptions, 'seccompProfilePath'>,
): SandboxExecutorPort {
  if (config.SANDBOX_MODE === 'docker_hardened') {
    return new DockerHardenedSandboxExecutor({
      ...dockerOptions,
      seccompProfilePath: config.SANDBOX_SECCOMP_PROFILE_PATH,
    });
  }

  if (config.SANDBOX_MODE === 'nsjail_linux') {
    return new FailClosedSandboxExecutor(
      'nsjail_linux sandbox mode selected, but native nsjail executor is not provisioned on this host.',
    );
  }

  if (config.SANDBOX_MODE === 'firecracker') {
    return new FailClosedSandboxExecutor(
      'firecracker sandbox mode selected, but Firecracker microVM runtime is not provisioned on this host.',
    );
  }

  return new FailClosedSandboxExecutor();
}
