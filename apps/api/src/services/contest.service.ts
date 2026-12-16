import {
  adminFinalizeContestResponseSchema,
  contestDetailResponseSchema,
  contestListResponseSchema,
  contestRegistrationResponseSchema,
  contestStandingsResponseSchema,
  userContestHistoryResponseSchema,
  type AdminContestTransitionRequest,
  type AdminCreateContestRequest,
  type AdminFinalizeContestResponse,
  type AdminReplaceContestProblemsRequest,
  type AdminUpdateContestRequest,
  type ContestDetailContract,
  type ContestDetailResponse,
  type ContestListItemContract,
  type ContestListQuery,
  type ContestListResponse,
  type ContestRegistrationResponse,
  type ContestStandingsQuery,
  type ContestStandingsResponse,
  type PaginationQuery,
  type UserContestHistoryResponse,
} from '@devarena/api-contracts';
import type { ContestStatus } from '../generated/prisma/client.js';
import { ApiHttpError } from '../errors/http-error.js';
import type {
  ContestAdminTransitionAction,
  ContestDetailDto,
  ContestLeaderboardEntryDto,
  ContestListItemDto,
  ContestProblemAdminInput,
  ContestStandingsPageDto,
  CreateContestAdminInput,
  FinalizeContestResultDto,
  PaginatedResult,
  PaginationInput,
  RepositoryActor,
  UpdateContestAdminInput,
  UserContestHistoryRecord,
} from '../repositories/index.js';

export interface ContestRepositoryPort {
  listPublicContests(
    paginationInput?: PaginationInput,
    now?: Date,
    statusFilter?: ContestStatus | undefined,
  ): Promise<PaginatedResult<ContestListItemDto>>;
  listContestsForAdmin(
    actor: RepositoryActor,
    paginationInput?: PaginationInput,
    now?: Date,
    statusFilter?: ContestStatus | undefined,
  ): Promise<PaginatedResult<ContestListItemDto>>;
  findContestByIdForAdmin(
    actor: RepositoryActor,
    contestId: string,
    now?: Date,
  ): Promise<ContestDetailDto | null>;
  findContestBySlugForActor(
    slug: string,
    actor?: RepositoryActor | undefined,
    now?: Date,
  ): Promise<ContestDetailDto | null>;
  registerParticipantBySlug(
    slug: string,
    userId: string,
    now?: Date,
  ): Promise<{
    readonly contestId: string;
    readonly contestSlug: string;
    readonly registered: boolean;
    readonly registeredAt: Date;
  }>;
  unregisterParticipantBySlug(
    slug: string,
    userId: string,
    now?: Date,
  ): Promise<{
    readonly contestId: string;
    readonly contestSlug: string;
    readonly registered: boolean;
    readonly registeredAt: null;
  }>;
  listUserContests(
    userId: string,
    paginationInput?: PaginationInput,
    now?: Date,
  ): Promise<PaginatedResult<UserContestHistoryRecord>>;
  getContestStandingsBySlug(
    slug: string,
    actor?: RepositoryActor | undefined,
    paginationInput?: PaginationInput,
    now?: Date,
  ): Promise<ContestStandingsPageDto | null>;
  createContestForAdmin(
    actor: RepositoryActor,
    input: CreateContestAdminInput,
  ): Promise<{ id: string; slug: string; status: ContestStatus }>;
  updateContestForAdmin(
    actor: RepositoryActor,
    contestId: string,
    input: UpdateContestAdminInput,
    now?: Date,
  ): Promise<ContestDetailDto>;
  replaceContestProblemsForAdmin(
    actor: RepositoryActor,
    contestId: string,
    problems: readonly ContestProblemAdminInput[],
    now?: Date,
  ): Promise<ContestDetailDto>;
  transitionContestStatusForAdmin(
    actor: RepositoryActor,
    contestId: string,
    action: ContestAdminTransitionAction,
    now?: Date,
  ): Promise<ContestDetailDto>;
  listContestParticipantsForAdmin(
    actor: RepositoryActor,
    contestId: string,
    paginationInput?: PaginationInput,
  ): Promise<PaginatedResult<ContestLeaderboardEntryDto>>;
  finalizeContestForAdmin(
    actor: RepositoryActor,
    contestId: string,
    now?: Date,
  ): Promise<FinalizeContestResultDto>;
}

export interface ContestServiceDependencies {
  readonly contestRepository: ContestRepositoryPort;
  readonly nowFn?: (() => Date) | undefined;
}

function formatContestListItem(item: ContestListItemDto): ContestListItemContract {
  return {
    id: item.id,
    slug: item.slug,
    title: item.title,
    description: item.description,
    storedStatus: item.storedStatus,
    effectiveStatus: item.effectiveStatus,
    startsAt: item.startsAt.toISOString(),
    endsAt: item.endsAt.toISOString(),
    registrationClosesAt: item.registrationClosesAt
      ? item.registrationClosesAt.toISOString()
      : null,
    isRegistrationOpen: item.isRegistrationOpen,
    canRegister: item.canRegister,
    wrongSubmissionPenaltyMinutes: item.wrongSubmissionPenaltyMinutes,
    standingsFinalizedAt: item.standingsFinalizedAt
      ? item.standingsFinalizedAt.toISOString()
      : null,
    archivedAt: item.archivedAt ? item.archivedAt.toISOString() : null,
    participantCount: item.participantCount,
    problemCount: item.problemCount,
  };
}

function formatContestDetail(detail: ContestDetailDto): ContestDetailContract {
  return {
    ...formatContestListItem(detail),
    isRegistered: detail.isRegistered,
    canUnregister: detail.canUnregister,
    problems: detail.problems.map((cp) => ({
      order: cp.order,
      points: cp.points,
      problem: {
        id: cp.problem.id,
        slug: cp.problem.slug,
        title: cp.problem.title,
        difficulty: cp.problem.difficulty,
      },
    })),
  };
}

export class ContestService {
  private readonly contestRepository: ContestRepositoryPort;
  private readonly nowFn: () => Date;

  public constructor(deps: ContestServiceDependencies) {
    this.contestRepository = deps.contestRepository;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  public async listPublicContests(query: ContestListQuery): Promise<ContestListResponse> {
    const page = await this.contestRepository.listPublicContests(
      { page: query.page, pageSize: query.pageSize },
      this.nowFn(),
      query.status,
    );

    return contestListResponseSchema.parse({
      items: page.items.map(formatContestListItem),
      meta: page.meta,
    });
  }

  public async getContestBySlug(
    slug: string,
    actor?: RepositoryActor | undefined,
  ): Promise<ContestDetailResponse> {
    const detail = await this.contestRepository.findContestBySlugForActor(
      slug,
      actor,
      this.nowFn(),
    );
    if (!detail) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Contest not found.');
    }

    return contestDetailResponseSchema.parse({
      contest: formatContestDetail(detail),
    });
  }

  public async registerForContest(
    slug: string,
    actor: RepositoryActor,
  ): Promise<ContestRegistrationResponse> {
    const result = await this.contestRepository.registerParticipantBySlug(
      slug,
      actor.userId,
      this.nowFn(),
    );

    return contestRegistrationResponseSchema.parse({
      contestId: result.contestId,
      contestSlug: result.contestSlug,
      registered: result.registered,
      registeredAt: result.registeredAt.toISOString(),
    });
  }

  public async unregisterFromContest(
    slug: string,
    actor: RepositoryActor,
  ): Promise<ContestRegistrationResponse> {
    const result = await this.contestRepository.unregisterParticipantBySlug(
      slug,
      actor.userId,
      this.nowFn(),
    );

    return contestRegistrationResponseSchema.parse({
      contestId: result.contestId,
      contestSlug: result.contestSlug,
      registered: result.registered,
      registeredAt: null,
    });
  }

  public async listMyContests(
    actor: RepositoryActor,
    query: PaginationQuery,
  ): Promise<UserContestHistoryResponse> {
    const page = await this.contestRepository.listUserContests(
      actor.userId,
      { page: query.page, pageSize: Math.min(query.pageSize, 50) },
      this.nowFn(),
    );

    return userContestHistoryResponseSchema.parse({
      items: page.items.map((item) => ({
        contestId: item.contestId,
        contestSlug: item.contestSlug,
        contestTitle: item.contestTitle,
        contestStatus: item.contestStatus,
        startsAt: item.startsAt.toISOString(),
        endsAt: item.endsAt.toISOString(),
        registeredAt: item.registeredAt.toISOString(),
        finalScore: item.finalScore,
        penaltyMinutes: item.penaltyMinutes,
        solvedCount: item.solvedCount,
        rank: item.rank,
        standingsFinalizedAt: item.standingsFinalizedAt
          ? item.standingsFinalizedAt.toISOString()
          : null,
      })),
      meta: page.meta,
    });
  }

  public async getContestStandings(
    slug: string,
    query: ContestStandingsQuery,
    actor?: RepositoryActor | undefined,
  ): Promise<ContestStandingsResponse> {
    const page = await this.contestRepository.getContestStandingsBySlug(
      slug,
      actor,
      { page: query.page, pageSize: query.pageSize },
      this.nowFn(),
    );
    if (!page) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Contest not found.');
    }

    return contestStandingsResponseSchema.parse({
      contest: {
        id: page.contest.id,
        slug: page.contest.slug,
        title: page.contest.title,
        effectiveStatus: page.contest.effectiveStatus,
        startsAt: page.contest.startsAt.toISOString(),
        endsAt: page.contest.endsAt.toISOString(),
        standingsFinalizedAt: page.contest.standingsFinalizedAt
          ? page.contest.standingsFinalizedAt.toISOString()
          : null,
        wrongSubmissionPenaltyMinutes: page.contest.wrongSubmissionPenaltyMinutes,
      },
      isFinalized: page.isFinalized,
      isCancelled: page.isCancelled,
      items: page.items.map((entry) => ({
        rank: entry.rank,
        userId: entry.userId,
        username: entry.username,
        displayName: entry.displayName,
        finalScore: entry.finalScore,
        penaltyMinutes: entry.penaltyMinutes,
        solvedCount: entry.solvedCount,
        lastAcceptedAt: entry.lastAcceptedAt ? entry.lastAcceptedAt.toISOString() : null,
        registeredAt: entry.registeredAt.toISOString(),
      })),
      meta: page.meta,
    });
  }

  public async listContestsForAdmin(
    actor: RepositoryActor,
    query: ContestListQuery,
  ): Promise<ContestListResponse> {
    const page = await this.contestRepository.listContestsForAdmin(
      actor,
      { page: query.page, pageSize: query.pageSize },
      this.nowFn(),
      query.status,
    );

    return contestListResponseSchema.parse({
      items: page.items.map(formatContestListItem),
      meta: page.meta,
    });
  }

  public async getContestByIdForAdmin(
    actor: RepositoryActor,
    contestId: string,
  ): Promise<ContestDetailResponse> {
    const detail = await this.contestRepository.findContestByIdForAdmin(
      actor,
      contestId,
      this.nowFn(),
    );
    if (!detail) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Contest not found.');
    }

    return contestDetailResponseSchema.parse({
      contest: formatContestDetail(detail),
    });
  }

  public async createContestForAdmin(
    actor: RepositoryActor,
    input: AdminCreateContestRequest,
  ): Promise<ContestDetailResponse> {
    const created = await this.contestRepository.createContestForAdmin(actor, {
      slug: input.slug,
      title: input.title,
      description: input.description ?? null,
      startsAt: new Date(input.startsAt),
      endsAt: new Date(input.endsAt),
      registrationClosesAt: input.registrationClosesAt
        ? new Date(input.registrationClosesAt)
        : null,
      isRegistrationOpen: input.isRegistrationOpen,
      wrongSubmissionPenaltyMinutes: input.wrongSubmissionPenaltyMinutes,
      status: 'DRAFT',
      ...(input.problems !== undefined ? { problems: input.problems } : {}),
    });

    return this.getContestByIdForAdmin(actor, created.id);
  }

  public async updateContestForAdmin(
    actor: RepositoryActor,
    contestId: string,
    input: AdminUpdateContestRequest,
  ): Promise<ContestDetailResponse> {
    const updated = await this.contestRepository.updateContestForAdmin(
      actor,
      contestId,
      {
        title: input.title,
        description: input.description,
        startsAt: input.startsAt !== undefined ? new Date(input.startsAt) : undefined,
        endsAt: input.endsAt !== undefined ? new Date(input.endsAt) : undefined,
        registrationClosesAt:
          input.registrationClosesAt !== undefined
            ? input.registrationClosesAt === null
              ? null
              : new Date(input.registrationClosesAt)
            : undefined,
        isRegistrationOpen: input.isRegistrationOpen,
        wrongSubmissionPenaltyMinutes: input.wrongSubmissionPenaltyMinutes,
      },
      this.nowFn(),
    );

    return contestDetailResponseSchema.parse({
      contest: formatContestDetail(updated),
    });
  }

  public async replaceContestProblemsForAdmin(
    actor: RepositoryActor,
    contestId: string,
    input: AdminReplaceContestProblemsRequest,
  ): Promise<ContestDetailResponse> {
    const updated = await this.contestRepository.replaceContestProblemsForAdmin(
      actor,
      contestId,
      input.problems,
      this.nowFn(),
    );

    return contestDetailResponseSchema.parse({
      contest: formatContestDetail(updated),
    });
  }

  public async transitionContestStatusForAdmin(
    actor: RepositoryActor,
    contestId: string,
    input: AdminContestTransitionRequest,
  ): Promise<ContestDetailResponse> {
    const updated = await this.contestRepository.transitionContestStatusForAdmin(
      actor,
      contestId,
      input.action,
      this.nowFn(),
    );

    return contestDetailResponseSchema.parse({
      contest: formatContestDetail(updated),
    });
  }

  public async listContestParticipantsForAdmin(
    actor: RepositoryActor,
    contestId: string,
    query: ContestStandingsQuery,
  ): Promise<{
    readonly items: ContestStandingsResponse['items'];
    readonly meta: ContestStandingsResponse['meta'];
  }> {
    const page = await this.contestRepository.listContestParticipantsForAdmin(actor, contestId, {
      page: query.page,
      pageSize: query.pageSize,
    });

    return {
      items: page.items.map((entry) => ({
        rank: entry.rank,
        userId: entry.userId,
        username: entry.username,
        displayName: entry.displayName,
        finalScore: entry.finalScore,
        penaltyMinutes: entry.penaltyMinutes,
        solvedCount: entry.solvedCount,
        lastAcceptedAt: entry.lastAcceptedAt ? entry.lastAcceptedAt.toISOString() : null,
        registeredAt: entry.registeredAt.toISOString(),
      })),
      meta: page.meta,
    };
  }

  public async finalizeContestForAdmin(
    actor: RepositoryActor,
    contestId: string,
  ): Promise<AdminFinalizeContestResponse> {
    const result = await this.contestRepository.finalizeContestForAdmin(
      actor,
      contestId,
      this.nowFn(),
    );

    return adminFinalizeContestResponseSchema.parse({
      contestId: result.contestId,
      contestSlug: result.contestSlug,
      finalized: result.finalized,
      alreadyFinalized: result.alreadyFinalized,
      standingsFinalizedAt: result.standingsFinalizedAt.toISOString(),
      participantCount: result.participantCount,
    });
  }
}
