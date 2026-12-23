import { loadWorkerConfig, type WorkerConfig } from '@devarena/config';
import { createWorkerHealthServer } from './health/health-server.js';
import { WorkerMetricsRegistry } from './observability/worker-metrics.js';
import { createSandboxExecutor } from './sandbox/sandbox-factory.js';
import type { SandboxExecutorPort } from './sandbox/sandbox.port.js';

export interface WorkerRuntimeState {
  readonly service: 'judge-worker';
  readonly status: 'ok' | 'shutting_down';
  readonly ready: boolean;
  readonly queueConfigured: boolean;
}

export function createWorkerRuntime(env: NodeJS.ProcessEnv = process.env): {
  config: WorkerConfig;
  sandboxExecutor: SandboxExecutorPort;
  metricsRegistry: WorkerMetricsRegistry;
  getHealthState: () => WorkerRuntimeState;
  initiateShutdown: () => void;
} {
  const config = loadWorkerConfig(env);
  const sandboxExecutor = createSandboxExecutor(config);
  const metricsRegistry = new WorkerMetricsRegistry();
  let shuttingDown = false;

  return {
    config,
    sandboxExecutor,
    metricsRegistry,
    getHealthState(): WorkerRuntimeState {
      return {
        service: 'judge-worker',
        status: shuttingDown ? 'shutting_down' : 'ok',
        ready: !shuttingDown,
        queueConfigured: Boolean(config.SQS_QUEUE_URL),
      };
    },
    initiateShutdown(): void {
      shuttingDown = true;
    },
  };
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js'));

if (isMainModule) {
  const runtime = createWorkerRuntime();
  const healthServer = createWorkerHealthServer({
    getHealthState: runtime.getHealthState,
    checkSandboxAvailability: () => runtime.sandboxExecutor.checkAvailability(),
    metricsRegistry: runtime.metricsRegistry,
    isProduction: runtime.config.NODE_ENV === 'production',
    metricsAuthToken: runtime.config.METRICS_AUTH_TOKEN,
  });

  healthServer.listen(runtime.config.WORKER_HEALTH_PORT, '127.0.0.1', () => {
    console.log(
      `DevArena judge-worker ready (env=${runtime.config.NODE_ENV}, sandbox=${runtime.config.SANDBOX_MODE}, concurrency=${runtime.config.WORKER_CONCURRENCY}, health=http://127.0.0.1:${runtime.config.WORKER_HEALTH_PORT}/health).`,
    );
  });

  const handleSignal = (signal: string): void => {
    console.log(`Received ${signal}; shutting down judge-worker.`);
    runtime.initiateShutdown();
    healthServer.close(() => {
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleSignal('SIGTERM'));
  process.on('SIGINT', () => handleSignal('SIGINT'));
}

export {
  compareOutputs,
  normalizeLineEndings,
  type OutputComparisonResult,
} from './comparator/output-comparator.js';
export {
  createWorkerHealthServer,
  type WorkerHealthProbeState,
  type WorkerHealthServerOptions,
} from './health/health-server.js';
export {
  LanguageRunnerRegistry,
  PINNED_LANGUAGE_RUNTIMES,
  type LanguageRunner,
  type LanguageRunnerCompileResult,
  type PinnedLanguageRuntimeSpec,
} from './languages/language-runner.js';
export {
  createJudgeLogger,
  redactSensitiveFields,
  sanitizeLogString,
  type JudgeLogger,
  type LogLevel,
  type StructuredLogEntry,
} from './logger.js';
export {
  WorkerMetricsRegistry,
  type WorkerMetricsSnapshot,
} from './observability/worker-metrics.js';
export {
  InMemoryJudgeQueue,
  InvalidJobMessageError,
  parseAndValidateJudgeJobMessage,
  UnconfiguredQueueAdapter,
  type JudgeQueueConsumerPort,
} from './queue/queue.port.js';
export {
  buildDockerRunArgs,
  buildMinimalDockerCliEnv,
  DOCKER_CLI_COMMON_ALLOWED_ENV_KEYS,
  DOCKER_CLI_POSIX_ALLOWED_ENV_KEYS,
  DOCKER_CLI_WINDOWS_ALLOWED_ENV_KEYS,
  DockerHardenedSandboxExecutor,
  NodeChildProcessRunner,
  type DockerHardenedSandboxOptions,
  type ProcessAbortReason,
  type ProcessRunnerPort,
  type ProcessRunResult,
} from './sandbox/docker-sandbox.executor.js';
export {
  assertHardenedSandboxSpec,
  buildHardenedContainerSpec,
  SandboxPolicyViolationError,
  type HardenedContainerSpec,
} from './sandbox/hardened-spec.js';
export { createSandboxExecutor } from './sandbox/sandbox-factory.js';
export {
  FailClosedSandboxExecutor,
  type SandboxAvailabilityResult,
  type SandboxExecutorPort,
} from './sandbox/sandbox.port.js';
export {
  ALLOWED_SOURCE_FILENAMES,
  assertAllowlistedSourceFileName,
  assertBoundedPayloadSizes,
  assertSafeArgv,
  MAX_SOURCE_BYTES,
  MAX_STDIN_BYTES,
  resolveSafeWorkspacePath,
  WorkspaceSecurityError,
} from './sandbox/workspace-guard.js';
export type {
  ComparisonMode,
  ExecutionMode,
  JudgeFinalizationInput,
  JudgeJobMessage,
  JudgeQueueDelivery,
  JudgeSubmissionBundle,
  JudgeTestCaseRecord,
  JudgeTestCaseVerdictRecord,
  SandboxExecutionOutcome,
  SandboxExecutionRequest,
  SandboxResourceLimits,
  SubmissionSource,
  SubmissionStatus,
  SupportedLanguageSlug,
} from './types.js';
export {
  classifySingleTestOutcome,
  evaluateAggregateVerdict,
  type EvaluatedSubmissionVerdict,
} from './verdict/verdict-evaluator.js';
export {
  JudgeWorkerOrchestrator,
  type DeliveryProcessingOutcome,
  type JudgeDataStorePort,
  type JudgeWorkerOrchestratorDeps,
} from './worker/judge-worker.service.js';
