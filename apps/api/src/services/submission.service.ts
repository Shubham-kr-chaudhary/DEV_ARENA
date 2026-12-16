import { randomUUID } from 'node:crypto';
import {
  cancelSubmissionResponseSchema,
  createRunResponseSchema,
  createSubmissionResponseSchema,
  problemSlugSchema,
  submissionDetailResponseSchema,
  submissionListResponseSchema,
  submissionStatusResponseSchema,
  type CancelSubmissionResponse,
  type CreateRunRequest,
  type CreateRunResponse,
  type CreateSubmissionRequest,
  type CreateSubmissionResponse,
  type ProblemSubmissionListQuery,
  type SubmissionDetailResponse,
  type SubmissionListQuery,
  type SubmissionListResponse,
  type SubmissionStatusResponse,
  type SubmissionSummaryContractDto,
} from '@devarena/api-contracts';
import { z } from 'zod';
import { ApiHttpError } from '../errors/http-error.js';
import type {
  ExecutionMode,
  SubmissionSource,
  SubmissionStatus,
} from '../generated/prisma/client.js';
import {
  isTerminalSubmissionStatus,
  type ContestSubmissionEligibilityResult,
  type CreateSubmissionInput,
  type PaginatedResult,
  type PaginationInput,
  type ProblemSubmissionHistoryFilter,
  type ProblemSubmissionLookupSummaryDto,
  type PublishedProblemSubmissionTargetDto,
  type RepositoryActor,
  type SubmissionDetailWithContextForActorDto,
  type SubmissionStatusViewDto,
  type SubmissionSummaryDto,
  type SubmissionWithContextSummaryDto,
  type SupportedLanguageItemDto,
  type TransitionSubmissionStatusOptions,
  type UserSubmissionHistoryFilter,
} from '../repositories/index.js';

const uuidParamSchema = z.string().uuid('Identifier must be a valid UUID.');

export interface SubmissionQueueMessage {
  readonly submissionId: string;
  readonly userId: string;
  readonly problemId: string;
  readonly languageId: string;
  readonly source: SubmissionSource;
  readonly mode: ExecutionMode;
  readonly queuedAt: string;
  readonly correlationId: string;
}

export interface SubmissionQueueEnqueueResult {
  readonly enqueued: boolean;
  readonly adapter: string;
  readonly queueJobId?: string | undefined;
}

/**
 * Non-executing queue boundary separating the Phase 6 Submission API from the Phase 7
 * asynchronous judge worker (`ADR-004` & `ADR-007`).
 */
export interface SubmissionQueuePort {
  enqueue(message: SubmissionQueueMessage): Promise<SubmissionQueueEnqueueResult>;
}

/**
 * Default Phase 6 queue adapter. Records queue readiness without executing code or
 * mutating the persisted `QUEUED` submission state.
 */
export class NoOpSubmissionQueueAdapter implements SubmissionQueuePort {
  public async enqueue(): Promise<SubmissionQueueEnqueueResult> {
    return {
      enqueued: false,
      adapter: 'noop-phase6',
    };
  }
}

export interface SubmissionRepositoryPort {
  createSubmission(
    input: CreateSubmissionInput,
  ): Promise<{ readonly submission: SubmissionSummaryDto; readonly created: boolean }>;
  findSubmissionStatusForActor(
    submissionId: string,
    actor: RepositoryActor,
  ): Promise<SubmissionStatusViewDto | null>;
  findSubmissionDetailWithContextForActor(
    submissionId: string,
    actor: RepositoryActor,
  ): Promise<SubmissionDetailWithContextForActorDto | null>;
  listSubmissionsWithContextForUser(
    userId: string,
    filter?: UserSubmissionHistoryFilter,
    paginationInput?: PaginationInput,
  ): Promise<PaginatedResult<SubmissionWithContextSummaryDto>>;
  listSubmissionsWithContextForProblem(
    problemId: string,
    actor: RepositoryActor,
    filter?: ProblemSubmissionHistoryFilter,
    paginationInput?: PaginationInput,
  ): Promise<PaginatedResult<SubmissionWithContextSummaryDto>>;
  transitionSubmissionStatus(
    submissionId: string,
    targetStatus: SubmissionStatus,
    options?: TransitionSubmissionStatusOptions,
  ): Promise<SubmissionSummaryDto>;
  cancelSubmissionForActor(
    submissionId: string,
    actor: RepositoryActor,
    now?: Date,
  ): Promise<SubmissionSummaryDto | null>;
}

export interface SubmissionProblemLookupPort {
  findPublishedProblemForSubmission(lookup: {
    readonly problemId?: string | undefined;
    readonly problemSlug?: string | undefined;
  }): Promise<PublishedProblemSubmissionTargetDto | null>;
  findProblemSummaryBySlugForSubmissions(
    slug: string,
  ): Promise<ProblemSubmissionLookupSummaryDto | null>;
  findActiveLanguageForSubmission(lookup: {
    readonly languageId?: string | undefined;
    readonly languageSlug?: string | undefined;
  }): Promise<SupportedLanguageItemDto | null>;
}

export interface SubmissionContestLookupPort {
  verifyContestSubmissionEligibility(
    contestId: string,
    userId: string,
    problemId: string,
    now?: Date,
  ): Promise<ContestSubmissionEligibilityResult | null>;
}

export interface SubmissionServiceDependencies {
  readonly submissionRepository: SubmissionRepositoryPort;
  readonly problemLookup: SubmissionProblemLookupPort;
  readonly contestLookup?: SubmissionContestLookupPort | undefined;
  readonly queuePort?: SubmissionQueuePort | undefined;
  readonly nowFn?: (() => Date) | undefined;
}

function sanitizePublicErrorMessage(
  status: SubmissionStatus,
  rawErrorMessage: string | null,
  isAdmin: boolean,
): string | null {
  if (rawErrorMessage === null) {
    return null;
  }
  if (!isAdmin && status === 'INTERNAL_ERROR') {
    return 'An internal judging error occurred.';
  }
  return rawErrorMessage;
}

function formatSubmissionSummaryDto(
  record: SubmissionWithContextSummaryDto,
): SubmissionSummaryContractDto {
  return {
    id: record.id,
    userId: record.userId,
    problemId: record.problemId,
    languageId: record.languageId,
    contestId: record.contestId,
    status: record.status,
    source: record.source,
    mode: record.mode,
    score: record.score,
    passedTests: record.passedTests,
    totalTests: record.totalTests,
    executionTimeMs: record.executionTimeMs,
    memoryUsedKb: record.memoryUsedKb,
    queuedAt: record.queuedAt.toISOString(),
    startedAt: record.startedAt ? record.startedAt.toISOString() : null,
    finishedAt: record.finishedAt ? record.finishedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    problem: {
      id: record.problem.id,
      slug: record.problem.slug,
      title: record.problem.title,
    },
    language: {
      id: record.language.id,
      slug: record.language.slug,
      name: record.language.name,
      version: record.language.version,
    },
  };
}

export class SubmissionService {
  private readonly submissionRepository: SubmissionRepositoryPort;
  private readonly problemLookup: SubmissionProblemLookupPort;
  private readonly contestLookup: SubmissionContestLookupPort | undefined;
  private readonly queuePort: SubmissionQueuePort;
  private readonly nowFn: () => Date;

  public constructor(deps: SubmissionServiceDependencies) {
    this.submissionRepository = deps.submissionRepository;
    this.problemLookup = deps.problemLookup;
    this.contestLookup = deps.contestLookup;
    this.queuePort = deps.queuePort ?? new NoOpSubmissionQueueAdapter();
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  public async createSubmission(
    actor: RepositoryActor,
    input: CreateSubmissionRequest,
    headerIdempotencyKey?: string,
  ): Promise<CreateSubmissionResponse> {
    const resolved = await this.persistQueuedRecord({
      actor,
      problemId: input.problemId,
      problemSlug: input.problemSlug,
      languageId: input.languageId,
      languageSlug: input.languageSlug,
      sourceCode: input.sourceCode,
      source: 'SUBMIT',
      mode: input.mode,
      contestId: input.contestId ?? null,
      idempotencyKey: headerIdempotencyKey ?? input.idempotencyKey,
    });

    return createSubmissionResponseSchema.parse({
      submission: resolved.summary,
      created: resolved.created,
    });
  }

  public async createRun(
    actor: RepositoryActor,
    input: CreateRunRequest,
    headerIdempotencyKey?: string,
  ): Promise<CreateRunResponse> {
    const resolved = await this.persistQueuedRecord({
      actor,
      problemId: input.problemId,
      problemSlug: input.problemSlug,
      languageId: input.languageId,
      languageSlug: input.languageSlug,
      sourceCode: input.sourceCode,
      source: 'RUN',
      mode: 'PRACTICE',
      contestId: null,
      idempotencyKey: headerIdempotencyKey ?? input.idempotencyKey,
    });

    return createRunResponseSchema.parse({
      run: resolved.summary,
      created: resolved.created,
    });
  }

  public async getSubmissionById(
    actor: RepositoryActor,
    rawSubmissionId: string,
  ): Promise<SubmissionDetailResponse> {
    const submissionId = uuidParamSchema.parse(rawSubmissionId);
    const detail = await this.submissionRepository.findSubmissionDetailWithContextForActor(
      submissionId,
      actor,
    );

    if (!detail) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Submission was not found.');
    }

    const isAdmin = actor.role === 'ADMIN';
    const sanitizedError = sanitizePublicErrorMessage(detail.status, detail.errorMessage, isAdmin);

    return submissionDetailResponseSchema.parse({
      submission: {
        ...formatSubmissionSummaryDto(detail),
        sourceCode: detail.sourceCode,
        errorMessage: sanitizedError,
        testResults: detail.testResults.map((tr) => ({
          id: tr.id,
          testCaseId: tr.testCaseId,
          sequence: tr.sequence,
          isPublic: tr.isPublic,
          status: tr.status,
          executionTimeMs: tr.executionTimeMs,
          memoryUsedKb: tr.memoryUsedKb,
          input: tr.input,
          expectedOutput: tr.expectedOutput,
          actualOutput: tr.actualOutput,
          errorMessage: tr.errorMessage,
        })),
      },
    });
  }

  public async getSubmissionStatus(
    actor: RepositoryActor,
    rawSubmissionId: string,
  ): Promise<SubmissionStatusResponse> {
    const submissionId = uuidParamSchema.parse(rawSubmissionId);
    const statusRecord = await this.submissionRepository.findSubmissionStatusForActor(
      submissionId,
      actor,
    );

    if (!statusRecord) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Submission was not found.');
    }

    const isAdmin = actor.role === 'ADMIN';
    const isTerminal = isTerminalSubmissionStatus(statusRecord.status);
    const hasJudgedCounts = isTerminal || statusRecord.totalTests > 0;
    const safeError = sanitizePublicErrorMessage(
      statusRecord.status,
      statusRecord.errorMessage,
      isAdmin,
    );

    return submissionStatusResponseSchema.parse({
      id: statusRecord.id,
      problemId: statusRecord.problemId,
      languageId: statusRecord.languageId,
      source: statusRecord.source,
      mode: statusRecord.mode,
      status: statusRecord.status,
      isTerminal,
      queuedAt: statusRecord.queuedAt.toISOString(),
      startedAt: statusRecord.startedAt ? statusRecord.startedAt.toISOString() : null,
      finishedAt: statusRecord.finishedAt ? statusRecord.finishedAt.toISOString() : null,
      updatedAt: statusRecord.updatedAt.toISOString(),
      ...(hasJudgedCounts
        ? {
            passedTests: statusRecord.passedTests,
            totalTests: statusRecord.totalTests,
            score: statusRecord.score,
          }
        : {}),
      ...(statusRecord.executionTimeMs !== null
        ? { executionTimeMs: statusRecord.executionTimeMs }
        : {}),
      ...(statusRecord.memoryUsedKb !== null ? { memoryUsedKb: statusRecord.memoryUsedKb } : {}),
      ...(safeError !== null ? { errorMessage: safeError } : {}),
    });
  }

  public async listUserSubmissions(
    actor: RepositoryActor,
    query: SubmissionListQuery,
  ): Promise<SubmissionListResponse> {
    let resolvedProblemId = query.problemId;
    if (query.problemSlug !== undefined) {
      const problem = await this.problemLookup.findProblemSummaryBySlugForSubmissions(
        query.problemSlug,
      );
      if (!problem || (problem.status !== 'PUBLISHED' && actor.role !== 'ADMIN')) {
        return submissionListResponseSchema.parse({
          items: [],
          meta: {
            page: query.page,
            pageSize: query.pageSize,
            totalItems: 0,
            totalPages: 0,
          },
        });
      }
      if (resolvedProblemId !== undefined && resolvedProblemId !== problem.id) {
        return submissionListResponseSchema.parse({
          items: [],
          meta: {
            page: query.page,
            pageSize: query.pageSize,
            totalItems: 0,
            totalPages: 0,
          },
        });
      }
      resolvedProblemId = problem.id;
    }

    let resolvedLanguageId: string | undefined;
    if (query.languageSlug !== undefined) {
      const language = await this.problemLookup.findActiveLanguageForSubmission({
        languageSlug: query.languageSlug,
      });
      if (!language) {
        return submissionListResponseSchema.parse({
          items: [],
          meta: {
            page: query.page,
            pageSize: query.pageSize,
            totalItems: 0,
            totalPages: 0,
          },
        });
      }
      resolvedLanguageId = language.id;
    }

    const result = await this.submissionRepository.listSubmissionsWithContextForUser(
      actor.userId,
      {
        ...(resolvedProblemId !== undefined ? { problemId: resolvedProblemId } : {}),
        ...(resolvedLanguageId !== undefined ? { languageId: resolvedLanguageId } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.mode !== undefined ? { mode: query.mode } : {}),
      },
      {
        page: query.page,
        pageSize: query.pageSize,
      },
    );

    return submissionListResponseSchema.parse({
      items: result.items.map(formatSubmissionSummaryDto),
      meta: result.meta,
    });
  }

  public async listProblemSubmissions(
    actor: RepositoryActor,
    rawSlug: string,
    query: ProblemSubmissionListQuery,
  ): Promise<SubmissionListResponse> {
    const slug = problemSlugSchema.parse(rawSlug);
    if (query.scope === 'all' && actor.role !== 'ADMIN') {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Administrator privileges are required to view other users’ submissions.',
      );
    }

    const problem = await this.problemLookup.findProblemSummaryBySlugForSubmissions(slug);
    if (!problem || (problem.status !== 'PUBLISHED' && actor.role !== 'ADMIN')) {
      throw new ApiHttpError(404, 'NOT_FOUND', `Problem '${slug}' was not found.`);
    }

    let resolvedLanguageId: string | undefined;
    if (query.languageSlug !== undefined) {
      const language = await this.problemLookup.findActiveLanguageForSubmission({
        languageSlug: query.languageSlug,
      });
      if (!language) {
        return submissionListResponseSchema.parse({
          items: [],
          meta: {
            page: query.page,
            pageSize: query.pageSize,
            totalItems: 0,
            totalPages: 0,
          },
        });
      }
      resolvedLanguageId = language.id;
    }

    const result = await this.submissionRepository.listSubmissionsWithContextForProblem(
      problem.id,
      actor,
      {
        ...(query.scope === 'mine' ? { userId: actor.userId } : {}),
        ...(resolvedLanguageId !== undefined ? { languageId: resolvedLanguageId } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
      },
      {
        page: query.page,
        pageSize: query.pageSize,
      },
    );

    return submissionListResponseSchema.parse({
      items: result.items.map(formatSubmissionSummaryDto),
      meta: result.meta,
    });
  }

  public async cancelSubmission(
    actor: RepositoryActor,
    rawSubmissionId: string,
  ): Promise<CancelSubmissionResponse> {
    const submissionId = uuidParamSchema.parse(rawSubmissionId);
    const cancelled = await this.submissionRepository.cancelSubmissionForActor(submissionId, actor);
    if (!cancelled) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Submission was not found.');
    }

    return cancelSubmissionResponseSchema.parse({
      submission: {
        id: cancelled.id,
        status: cancelled.status,
        finishedAt: cancelled.finishedAt ? cancelled.finishedAt.toISOString() : null,
        updatedAt: cancelled.updatedAt.toISOString(),
      },
    });
  }

  public async transitionSubmissionStatus(
    rawSubmissionId: string,
    targetStatus: SubmissionStatus,
    options?: TransitionSubmissionStatusOptions,
  ): Promise<SubmissionSummaryDto> {
    const submissionId = uuidParamSchema.parse(rawSubmissionId);
    return await this.submissionRepository.transitionSubmissionStatus(
      submissionId,
      targetStatus,
      options,
    );
  }

  private async persistQueuedRecord(params: {
    readonly actor: RepositoryActor;
    readonly problemId?: string | undefined;
    readonly problemSlug?: string | undefined;
    readonly languageId?: string | undefined;
    readonly languageSlug?: string | undefined;
    readonly sourceCode: string;
    readonly source: SubmissionSource;
    readonly mode: ExecutionMode;
    readonly contestId: string | null;
    readonly idempotencyKey?: string | undefined;
  }): Promise<{ readonly summary: SubmissionSummaryContractDto; readonly created: boolean }> {
    const problem = await this.problemLookup.findPublishedProblemForSubmission({
      problemId: params.problemId,
      problemSlug: params.problemSlug,
    });
    if (!problem) {
      throw new ApiHttpError(
        404,
        'NOT_FOUND',
        'Requested problem was not found or is not open for submissions.',
      );
    }

    const language = await this.problemLookup.findActiveLanguageForSubmission({
      languageId: params.languageId,
      languageSlug: params.languageSlug,
    });
    if (!language) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Selected programming language is unsupported or currently disabled.',
        {
          details: [
            {
              field: params.languageId ? 'languageId' : 'languageSlug',
              message: 'Unsupported or disabled programming language.',
            },
          ],
        },
      );
    }

    const sourceBytes = Buffer.byteLength(params.sourceCode, 'utf8');
    if (sourceBytes > problem.sourceSizeLimitBytes) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        `Source code exceeds maximum allowed size of ${problem.sourceSizeLimitBytes} bytes.`,
        {
          details: [
            {
              field: 'sourceCode',
              message: `Max length is ${problem.sourceSizeLimitBytes} bytes`,
            },
          ],
        },
      );
    }

    // Enforce authoritative server-side contest eligibility for CONTEST mode submissions
    if (params.mode === 'CONTEST') {
      if (!params.contestId) {
        throw new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          'contestId is required when submitting in CONTEST mode.',
        );
      }

      if (this.contestLookup) {
        const eligibility = await this.contestLookup.verifyContestSubmissionEligibility(
          params.contestId,
          params.actor.userId,
          problem.id,
          this.nowFn(),
        );
        if (!eligibility) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Contest not found.');
        }
        if (eligibility.effectiveStatus !== 'RUNNING') {
          throw new ApiHttpError(
            409,
            'CONFLICT',
            `Contest is not accepting submissions in state: ${eligibility.effectiveStatus}.`,
          );
        }
        if (!eligibility.isRegistered) {
          throw new ApiHttpError(
            403,
            'FORBIDDEN',
            'You must be registered for this contest before submitting solutions.',
          );
        }
        if (!eligibility.problemInContest) {
          throw new ApiHttpError(
            400,
            'VALIDATION_ERROR',
            'Selected problem is not part of this contest.',
          );
        }
      }
    }

    const persisted = await this.submissionRepository.createSubmission({
      userId: params.actor.userId,
      problemId: problem.id,
      languageId: language.id,
      sourceCode: params.sourceCode,
      source: params.source,
      mode: params.mode,
      contestId: params.contestId,
      idempotencyKey: params.idempotencyKey ?? null,
    });

    if (persisted.created) {
      try {
        await this.queuePort.enqueue({
          submissionId: persisted.submission.id,
          userId: persisted.submission.userId,
          problemId: persisted.submission.problemId,
          languageId: persisted.submission.languageId,
          source: persisted.submission.source,
          mode: persisted.submission.mode,
          queuedAt: persisted.submission.queuedAt.toISOString(),
          correlationId: randomUUID(),
        });
      } catch {
        throw new ApiHttpError(
          503,
          'JUDGE_UNAVAILABLE',
          'Judging queue is temporarily unavailable. Your submission was saved and can be retried.',
        );
      }
    }

    const summary = formatSubmissionSummaryDto({
      ...persisted.submission,
      problem: {
        id: problem.id,
        slug: problem.slug,
        title: problem.title,
      },
      language: {
        id: language.id,
        slug: language.slug,
        name: language.name,
        version: language.version,
      },
    });

    return {
      summary,
      created: persisted.created,
    };
  }
}
