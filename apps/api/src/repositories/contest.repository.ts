import type {
  ContestStatus,
  Difficulty,
  ExecutionMode,
  PrismaClient,
  SubmissionSource,
  SubmissionStatus,
} from '../generated/prisma/client.js';
import {
  assertAdminActor,
  buildPaginationMeta,
  mapPrismaRepositoryError,
  normalizePagination,
  RepositoryError,
  type PaginatedResult,
  type PaginationInput,
  type RepositoryActor,
} from './types.js';

export class ContestJudgingIncompleteError extends Error {
  public readonly pendingSubmissionCount: number;

  public constructor(pendingSubmissionCount: number) {
    super(
      `Cannot finalize contest while ${pendingSubmissionCount} eligible submission(s) are still QUEUED or RUNNING.`,
    );
    this.name = 'ContestJudgingIncompleteError';
    this.pendingSubmissionCount = pendingSubmissionCount;
  }
}

export interface ContestScheduleSnapshot {
  readonly status: ContestStatus;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export interface ContestRegistrationSnapshot extends ContestScheduleSnapshot {
  readonly isRegistrationOpen: boolean;
  readonly registrationClosesAt: Date | null;
}

/**
 * Computes the authoritative server-side contest state from administrative status
 * (`DRAFT`, `CANCELLED`, `ARCHIVED`) and UTC schedule timestamps (`startsAt`, `endsAt`).
 */
export function computeEffectiveContestStatus(
  contest: ContestScheduleSnapshot,
  now: Date = new Date(),
): ContestStatus {
  if (
    contest.status === 'DRAFT' ||
    contest.status === 'CANCELLED' ||
    contest.status === 'ARCHIVED'
  ) {
    return contest.status;
  }

  if (now < contest.startsAt) {
    return 'UPCOMING';
  }

  if (now >= contest.startsAt && now <= contest.endsAt) {
    return 'RUNNING';
  }

  return 'ENDED';
}

export function isContestRegistrationCurrentlyOpen(
  contest: ContestRegistrationSnapshot,
  now: Date = new Date(),
): boolean {
  const effectiveStatus = computeEffectiveContestStatus(contest, now);
  if (effectiveStatus !== 'UPCOMING' && effectiveStatus !== 'RUNNING') {
    return false;
  }
  if (!contest.isRegistrationOpen) {
    return false;
  }
  const deadline = contest.registrationClosesAt ?? contest.endsAt;
  return now <= deadline;
}

export const PENALIZED_CONTEST_WRONG_STATUSES: ReadonlySet<SubmissionStatus> = new Set([
  'WRONG_ANSWER',
  'TIME_LIMIT_EXCEEDED',
  'MEMORY_LIMIT_EXCEEDED',
  'OUTPUT_LIMIT_EXCEEDED',
  'RUNTIME_ERROR',
]);

export interface ContestSubmissionForScoring {
  readonly id: string;
  readonly problemId: string;
  readonly source: SubmissionSource;
  readonly mode: ExecutionMode;
  readonly status: SubmissionStatus;
  readonly createdAt: Date;
}

export interface ComputedParticipantStanding {
  readonly finalScore: number;
  readonly penaltyMinutes: number;
  readonly solvedCount: number;
  readonly lastAcceptedAt: Date | null;
}

/**
 * Deterministic ICPC-style weighted contest scoring function.
 *
 * Rules:
 * 1. Only `SUBMIT` + `CONTEST` submissions for a problem in `problemPointsById`
 *    created within `[startsAt, endsAt]` are eligible.
 * 2. Each problem earns points at most once, on its earliest `ACCEPTED` submission.
 * 3. Only penalized wrong verdicts (`WRONG_ANSWER`, `TIME_LIMIT_EXCEEDED`,
 *    `MEMORY_LIMIT_EXCEEDED`, `OUTPUT_LIMIT_EXCEEDED`, `RUNTIME_ERROR`) occurring
 *    strictly before the earliest `ACCEPTED` add `wrongSubmissionPenaltyMinutes`.
 * 4. `COMPILATION_ERROR`, `INTERNAL_ERROR`, `CANCELLED`, `QUEUED`, `RUNNING`, and
 *    attempts after the earliest `ACCEPTED` do not affect score or penalty.
 * 5. Unsolved problems contribute 0 points and 0 penalty.
 */
export function computeContestParticipantStanding(params: {
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly wrongSubmissionPenaltyMinutes: number;
  readonly problemPointsById: ReadonlyMap<string, number>;
  readonly submissions: readonly ContestSubmissionForScoring[];
}): ComputedParticipantStanding {
  const eligible = params.submissions
    .filter(
      (sub) =>
        sub.source === 'SUBMIT' &&
        sub.mode === 'CONTEST' &&
        params.problemPointsById.has(sub.problemId) &&
        sub.createdAt >= params.startsAt &&
        sub.createdAt <= params.endsAt,
    )
    .sort((a, b) => {
      const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
      if (timeDiff !== 0) {
        return timeDiff;
      }
      return a.id.localeCompare(b.id);
    });

  const perProblem = new Map<string, { solvedAt: Date | null; wrongBeforeAc: number }>();

  for (const sub of eligible) {
    let state = perProblem.get(sub.problemId);
    if (!state) {
      state = { solvedAt: null, wrongBeforeAc: 0 };
      perProblem.set(sub.problemId, state);
    }

    if (state.solvedAt !== null) {
      // Attempts after earliest acceptance never change score or penalty
      continue;
    }

    if (sub.status === 'ACCEPTED') {
      state.solvedAt = sub.createdAt;
    } else if (PENALIZED_CONTEST_WRONG_STATUSES.has(sub.status)) {
      state.wrongBeforeAc += 1;
    }
  }

  let finalScore = 0;
  let penaltyMinutes = 0;
  let solvedCount = 0;
  let lastAcceptedAt: Date | null = null;

  for (const [problemId, state] of perProblem.entries()) {
    if (state.solvedAt === null) {
      continue;
    }

    const points = params.problemPointsById.get(problemId) ?? 0;
    const elapsedMinutes = Math.max(
      0,
      Math.floor((state.solvedAt.getTime() - params.startsAt.getTime()) / 60_000),
    );
    const problemPenalty =
      elapsedMinutes + state.wrongBeforeAc * Math.max(0, params.wrongSubmissionPenaltyMinutes);

    finalScore += points;
    penaltyMinutes += problemPenalty;
    solvedCount += 1;

    if (lastAcceptedAt === null || state.solvedAt > lastAcceptedAt) {
      lastAcceptedAt = state.solvedAt;
    }
  }

  return {
    finalScore,
    penaltyMinutes,
    solvedCount,
    lastAcceptedAt,
  };
}

export interface StandingOrderComparable {
  readonly userId: string;
  readonly finalScore: number;
  readonly penaltyMinutes: number;
  readonly solvedCount: number;
  readonly lastAcceptedAt: Date | null;
  readonly registeredAt: Date;
}

/**
 * Strictly deterministic 6-level comparator for contest standings:
 * 1. finalScore DESC
 * 2. penaltyMinutes ASC
 * 3. solvedCount DESC
 * 4. lastAcceptedAt ASC (NULLS LAST)
 * 5. registeredAt ASC
 * 6. userId ASC
 */
export function compareContestStandings(
  a: StandingOrderComparable,
  b: StandingOrderComparable,
): number {
  if (a.finalScore !== b.finalScore) {
    return b.finalScore - a.finalScore;
  }
  if (a.penaltyMinutes !== b.penaltyMinutes) {
    return a.penaltyMinutes - b.penaltyMinutes;
  }
  if (a.solvedCount !== b.solvedCount) {
    return b.solvedCount - a.solvedCount;
  }
  if (a.lastAcceptedAt !== null && b.lastAcceptedAt !== null) {
    const diff = a.lastAcceptedAt.getTime() - b.lastAcceptedAt.getTime();
    if (diff !== 0) {
      return diff;
    }
  } else if (a.lastAcceptedAt !== null) {
    return -1;
  } else if (b.lastAcceptedAt !== null) {
    return 1;
  }
  const regDiff = a.registeredAt.getTime() - b.registeredAt.getTime();
  if (regDiff !== 0) {
    return regDiff;
  }
  return a.userId.localeCompare(b.userId);
}

export interface ContestListItemDto {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string | null;
  readonly storedStatus: ContestStatus;
  readonly effectiveStatus: ContestStatus;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly registrationClosesAt: Date | null;
  readonly isRegistrationOpen: boolean;
  readonly canRegister: boolean;
  readonly wrongSubmissionPenaltyMinutes: number;
  readonly standingsFinalizedAt: Date | null;
  readonly archivedAt: Date | null;
  readonly participantCount: number;
  readonly problemCount: number;
}

export interface ContestDetailDto extends ContestListItemDto {
  readonly isRegistered: boolean;
  readonly canUnregister: boolean;
  readonly problems: ReadonlyArray<{
    readonly order: number;
    readonly points: number;
    readonly problem: {
      readonly id: string;
      readonly slug: string;
      readonly title: string;
      readonly difficulty: Difficulty;
    };
  }>;
}

export interface ContestLeaderboardEntryDto {
  readonly rank: number;
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly finalScore: number;
  readonly penaltyMinutes: number;
  readonly solvedCount: number;
  readonly lastAcceptedAt: Date | null;
  readonly registeredAt: Date;
}

export interface ContestStandingsPageDto {
  readonly contest: {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly effectiveStatus: ContestStatus;
    readonly startsAt: Date;
    readonly endsAt: Date;
    readonly standingsFinalizedAt: Date | null;
    readonly wrongSubmissionPenaltyMinutes: number;
  };
  readonly isFinalized: boolean;
  readonly isCancelled: boolean;
  readonly items: readonly ContestLeaderboardEntryDto[];
  readonly meta: PaginatedResult<ContestLeaderboardEntryDto>['meta'];
}

export interface UserContestHistoryRecord {
  readonly contestId: string;
  readonly contestSlug: string;
  readonly contestTitle: string;
  readonly contestStatus: ContestStatus;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly registeredAt: Date;
  readonly finalScore: number;
  readonly penaltyMinutes: number;
  readonly solvedCount: number;
  readonly rank: number | null;
  readonly standingsFinalizedAt: Date | null;
}

export interface CreateContestAdminInput {
  readonly slug: string;
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly registrationClosesAt?: Date | null | undefined;
  readonly isRegistrationOpen?: boolean | undefined;
  readonly wrongSubmissionPenaltyMinutes?: number | undefined;
  readonly status?: ContestStatus | undefined;
  readonly problems?: ReadonlyArray<{
    readonly problemId: string;
    readonly order: number;
    readonly points: number;
  }>;
}

export interface UpdateContestAdminInput {
  readonly title?: string | undefined;
  readonly description?: string | null | undefined;
  readonly startsAt?: Date | undefined;
  readonly endsAt?: Date | undefined;
  readonly registrationClosesAt?: Date | null | undefined;
  readonly isRegistrationOpen?: boolean | undefined;
  readonly wrongSubmissionPenaltyMinutes?: number | undefined;
}

export interface ContestProblemAdminInput {
  readonly problemId: string;
  readonly order: number;
  readonly points: number;
}

export type ContestAdminTransitionAction = 'publish' | 'cancel' | 'archive';

export interface FinalizeContestResultDto {
  readonly contestId: string;
  readonly contestSlug: string;
  readonly finalized: boolean;
  readonly alreadyFinalized: boolean;
  readonly standingsFinalizedAt: Date;
  readonly participantCount: number;
}

export interface ContestSubmissionEligibilityResult {
  readonly contestId: string;
  readonly contestSlug: string;
  readonly effectiveStatus: ContestStatus;
  readonly isRegistered: boolean;
  readonly problemInContest: boolean;
}

const CONTEST_LIST_SELECT = {
  id: true,
  slug: true,
  title: true,
  description: true,
  status: true,
  startsAt: true,
  endsAt: true,
  registrationClosesAt: true,
  isRegistrationOpen: true,
  wrongSubmissionPenaltyMinutes: true,
  standingsFinalizedAt: true,
  archivedAt: true,
  _count: {
    select: {
      participants: true,
      problems: true,
    },
  },
} as const;

type ContestListRow = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string | null;
  readonly status: ContestStatus;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly registrationClosesAt: Date | null;
  readonly isRegistrationOpen: boolean;
  readonly wrongSubmissionPenaltyMinutes: number;
  readonly standingsFinalizedAt: Date | null;
  readonly archivedAt: Date | null;
  readonly _count: {
    readonly participants: number;
    readonly problems: number;
  };
};

function mapContestListRow(contest: ContestListRow, now: Date): ContestListItemDto {
  const effectiveStatus = computeEffectiveContestStatus(contest, now);
  return {
    id: contest.id,
    slug: contest.slug,
    title: contest.title,
    description: contest.description,
    storedStatus: contest.status,
    effectiveStatus,
    startsAt: contest.startsAt,
    endsAt: contest.endsAt,
    registrationClosesAt: contest.registrationClosesAt,
    isRegistrationOpen: contest.isRegistrationOpen,
    canRegister: isContestRegistrationCurrentlyOpen(contest, now),
    wrongSubmissionPenaltyMinutes: contest.wrongSubmissionPenaltyMinutes,
    standingsFinalizedAt: contest.standingsFinalizedAt,
    archivedAt: contest.archivedAt,
    participantCount: contest._count.participants,
    problemCount: contest._count.problems,
  };
}

export class ContestRepository {
  public constructor(private readonly prisma: PrismaClient) {}

  public async listPublicContests(
    paginationInput?: PaginationInput,
    now: Date = new Date(),
    statusFilter?: ContestStatus | undefined,
  ): Promise<PaginatedResult<ContestListItemDto>> {
    const pagination = normalizePagination({
      page: paginationInput?.page,
      pageSize: Math.min(paginationInput?.pageSize ?? 20, 50),
    });

    if (statusFilter === 'DRAFT') {
      return {
        items: [],
        meta: buildPaginationMeta(pagination, 0),
      };
    }

    try {
      const contests = await this.prisma.contest.findMany({
        where: {
          status: { not: 'DRAFT' },
        },
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
        select: CONTEST_LIST_SELECT,
      });

      const mapped = contests
        .map((contest) => mapContestListRow(contest, now))
        .filter((item) => (statusFilter ? item.effectiveStatus === statusFilter : true));

      const totalItems = mapped.length;
      const items = mapped.slice(pagination.skip, pagination.skip + pagination.take);

      return {
        items,
        meta: buildPaginationMeta(pagination, totalItems),
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to list public contests.');
    }
  }

  public async listContestsForAdmin(
    actor: RepositoryActor,
    paginationInput?: PaginationInput,
    now: Date = new Date(),
    statusFilter?: ContestStatus | undefined,
  ): Promise<PaginatedResult<ContestListItemDto>> {
    assertAdminActor(actor, 'listContestsForAdmin');
    const pagination = normalizePagination({
      page: paginationInput?.page,
      pageSize: Math.min(paginationInput?.pageSize ?? 20, 50),
    });

    try {
      const contests = await this.prisma.contest.findMany({
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
        select: CONTEST_LIST_SELECT,
      });

      const mapped = contests
        .map((contest) => mapContestListRow(contest, now))
        .filter((item) => (statusFilter ? item.effectiveStatus === statusFilter : true));

      const totalItems = mapped.length;
      const items = mapped.slice(pagination.skip, pagination.skip + pagination.take);

      return {
        items,
        meta: buildPaginationMeta(pagination, totalItems),
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to list contests for admin.');
    }
  }

  public async findContestByIdForAdmin(
    actor: RepositoryActor,
    contestId: string,
    now: Date = new Date(),
  ): Promise<ContestDetailDto | null> {
    assertAdminActor(actor, 'findContestByIdForAdmin');

    try {
      const contest = await this.prisma.contest.findUnique({
        where: { id: contestId },
        select: {
          ...CONTEST_LIST_SELECT,
          problems: {
            orderBy: { order: 'asc' },
            select: {
              order: true,
              points: true,
              problem: {
                select: {
                  id: true,
                  slug: true,
                  title: true,
                  difficulty: true,
                },
              },
            },
          },
        },
      });

      if (!contest) {
        return null;
      }

      return {
        ...mapContestListRow(contest, now),
        isRegistered: false,
        canUnregister: false,
        problems: contest.problems,
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to fetch contest details for admin.');
    }
  }

  /**
   * Fetches contest details by slug.
   * Security invariant: Contest problems are concealed from non-admin users while
   * the contest is in `UPCOMING` state (`now < startsAt`) or `DRAFT`.
   */
  public async findContestBySlugForActor(
    slug: string,
    actor?: RepositoryActor | undefined,
    now: Date = new Date(),
  ): Promise<ContestDetailDto | null> {
    try {
      const contest = await this.prisma.contest.findUnique({
        where: { slug: slug.trim() },
        select: {
          ...CONTEST_LIST_SELECT,
          problems: {
            orderBy: { order: 'asc' },
            select: {
              order: true,
              points: true,
              problem: {
                select: {
                  id: true,
                  slug: true,
                  title: true,
                  difficulty: true,
                },
              },
            },
          },
        },
      });

      if (!contest) {
        return null;
      }

      if (contest.status === 'DRAFT' && actor?.role !== 'ADMIN') {
        return null;
      }

      const listItem = mapContestListRow(contest, now);
      const canViewProblems =
        actor?.role === 'ADMIN' ||
        listItem.effectiveStatus === 'RUNNING' ||
        listItem.effectiveStatus === 'ENDED' ||
        listItem.effectiveStatus === 'ARCHIVED';

      let isRegistered = false;
      if (actor?.userId) {
        const participant = await this.prisma.contestParticipant.findUnique({
          where: {
            contestId_userId: {
              contestId: contest.id,
              userId: actor.userId,
            },
          },
          select: { userId: true },
        });
        isRegistered = participant !== null;
      }

      return {
        ...listItem,
        isRegistered,
        canUnregister: isRegistered && listItem.effectiveStatus === 'UPCOMING',
        problems: canViewProblems ? contest.problems : [],
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to fetch contest details.');
    }
  }

  public async registerParticipant(
    contestId: string,
    userId: string,
    now: Date = new Date(),
  ): Promise<{
    readonly contestId: string;
    readonly contestSlug: string;
    readonly registered: boolean;
    readonly registeredAt: Date;
  }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const contest = await tx.contest.findUnique({
          where: { id: contestId },
          select: {
            id: true,
            slug: true,
            status: true,
            startsAt: true,
            endsAt: true,
            isRegistrationOpen: true,
            registrationClosesAt: true,
          },
        });

        if (!contest) {
          throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
        }

        const effectiveStatus = computeEffectiveContestStatus(contest, now);
        if (effectiveStatus !== 'UPCOMING' && effectiveStatus !== 'RUNNING') {
          throw new RepositoryError(
            'VALIDATION_ERROR',
            `Cannot register for contest in state: ${effectiveStatus}`,
          );
        }

        if (!contest.isRegistrationOpen) {
          throw new RepositoryError(
            'FORBIDDEN',
            'Registration is currently closed for this contest.',
          );
        }

        const deadline = contest.registrationClosesAt ?? contest.endsAt;
        if (now > deadline) {
          throw new RepositoryError('FORBIDDEN', 'Contest registration deadline has passed.');
        }

        const participant = await tx.contestParticipant.upsert({
          where: {
            contestId_userId: {
              contestId,
              userId,
            },
          },
          update: {},
          create: {
            contestId,
            userId,
          },
          select: {
            registeredAt: true,
          },
        });

        return {
          contestId: contest.id,
          contestSlug: contest.slug,
          registered: true,
          registeredAt: participant.registeredAt,
        };
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to register contest participant.');
    }
  }

  public async registerParticipantBySlug(
    slug: string,
    userId: string,
    now: Date = new Date(),
  ): Promise<{
    readonly contestId: string;
    readonly contestSlug: string;
    readonly registered: boolean;
    readonly registeredAt: Date;
  }> {
    const contest = await this.prisma.contest.findUnique({
      where: { slug: slug.trim() },
      select: { id: true, status: true },
    });

    if (!contest || contest.status === 'DRAFT') {
      throw new RepositoryError('NOT_FOUND', `Contest not found: ${slug}`);
    }

    return this.registerParticipant(contest.id, userId, now);
  }

  /**
   * Unregisters a participant strictly while the contest is `UPCOMING` (`now < startsAt`).
   */
  public async unregisterParticipantBySlug(
    slug: string,
    userId: string,
    now: Date = new Date(),
  ): Promise<{
    readonly contestId: string;
    readonly contestSlug: string;
    readonly registered: boolean;
    readonly registeredAt: null;
  }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const contest = await tx.contest.findUnique({
          where: { slug: slug.trim() },
          select: {
            id: true,
            slug: true,
            status: true,
            startsAt: true,
            endsAt: true,
          },
        });

        if (!contest || contest.status === 'DRAFT') {
          throw new RepositoryError('NOT_FOUND', `Contest not found: ${slug}`);
        }

        const effectiveStatus = computeEffectiveContestStatus(contest, now);
        if (effectiveStatus !== 'UPCOMING') {
          throw new RepositoryError(
            'CONFLICT',
            `Cannot unregister once contest is in state: ${effectiveStatus}`,
          );
        }

        await tx.contestParticipant.deleteMany({
          where: {
            contestId: contest.id,
            userId,
          },
        });

        return {
          contestId: contest.id,
          contestSlug: contest.slug,
          registered: false,
          registeredAt: null,
        };
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to unregister from contest.');
    }
  }

  public async listUserContests(
    userId: string,
    paginationInput?: PaginationInput,
    now: Date = new Date(),
  ): Promise<PaginatedResult<UserContestHistoryRecord>> {
    const pagination = normalizePagination({
      page: paginationInput?.page,
      pageSize: Math.min(paginationInput?.pageSize ?? 20, 50),
    });

    const where = {
      userId,
      contest: {
        status: { not: 'DRAFT' as const },
      },
    };

    try {
      const [rows, totalItems] = await Promise.all([
        this.prisma.contestParticipant.findMany({
          where,
          orderBy: { registeredAt: 'desc' },
          skip: pagination.skip,
          take: pagination.take,
          select: {
            contestId: true,
            registeredAt: true,
            finalScore: true,
            penaltyMinutes: true,
            solvedCount: true,
            rank: true,
            contest: {
              select: {
                slug: true,
                title: true,
                status: true,
                startsAt: true,
                endsAt: true,
                standingsFinalizedAt: true,
              },
            },
          },
        }),
        this.prisma.contestParticipant.count({ where }),
      ]);

      const items: UserContestHistoryRecord[] = rows.map((row) => ({
        contestId: row.contestId,
        contestSlug: row.contest.slug,
        contestTitle: row.contest.title,
        contestStatus: computeEffectiveContestStatus(row.contest, now),
        startsAt: row.contest.startsAt,
        endsAt: row.contest.endsAt,
        registeredAt: row.registeredAt,
        finalScore: row.finalScore,
        penaltyMinutes: row.penaltyMinutes,
        solvedCount: row.solvedCount,
        rank: row.rank,
        standingsFinalizedAt: row.contest.standingsFinalizedAt,
      }));

      return {
        items,
        meta: buildPaginationMeta(pagination, totalItems),
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to list user contest history.');
    }
  }

  public async getContestLeaderboard(
    contestId: string,
    paginationInput?: PaginationInput,
  ): Promise<PaginatedResult<ContestLeaderboardEntryDto>> {
    const pagination = normalizePagination({
      page: paginationInput?.page,
      pageSize: Math.min(paginationInput?.pageSize ?? 20, 50),
    });

    try {
      const [rows, totalItems] = await Promise.all([
        this.prisma.contestParticipant.findMany({
          where: { contestId },
          orderBy: [
            { finalScore: 'desc' },
            { penaltyMinutes: 'asc' },
            { solvedCount: 'desc' },
            { lastAcceptedAt: 'asc' },
            { registeredAt: 'asc' },
            { userId: 'asc' },
          ],
          skip: pagination.skip,
          take: pagination.take,
          select: {
            userId: true,
            finalScore: true,
            penaltyMinutes: true,
            solvedCount: true,
            lastAcceptedAt: true,
            registeredAt: true,
            rank: true,
            user: {
              select: {
                profile: {
                  select: {
                    username: true,
                    displayName: true,
                  },
                },
              },
            },
          },
        }),
        this.prisma.contestParticipant.count({ where: { contestId } }),
      ]);

      const items: ContestLeaderboardEntryDto[] = rows.map((row, idx) => ({
        rank: row.rank ?? pagination.skip + idx + 1,
        userId: row.userId,
        username: row.user.profile?.username ?? 'unknown',
        displayName: row.user.profile?.displayName ?? null,
        finalScore: row.finalScore,
        penaltyMinutes: row.penaltyMinutes,
        solvedCount: row.solvedCount,
        lastAcceptedAt: row.lastAcceptedAt,
        registeredAt: row.registeredAt,
      }));

      return {
        items,
        meta: buildPaginationMeta(pagination, totalItems),
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to query contest leaderboard.');
    }
  }

  public async getContestStandingsBySlug(
    slug: string,
    actor?: RepositoryActor | undefined,
    paginationInput?: PaginationInput,
    now: Date = new Date(),
  ): Promise<ContestStandingsPageDto | null> {
    try {
      const contest = await this.prisma.contest.findUnique({
        where: { slug: slug.trim() },
        select: {
          id: true,
          slug: true,
          title: true,
          status: true,
          startsAt: true,
          endsAt: true,
          standingsFinalizedAt: true,
          wrongSubmissionPenaltyMinutes: true,
        },
      });

      if (!contest) {
        return null;
      }

      if (contest.status === 'DRAFT' && actor?.role !== 'ADMIN') {
        return null;
      }

      const effectiveStatus = computeEffectiveContestStatus(contest, now);
      const isCancelled = effectiveStatus === 'CANCELLED';

      if (isCancelled) {
        const pagination = normalizePagination({
          page: paginationInput?.page,
          pageSize: Math.min(paginationInput?.pageSize ?? 20, 50),
        });
        return {
          contest: {
            id: contest.id,
            slug: contest.slug,
            title: contest.title,
            effectiveStatus,
            startsAt: contest.startsAt,
            endsAt: contest.endsAt,
            standingsFinalizedAt: null,
            wrongSubmissionPenaltyMinutes: contest.wrongSubmissionPenaltyMinutes,
          },
          isFinalized: false,
          isCancelled: true,
          items: [],
          meta: buildPaginationMeta(pagination, 0),
        };
      }

      const page = await this.getContestLeaderboard(contest.id, paginationInput);

      return {
        contest: {
          id: contest.id,
          slug: contest.slug,
          title: contest.title,
          effectiveStatus,
          startsAt: contest.startsAt,
          endsAt: contest.endsAt,
          standingsFinalizedAt: contest.standingsFinalizedAt,
          wrongSubmissionPenaltyMinutes: contest.wrongSubmissionPenaltyMinutes,
        },
        isFinalized: contest.standingsFinalizedAt !== null,
        isCancelled: false,
        items: page.items,
        meta: page.meta,
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to fetch contest standings.');
    }
  }

  public async verifyContestSubmissionEligibility(
    contestId: string,
    userId: string,
    problemId: string,
    now: Date = new Date(),
  ): Promise<ContestSubmissionEligibilityResult | null> {
    try {
      const contest = await this.prisma.contest.findUnique({
        where: { id: contestId },
        select: {
          id: true,
          slug: true,
          status: true,
          startsAt: true,
          endsAt: true,
        },
      });

      if (!contest) {
        return null;
      }

      const [participant, contestProblem] = await Promise.all([
        this.prisma.contestParticipant.findUnique({
          where: {
            contestId_userId: {
              contestId: contest.id,
              userId,
            },
          },
          select: { userId: true },
        }),
        this.prisma.contestProblem.findUnique({
          where: {
            contestId_problemId: {
              contestId: contest.id,
              problemId,
            },
          },
          select: { problemId: true },
        }),
      ]);

      return {
        contestId: contest.id,
        contestSlug: contest.slug,
        effectiveStatus: computeEffectiveContestStatus(contest, now),
        isRegistered: participant !== null,
        problemInContest: contestProblem !== null,
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to verify contest submission eligibility.');
    }
  }

  public async createContestForAdmin(
    actor: RepositoryActor,
    input: CreateContestAdminInput,
  ): Promise<{ id: string; slug: string; status: ContestStatus }> {
    assertAdminActor(actor, 'createContestForAdmin');

    if (input.endsAt <= input.startsAt) {
      throw new RepositoryError('VALIDATION_ERROR', 'Contest endsAt must be after startsAt.');
    }

    if (input.registrationClosesAt && input.registrationClosesAt > input.endsAt) {
      throw new RepositoryError(
        'VALIDATION_ERROR',
        'Contest registrationClosesAt cannot be after endsAt.',
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const contest = await tx.contest.create({
          data: {
            slug: input.slug.trim(),
            title: input.title.trim(),
            description: input.description ?? null,
            startsAt: input.startsAt,
            endsAt: input.endsAt,
            registrationClosesAt: input.registrationClosesAt ?? null,
            isRegistrationOpen: input.isRegistrationOpen ?? true,
            wrongSubmissionPenaltyMinutes: input.wrongSubmissionPenaltyMinutes ?? 20,
            status: input.status ?? 'DRAFT',
            ...(input.problems && input.problems.length > 0
              ? {
                  problems: {
                    create: input.problems.map((cp) => ({
                      problemId: cp.problemId,
                      order: cp.order,
                      points: cp.points,
                    })),
                  },
                }
              : {}),
          },
          select: {
            id: true,
            slug: true,
            status: true,
          },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: actor.userId,
            action: 'CONTEST_CREATED',
            entityType: 'Contest',
            entityId: contest.id,
            metadata: {
              slug: contest.slug,
              startsAt: input.startsAt.toISOString(),
              endsAt: input.endsAt.toISOString(),
            },
          },
        });

        return contest;
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to create contest.');
    }
  }

  public async updateContestForAdmin(
    actor: RepositoryActor,
    contestId: string,
    input: UpdateContestAdminInput,
    now: Date = new Date(),
  ): Promise<ContestDetailDto> {
    assertAdminActor(actor, 'updateContestForAdmin');

    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.contest.findUnique({
          where: { id: contestId },
          select: {
            id: true,
            status: true,
            startsAt: true,
            endsAt: true,
            registrationClosesAt: true,
          },
        });

        if (!existing) {
          throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
        }

        const effectiveStatus = computeEffectiveContestStatus(existing, now);
        if (effectiveStatus === 'CANCELLED' || effectiveStatus === 'ARCHIVED') {
          throw new RepositoryError(
            'INVALID_STATE_TRANSITION',
            `Cannot edit contest in state: ${effectiveStatus}`,
          );
        }

        const scheduleChanged =
          input.startsAt !== undefined ||
          input.endsAt !== undefined ||
          input.wrongSubmissionPenaltyMinutes !== undefined;
        if (scheduleChanged && (effectiveStatus === 'RUNNING' || effectiveStatus === 'ENDED')) {
          throw new RepositoryError(
            'INVALID_STATE_TRANSITION',
            `Cannot modify contest schedule or penalty once contest is ${effectiveStatus}.`,
          );
        }

        const nextStartsAt = input.startsAt ?? existing.startsAt;
        const nextEndsAt = input.endsAt ?? existing.endsAt;
        const nextRegClose =
          input.registrationClosesAt !== undefined
            ? input.registrationClosesAt
            : existing.registrationClosesAt;

        if (nextEndsAt <= nextStartsAt) {
          throw new RepositoryError('VALIDATION_ERROR', 'Contest endsAt must be after startsAt.');
        }

        if (nextRegClose && nextRegClose > nextEndsAt) {
          throw new RepositoryError(
            'VALIDATION_ERROR',
            'Contest registrationClosesAt cannot be after endsAt.',
          );
        }

        await tx.contest.update({
          where: { id: contestId },
          data: {
            ...(input.title !== undefined ? { title: input.title.trim() } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
            ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
            ...(input.registrationClosesAt !== undefined
              ? { registrationClosesAt: input.registrationClosesAt }
              : {}),
            ...(input.isRegistrationOpen !== undefined
              ? { isRegistrationOpen: input.isRegistrationOpen }
              : {}),
            ...(input.wrongSubmissionPenaltyMinutes !== undefined
              ? { wrongSubmissionPenaltyMinutes: input.wrongSubmissionPenaltyMinutes }
              : {}),
          },
          select: { id: true },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: actor.userId,
            action: 'CONTEST_UPDATED',
            entityType: 'Contest',
            entityId: contestId,
            metadata: {
              updatedFields: Object.keys(input),
            },
          },
        });
      });

      const updated = await this.findContestByIdForAdmin(actor, contestId, now);
      if (!updated) {
        throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
      }
      return updated;
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to update contest.');
    }
  }

  public async replaceContestProblemsForAdmin(
    actor: RepositoryActor,
    contestId: string,
    problems: readonly ContestProblemAdminInput[],
    now: Date = new Date(),
  ): Promise<ContestDetailDto> {
    assertAdminActor(actor, 'replaceContestProblemsForAdmin');

    try {
      await this.prisma.$transaction(async (tx) => {
        const contest = await tx.contest.findUnique({
          where: { id: contestId },
          select: {
            id: true,
            status: true,
            startsAt: true,
            endsAt: true,
          },
        });

        if (!contest) {
          throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
        }

        const effectiveStatus = computeEffectiveContestStatus(contest, now);
        if (effectiveStatus !== 'DRAFT' && effectiveStatus !== 'UPCOMING') {
          throw new RepositoryError(
            'INVALID_STATE_TRANSITION',
            `Cannot modify contest problem set once contest is ${effectiveStatus}.`,
          );
        }

        if (problems.length > 0) {
          const problemIds = problems.map((p) => p.problemId);
          const found = await tx.problem.findMany({
            where: {
              id: { in: problemIds },
              status: 'PUBLISHED',
            },
            select: { id: true },
          });

          if (found.length !== problemIds.length) {
            throw new RepositoryError(
              'VALIDATION_ERROR',
              'All contest problems must exist and be in PUBLISHED status.',
            );
          }
        }

        await tx.contestProblem.deleteMany({ where: { contestId } });

        if (problems.length > 0) {
          await tx.contestProblem.createMany({
            data: problems.map((cp) => ({
              contestId,
              problemId: cp.problemId,
              order: cp.order,
              points: cp.points,
            })),
          });
        }

        await tx.auditLog.create({
          data: {
            actorUserId: actor.userId,
            action: 'CONTEST_PROBLEMS_REPLACED',
            entityType: 'Contest',
            entityId: contestId,
            metadata: {
              problemCount: problems.length,
            },
          },
        });
      });

      const updated = await this.findContestByIdForAdmin(actor, contestId, now);
      if (!updated) {
        throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
      }
      return updated;
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to replace contest problems.');
    }
  }

  public async transitionContestStatusForAdmin(
    actor: RepositoryActor,
    contestId: string,
    action: ContestAdminTransitionAction,
    now: Date = new Date(),
  ): Promise<ContestDetailDto> {
    assertAdminActor(actor, 'transitionContestStatusForAdmin');

    try {
      await this.prisma.$transaction(async (tx) => {
        const contest = await tx.contest.findUnique({
          where: { id: contestId },
          select: {
            id: true,
            status: true,
            startsAt: true,
            endsAt: true,
            standingsFinalizedAt: true,
            _count: {
              select: {
                problems: true,
              },
            },
          },
        });

        if (!contest) {
          throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
        }

        const effectiveStatus = computeEffectiveContestStatus(contest, now);
        let nextStatus: ContestStatus;
        let archivedAtUpdate: Date | undefined;

        if (action === 'publish') {
          if (effectiveStatus !== 'DRAFT') {
            throw new RepositoryError(
              'INVALID_STATE_TRANSITION',
              `Cannot publish contest from state: ${effectiveStatus}`,
            );
          }
          if (contest._count.problems === 0) {
            throw new RepositoryError(
              'VALIDATION_ERROR',
              'Cannot publish a contest with zero problems.',
            );
          }
          if (contest.endsAt <= contest.startsAt) {
            throw new RepositoryError(
              'VALIDATION_ERROR',
              'Contest endsAt must be after startsAt before publishing.',
            );
          }
          nextStatus = 'UPCOMING';
        } else if (action === 'cancel') {
          if (
            effectiveStatus !== 'DRAFT' &&
            effectiveStatus !== 'UPCOMING' &&
            effectiveStatus !== 'RUNNING'
          ) {
            throw new RepositoryError(
              'INVALID_STATE_TRANSITION',
              `Cannot cancel contest from state: ${effectiveStatus}`,
            );
          }
          nextStatus = 'CANCELLED';
        } else {
          // archive
          if (effectiveStatus !== 'ENDED' && effectiveStatus !== 'CANCELLED') {
            throw new RepositoryError(
              'INVALID_STATE_TRANSITION',
              `Cannot archive contest from state: ${effectiveStatus}`,
            );
          }
          nextStatus = 'ARCHIVED';
          archivedAtUpdate = now;
        }

        await tx.contest.update({
          where: { id: contestId },
          data: {
            status: nextStatus,
            ...(action === 'cancel'
              ? { isRegistrationOpen: false, standingsFinalizedAt: null }
              : {}),
            ...(archivedAtUpdate ? { archivedAt: archivedAtUpdate } : {}),
          },
          select: { id: true },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: actor.userId,
            action: `CONTEST_${action.toUpperCase()}`,
            entityType: 'Contest',
            entityId: contestId,
            metadata: {
              fromStatus: effectiveStatus,
              toStatus: nextStatus,
            },
          },
        });
      });

      const updated = await this.findContestByIdForAdmin(actor, contestId, now);
      if (!updated) {
        throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
      }
      return updated;
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to transition contest status.');
    }
  }

  public async listContestParticipantsForAdmin(
    actor: RepositoryActor,
    contestId: string,
    paginationInput?: PaginationInput,
  ): Promise<PaginatedResult<ContestLeaderboardEntryDto>> {
    assertAdminActor(actor, 'listContestParticipantsForAdmin');

    const contest = await this.prisma.contest.findUnique({
      where: { id: contestId },
      select: { id: true },
    });
    if (!contest) {
      throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
    }

    return this.getContestLeaderboard(contestId, paginationInput);
  }

  /**
   * Atomically finalizes an `ENDED` contest's standings.
   *
   * Security & integrity guarantees:
   * - Locks the `Contest` row (`FOR UPDATE`) to prevent concurrent finalization races.
   * - Rejects `CANCELLED`, `DRAFT`, `UPCOMING`, and `RUNNING` contests.
   * - Refuses to finalize while ANY eligible submission is still `QUEUED` or `RUNNING`
   *   (throws `ContestJudgingIncompleteError`).
   * - Strictly idempotent: if `standingsFinalizedAt` is already set, returns the
   *   persisted snapshot without re-incrementing `Profile.contestCount`.
   * - Does NOT invent automatic Elo/rating deltas (preserves existing rating fields).
   */
  public async finalizeContestForAdmin(
    actor: RepositoryActor,
    contestId: string,
    now: Date = new Date(),
  ): Promise<FinalizeContestResultDto> {
    assertAdminActor(actor, 'finalizeContestForAdmin');

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Lock contest row to serialize concurrent finalization attempts
        await tx.$queryRaw`SELECT id FROM "Contest" WHERE id = ${contestId}::uuid FOR UPDATE`;

        const contest = await tx.contest.findUnique({
          where: { id: contestId },
          select: {
            id: true,
            slug: true,
            status: true,
            startsAt: true,
            endsAt: true,
            wrongSubmissionPenaltyMinutes: true,
            standingsFinalizedAt: true,
            problems: {
              select: {
                problemId: true,
                points: true,
              },
            },
          },
        });

        if (!contest) {
          throw new RepositoryError('NOT_FOUND', `Contest not found: ${contestId}`);
        }

        if (contest.status === 'CANCELLED') {
          throw new RepositoryError(
            'INVALID_STATE_TRANSITION',
            'Cancelled contests cannot produce finalized competitive standings.',
          );
        }

        const effectiveStatus = computeEffectiveContestStatus(contest, now);
        if (effectiveStatus !== 'ENDED' && effectiveStatus !== 'ARCHIVED') {
          throw new RepositoryError(
            'INVALID_STATE_TRANSITION',
            `Contest can only be finalized after ending; current state is ${effectiveStatus}.`,
          );
        }

        const participants = await tx.contestParticipant.findMany({
          where: { contestId: contest.id },
          select: {
            userId: true,
            registeredAt: true,
          },
        });

        // Idempotency guard: already finalized
        if (contest.standingsFinalizedAt !== null) {
          return {
            contestId: contest.id,
            contestSlug: contest.slug,
            finalized: true,
            alreadyFinalized: true,
            standingsFinalizedAt: contest.standingsFinalizedAt,
            participantCount: participants.length,
          };
        }

        const problemPointsById = new Map<string, number>(
          contest.problems.map((cp) => [cp.problemId, cp.points]),
        );
        const eligibleProblemIds = Array.from(problemPointsById.keys());

        // Block finalization while any eligible submission is still QUEUED or RUNNING
        const pendingCount =
          eligibleProblemIds.length === 0
            ? 0
            : await tx.submission.count({
                where: {
                  contestId: contest.id,
                  source: 'SUBMIT',
                  mode: 'CONTEST',
                  problemId: { in: eligibleProblemIds },
                  createdAt: {
                    gte: contest.startsAt,
                    lte: contest.endsAt,
                  },
                  status: { in: ['QUEUED', 'RUNNING'] },
                },
              });

        if (pendingCount > 0) {
          throw new ContestJudgingIncompleteError(pendingCount);
        }

        const allSubmissions =
          eligibleProblemIds.length === 0
            ? []
            : await tx.submission.findMany({
                where: {
                  contestId: contest.id,
                  source: 'SUBMIT',
                  mode: 'CONTEST',
                  problemId: { in: eligibleProblemIds },
                  createdAt: {
                    gte: contest.startsAt,
                    lte: contest.endsAt,
                  },
                },
                select: {
                  id: true,
                  userId: true,
                  problemId: true,
                  source: true,
                  mode: true,
                  status: true,
                  createdAt: true,
                },
              });

        const submissionsByUser = new Map<string, ContestSubmissionForScoring[]>();
        for (const sub of allSubmissions) {
          const list = submissionsByUser.get(sub.userId);
          if (list) {
            list.push(sub);
          } else {
            submissionsByUser.set(sub.userId, [sub]);
          }
        }

        const computed = participants.map((participant) => {
          const standing = computeContestParticipantStanding({
            startsAt: contest.startsAt,
            endsAt: contest.endsAt,
            wrongSubmissionPenaltyMinutes: contest.wrongSubmissionPenaltyMinutes,
            problemPointsById,
            submissions: submissionsByUser.get(participant.userId) ?? [],
          });
          return {
            userId: participant.userId,
            registeredAt: participant.registeredAt,
            ...standing,
          };
        });

        computed.sort(compareContestStandings);

        for (let idx = 0; idx < computed.length; idx += 1) {
          const entry = computed[idx];
          if (!entry) {
            continue;
          }
          await tx.contestParticipant.update({
            where: {
              contestId_userId: {
                contestId: contest.id,
                userId: entry.userId,
              },
            },
            data: {
              finalScore: entry.finalScore,
              penaltyMinutes: entry.penaltyMinutes,
              solvedCount: entry.solvedCount,
              lastAcceptedAt: entry.lastAcceptedAt,
              rank: idx + 1,
            },
          });

          await tx.profile.updateMany({
            where: { userId: entry.userId },
            data: {
              contestCount: { increment: 1 },
            },
          });
        }

        await tx.contest.update({
          where: { id: contest.id },
          data: {
            status: contest.status === 'ARCHIVED' ? 'ARCHIVED' : 'ENDED',
            standingsFinalizedAt: now,
          },
          select: { id: true },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: actor.userId,
            action: 'CONTEST_FINALIZED',
            entityType: 'Contest',
            entityId: contest.id,
            metadata: {
              participantCount: computed.length,
              standingsFinalizedAt: now.toISOString(),
            },
          },
        });

        return {
          contestId: contest.id,
          contestSlug: contest.slug,
          finalized: true,
          alreadyFinalized: false,
          standingsFinalizedAt: now,
          participantCount: computed.length,
        };
      });
    } catch (error) {
      if (error instanceof ContestJudgingIncompleteError) {
        throw error;
      }
      throw mapPrismaRepositoryError(error, 'Failed to finalize contest standings.');
    }
  }
}
