import type { SandboxExecutionRequest } from '../types.js';
import {
  assertAllowlistedSourceFileName,
  assertBoundedPayloadSizes,
  assertSafeArgv,
} from './workspace-guard.js';

export interface HardenedContainerSpec {
  readonly runtimeImage: string;
  readonly nonRootUser: '65534:65534';
  readonly privileged: false;
  readonly networkMode: 'none';
  readonly readOnlyRootfs: true;
  readonly droppedCapabilities: readonly ['ALL'];
  readonly noNewPrivileges: true;
  readonly seccompProfilePath: string;
  readonly tmpfsWorkMount: string;
  readonly pidsLimit: number;
  readonly memoryLimitMb: number;
  readonly memorySwapLimitMb: number;
  readonly cpuQuotaCores: number;
  readonly maxOpenFiles: number;
  readonly cleanEnvironment: Readonly<Record<string, string>>;
  readonly hostMounts: readonly [];
  readonly argv: readonly string[];
}

export class SandboxPolicyViolationError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'SandboxPolicyViolationError';
  }
}

const PINNED_IMAGE_DIGEST_OR_VERSION = /^[a-z0-9./_-]+:[a-z0-9._-]+(?:@sha256:[a-f0-9]{64})?$/i;

/**
 * Constructs a strict, defense-in-depth container/sandbox execution spec with:
 * - non-root UID/GID `65534:65534`
 * - `--network=none`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges`
 * - bounded `tmpfs` `/work` (`nosuid,nodev`), zero host mounts, zero Docker socket
 * - cleared environment (`PATH` and `HOME=/work` only—zero app secrets)
 */
export function buildHardenedContainerSpec(
  request: SandboxExecutionRequest,
  seccompProfilePath = 'infra/judge/seccomp-profile.json',
): HardenedContainerSpec {
  assertAllowlistedSourceFileName(request.sourceFileName);
  assertSafeArgv(request.argv);
  assertBoundedPayloadSizes(request.sourceCode, request.stdin);

  if (
    !PINNED_IMAGE_DIGEST_OR_VERSION.test(request.runtimeImage) ||
    request.runtimeImage.endsWith(':latest')
  ) {
    throw new SandboxPolicyViolationError(
      `Runtime image must be pinned and non-floating: '${request.runtimeImage}'.`,
    );
  }

  const tmpfsFlags =
    request.stage === 'compile'
      ? `rw,nosuid,nodev,size=${request.limits.tmpfsSizeMb}m,nr_inodes=1024`
      : `rw,nosuid,nodev,size=${request.limits.tmpfsSizeMb}m,nr_inodes=1024`;

  const spec: HardenedContainerSpec = {
    runtimeImage: request.runtimeImage,
    nonRootUser: '65534:65534',
    privileged: false,
    networkMode: 'none',
    readOnlyRootfs: true,
    droppedCapabilities: ['ALL'],
    noNewPrivileges: true,
    seccompProfilePath,
    tmpfsWorkMount: `/work:${tmpfsFlags}`,
    pidsLimit: request.limits.maxProcesses,
    memoryLimitMb: request.limits.memoryLimitMb,
    memorySwapLimitMb: request.limits.memoryLimitMb,
    cpuQuotaCores: 1,
    maxOpenFiles: request.limits.maxOpenFiles,
    cleanEnvironment: {
      PATH: '/usr/bin:/bin',
      HOME: '/work',
      LANG: 'C.UTF-8',
    },
    hostMounts: [],
    argv: [...request.argv],
  };

  assertHardenedSandboxSpec(spec);
  return spec;
}

/**
 * Runtime policy verifier that fails closed if any insecure flag, secret env var,
 * root UID, host network, or Docker socket mount is ever introduced.
 */
export function assertHardenedSandboxSpec(spec: HardenedContainerSpec): void {
  if ((spec.privileged as boolean) === true) {
    throw new SandboxPolicyViolationError('Privileged sandbox execution is strictly forbidden.');
  }
  if ((spec.networkMode as string) !== 'none') {
    throw new SandboxPolicyViolationError('Sandbox network mode must be strictly "none".');
  }
  if ((spec.readOnlyRootfs as boolean) !== true) {
    throw new SandboxPolicyViolationError('Sandbox root filesystem must be read-only.');
  }
  if ((spec.nonRootUser as string) === '0:0' || (spec.nonRootUser as string) === 'root') {
    throw new SandboxPolicyViolationError('Sandbox must never execute as root.');
  }
  if (!spec.droppedCapabilities.includes('ALL')) {
    throw new SandboxPolicyViolationError('Sandbox must drop ALL Linux capabilities.');
  }
  if (!spec.noNewPrivileges) {
    throw new SandboxPolicyViolationError('Sandbox must enforce no-new-privileges.');
  }
  if (spec.hostMounts.length > 0) {
    throw new SandboxPolicyViolationError('Host filesystem mounts are forbidden in sandbox specs.');
  }
  if (spec.pidsLimit < 1 || spec.pidsLimit > 64) {
    throw new SandboxPolicyViolationError('Sandbox pidsLimit must be bounded between 1 and 64.');
  }
  if (spec.memoryLimitMb < 16 || spec.memoryLimitMb > 1024) {
    throw new SandboxPolicyViolationError('Sandbox memoryLimitMb must be between 16 and 1024 MB.');
  }

  for (const key of Object.keys(spec.cleanEnvironment)) {
    if (!['PATH', 'HOME', 'LANG'].includes(key)) {
      throw new SandboxPolicyViolationError(
        `Unexpected environment variable in sandbox spec: '${key}'.`,
      );
    }
  }

  for (const arg of spec.argv) {
    if (arg.includes('/var/run/docker.sock') || arg.includes('--privileged')) {
      throw new SandboxPolicyViolationError('Forbidden host/privilege argument in sandbox argv.');
    }
  }
}
