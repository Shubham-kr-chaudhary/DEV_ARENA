import type {
  ContestStatus,
  Difficulty,
  ExecutionMode,
  PrismaClient,
  Role,
  SubmissionStatus,
  UserStatus,
} from '../generated/prisma/client.js';
import { computeEffectiveContestStatus } from './contest.repository.js';
import {
  buildPaginationMeta,
  mapPrismaRepositoryError,
  normalizePagination,
  RepositoryError,
  type PaginatedResult,
  type PaginationInput,
} from './types.js';

export interface CreateUserWithProfileInput {
  readonly email: string;
  readonly username: string;
  readonly passwordHash?: string | null | undefined;
  readonly displayName?: string | null | undefined;
  readonly bio?: string | null | undefined;
  readonly avatarUrl?: string | null | undefined;
  readonly role?: Role | undefined;
}

export interface SafeProfileDto {
  readonly id: string;
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly bio: string | null;
  readonly avatarUrl: string | null;
  readonly isPublic?: boolean | undefined;
  readonly showSubmissionHistory?: boolean | undefined;
  readonly rating: number;
  readonly maxRating: number;
  readonly rankTitle: string;
  readonly solvedCount: number;
  readonly attemptedCount: number;
  readonly contestCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SafeUserWithProfileDto {
  readonly id: string;
  readonly email: string;
  readonly role: Role;
  readonly status: UserStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly profile: SafeProfileDto | null;
}

export interface AuthUserCredentialsRecord {
  readonly id: string;
  readonly email: string;
  readonly passwordHash: string | null;
  readonly role: Role;
  readonly status: UserStatus;
  readonly profile: {
    readonly username: string;
    readonly displayName: string | null;
  } | null;
}

export interface PublicUserProfileDto {
  readonly username: string;
  readonly displayName: string | null;
  readonly bio: string | null;
  readonly avatarUrl: string | null;
  readonly rating: number;
  readonly maxRating: number;
  readonly rankTitle: string;
  readonly solvedCount: number;
  readonly attemptedCount: number;
  readonly contestCount: number;
  readonly createdAt: Date;
  readonly ratingHistory: ReadonlyArray<{
    readonly id: string;
    readonly contestId: string | null;
    readonly rating: number;
    readonly delta: number;
    readonly reason: string;
    readonly createdAt: Date;
  }>;
}

export interface ProfileStatsRecord {
  readonly totalSolved: number;
  readonly solvedByDifficulty: {
    readonly EASY: number;
    readonly MEDIUM: number;
    readonly HARD: number;
  };
  readonly totalSubmissions: number;
  readonly acceptedSubmissions: number;
  readonly acceptanceRate: number;
  readonly attemptedCount: number;
  readonly contestCount: number;
  readonly bestContestRank: number | null;
}

export interface ProfileContestHistoryRecord {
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

export interface FullProfileDetailsRecord {
  readonly userId: string;
  readonly userStatus: UserStatus;
  readonly username: string;
  readonly displayName: string | null;
  readonly bio: string | null;
  readonly avatarUrl: string | null;
  readonly isPublic: boolean;
  readonly showSubmissionHistory: boolean;
  readonly rating: number;
  readonly maxRating: number;
  readonly rankTitle: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly stats: ProfileStatsRecord;
  readonly ratingHistory: ReadonlyArray<{
    readonly id: string;
    readonly contestId: string | null;
    readonly rating: number;
    readonly delta: number;
    readonly reason: string;
    readonly createdAt: Date;
  }>;
  readonly contestHistory: ReadonlyArray<ProfileContestHistoryRecord>;
}

export interface UpdateProfileInput {
  readonly displayName?: string | null | undefined;
  readonly bio?: string | null | undefined;
  readonly avatarUrl?: string | null | undefined;
  readonly isPublic?: boolean | undefined;
  readonly showSubmissionHistory?: boolean | undefined;
}

export interface ProfileSubmissionRecord {
  readonly id: string;
  readonly problem: {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly difficulty: Difficulty;
  };
  readonly language: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly version: string;
  };
  readonly contestId: string | null;
  readonly mode: ExecutionMode;
  readonly status: SubmissionStatus;
  readonly score: number;
  readonly passedTests: number;
  readonly totalTests: number;
  readonly executionTimeMs: number | null;
  readonly memoryUsedKb: number | null;
  readonly createdAt: Date;
}

export interface CreateSessionInput {
  readonly userId: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly ipAddress?: string | null | undefined;
  readonly userAgent?: string | null | undefined;
}

export interface ActiveSessionWithUserDto {
  readonly sessionId: string;
  readonly expiresAt: Date;
  readonly user: SafeUserWithProfileDto;
}

const SAFE_PROFILE_SELECT = {
  id: true,
  userId: true,
  username: true,
  displayName: true,
  bio: true,
  avatarUrl: true,
  isPublic: true,
  showSubmissionHistory: true,
  rating: true,
  maxRating: true,
  rankTitle: true,
  solvedCount: true,
  attemptedCount: true,
  contestCount: true,
  createdAt: true,
  updatedAt: true,
} as const;

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  role: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  profile: {
    select: SAFE_PROFILE_SELECT,
  },
} as const;

export class UserRepository {
  public constructor(private readonly prisma: PrismaClient) {}

  public async createUserWithProfile(
    input: CreateUserWithProfileInput,
  ): Promise<SafeUserWithProfileDto> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const normalizedUsername = input.username.trim();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: normalizedEmail,
            passwordHash: input.passwordHash ?? null,
            role: input.role ?? 'USER',
            status: 'ACTIVE',
            profile: {
              create: {
                username: normalizedUsername,
                displayName: input.displayName ?? null,
                bio: input.bio ?? null,
                avatarUrl: input.avatarUrl ?? null,
              },
            },
          },
          select: SAFE_USER_SELECT,
        });

        return user;
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to create user and profile.');
    }
  }

  public async findSafeUserById(userId: string): Promise<SafeUserWithProfileDto | null> {
    try {
      return await this.prisma.user.findUnique({
        where: { id: userId },
        select: SAFE_USER_SELECT,
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to look up user by ID.');
    }
  }

  public async findAuthUserByEmail(email: string): Promise<AuthUserCredentialsRecord | null> {
    try {
      return await this.prisma.user.findUnique({
        where: { email: email.trim().toLowerCase() },
        select: {
          id: true,
          email: true,
          passwordHash: true,
          role: true,
          status: true,
          profile: {
            select: {
              username: true,
              displayName: true,
            },
          },
        },
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to look up user credentials by email.');
    }
  }

  public async updateUserPasswordHash(userId: string, passwordHash: string): Promise<void> {
    try {
      await this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash },
        select: { id: true },
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to update user password hash.');
    }
  }

  public async findPublicProfileByUsername(username: string): Promise<PublicUserProfileDto | null> {
    try {
      const profile = await this.prisma.profile.findUnique({
        where: { username: username.trim() },
        select: {
          username: true,
          displayName: true,
          bio: true,
          avatarUrl: true,
          rating: true,
          maxRating: true,
          rankTitle: true,
          solvedCount: true,
          attemptedCount: true,
          contestCount: true,
          createdAt: true,
          user: {
            select: {
              status: true,
              ratingHistory: {
                orderBy: { createdAt: 'desc' },
                take: 25,
                select: {
                  id: true,
                  contestId: true,
                  rating: true,
                  delta: true,
                  reason: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      });

      if (!profile || profile.user.status === 'DELETED') {
        return null;
      }

      return {
        username: profile.username,
        displayName: profile.displayName,
        bio: profile.bio,
        avatarUrl: profile.avatarUrl,
        rating: profile.rating,
        maxRating: profile.maxRating,
        rankTitle: profile.rankTitle,
        solvedCount: profile.solvedCount,
        attemptedCount: profile.attemptedCount,
        contestCount: profile.contestCount,
        createdAt: profile.createdAt,
        ratingHistory: profile.user.ratingHistory,
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to fetch public developer profile.');
    }
  }

  private async assembleProfileDetails(
    profile: {
      readonly userId: string;
      readonly username: string;
      readonly displayName: string | null;
      readonly bio: string | null;
      readonly avatarUrl: string | null;
      readonly isPublic: boolean;
      readonly showSubmissionHistory: boolean;
      readonly rating: number;
      readonly maxRating: number;
      readonly rankTitle: string;
      readonly createdAt: Date;
      readonly updatedAt: Date;
      readonly user: {
        readonly status: UserStatus;
        readonly ratingHistory: ReadonlyArray<{
          readonly id: string;
          readonly contestId: string | null;
          readonly rating: number;
          readonly delta: number;
          readonly reason: string;
          readonly createdAt: Date;
        }>;
      };
    },
    now: Date,
  ): Promise<FullProfileDetailsRecord> {
    const [
      solvedProgress,
      attemptedCount,
      totalSubmissions,
      acceptedSubmissions,
      contestParticipants,
    ] = await Promise.all([
      this.prisma.userProblemProgress.findMany({
        where: { userId: profile.userId, solved: true },
        select: {
          problem: {
            select: {
              difficulty: true,
            },
          },
        },
      }),
      this.prisma.userProblemProgress.count({
        where: { userId: profile.userId },
      }),
      this.prisma.submission.count({
        where: { userId: profile.userId, source: 'SUBMIT' },
      }),
      this.prisma.submission.count({
        where: { userId: profile.userId, source: 'SUBMIT', status: 'ACCEPTED' },
      }),
      this.prisma.contestParticipant.findMany({
        where: {
          userId: profile.userId,
          contest: {
            status: { not: 'DRAFT' },
          },
        },
        orderBy: { registeredAt: 'desc' },
        take: 25,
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
    ]);

    const solvedByDifficulty = {
      EASY: 0,
      MEDIUM: 0,
      HARD: 0,
    };
    for (const row of solvedProgress) {
      solvedByDifficulty[row.problem.difficulty] += 1;
    }

    const totalSolved = solvedProgress.length;
    const acceptanceRate =
      totalSubmissions > 0 ? Math.round((acceptedSubmissions / totalSubmissions) * 10000) / 100 : 0;

    const contestHistory: ProfileContestHistoryRecord[] = contestParticipants.map((row) => ({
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

    const finalizedRanks = contestParticipants
      .map((row) => row.rank)
      .filter((rank): rank is number => rank !== null);
    const bestContestRank = finalizedRanks.length > 0 ? Math.min(...finalizedRanks) : null;

    const totalContestCount = await this.prisma.contestParticipant.count({
      where: {
        userId: profile.userId,
        contest: {
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          standingsFinalizedAt: { not: null },
        },
      },
    });

    return {
      userId: profile.userId,
      userStatus: profile.user.status,
      username: profile.username,
      displayName: profile.displayName,
      bio: profile.bio,
      avatarUrl: profile.avatarUrl,
      isPublic: profile.isPublic,
      showSubmissionHistory: profile.showSubmissionHistory,
      rating: profile.rating,
      maxRating: profile.maxRating,
      rankTitle: profile.rankTitle,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      stats: {
        totalSolved,
        solvedByDifficulty,
        totalSubmissions,
        acceptedSubmissions,
        acceptanceRate,
        attemptedCount,
        contestCount: totalContestCount,
        bestContestRank,
      },
      ratingHistory: profile.user.ratingHistory,
      contestHistory,
    };
  }

  public async findProfileDetailsByUsername(
    username: string,
    now: Date = new Date(),
  ): Promise<FullProfileDetailsRecord | null> {
    try {
      const profile = await this.prisma.profile.findUnique({
        where: { username: username.trim() },
        select: {
          userId: true,
          username: true,
          displayName: true,
          bio: true,
          avatarUrl: true,
          isPublic: true,
          showSubmissionHistory: true,
          rating: true,
          maxRating: true,
          rankTitle: true,
          createdAt: true,
          updatedAt: true,
          user: {
            select: {
              status: true,
              ratingHistory: {
                orderBy: { createdAt: 'desc' },
                take: 25,
                select: {
                  id: true,
                  contestId: true,
                  rating: true,
                  delta: true,
                  reason: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      });

      if (!profile || profile.user.status === 'DELETED') {
        return null;
      }

      return await this.assembleProfileDetails(profile, now);
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to fetch developer profile details.');
    }
  }

  public async findProfileDetailsByUserId(
    userId: string,
    now: Date = new Date(),
  ): Promise<FullProfileDetailsRecord | null> {
    try {
      const profile = await this.prisma.profile.findUnique({
        where: { userId },
        select: {
          userId: true,
          username: true,
          displayName: true,
          bio: true,
          avatarUrl: true,
          isPublic: true,
          showSubmissionHistory: true,
          rating: true,
          maxRating: true,
          rankTitle: true,
          createdAt: true,
          updatedAt: true,
          user: {
            select: {
              status: true,
              ratingHistory: {
                orderBy: { createdAt: 'desc' },
                take: 25,
                select: {
                  id: true,
                  contestId: true,
                  rating: true,
                  delta: true,
                  reason: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      });

      if (!profile || profile.user.status === 'DELETED') {
        return null;
      }

      return await this.assembleProfileDetails(profile, now);
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to fetch user profile details.');
    }
  }

  public async updateProfileForUser(
    userId: string,
    input: UpdateProfileInput,
    now: Date = new Date(),
  ): Promise<FullProfileDetailsRecord> {
    try {
      await this.prisma.profile.update({
        where: { userId },
        data: {
          ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
          ...(input.bio !== undefined ? { bio: input.bio } : {}),
          ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
          ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
          ...(input.showSubmissionHistory !== undefined
            ? { showSubmissionHistory: input.showSubmissionHistory }
            : {}),
        },
        select: { id: true },
      });

      const updated = await this.findProfileDetailsByUserId(userId, now);
      if (!updated) {
        throw new RepositoryError('NOT_FOUND', `Profile not found for user: ${userId}`);
      }
      return updated;
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to update user profile.');
    }
  }

  /**
   * Lists paginated `SUBMIT` submission metadata for a user's profile.
   * Security invariant: Never selects or returns `sourceCode` or internal error messages.
   */
  public async listProfileSubmissionsByUserId(
    userId: string,
    filter?: { readonly status?: SubmissionStatus | undefined },
    paginationInput?: PaginationInput,
  ): Promise<PaginatedResult<ProfileSubmissionRecord>> {
    const pagination = normalizePagination({
      page: paginationInput?.page,
      pageSize: Math.min(paginationInput?.pageSize ?? 20, 50),
    });

    const where = {
      userId,
      source: 'SUBMIT' as const,
      ...(filter?.status !== undefined ? { status: filter.status } : {}),
    };

    try {
      const [rows, totalItems] = await Promise.all([
        this.prisma.submission.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: pagination.skip,
          take: pagination.take,
          select: {
            id: true,
            contestId: true,
            mode: true,
            status: true,
            score: true,
            passedTests: true,
            totalTests: true,
            executionTimeMs: true,
            memoryUsedKb: true,
            createdAt: true,
            problem: {
              select: {
                id: true,
                slug: true,
                title: true,
                difficulty: true,
              },
            },
            language: {
              select: {
                id: true,
                slug: true,
                name: true,
                version: true,
              },
            },
          },
        }),
        this.prisma.submission.count({ where }),
      ]);

      return {
        items: rows,
        meta: buildPaginationMeta(pagination, totalItems),
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to list profile submission history.');
    }
  }

  /**
   * Reconciles denormalized Profile counters (`solvedCount`, `attemptedCount`, `contestCount`)
   * from authoritative `UserProblemProgress` and finalized `ContestParticipant` records.
   */
  public async reconcileUserProfileStats(userId: string): Promise<{
    readonly solvedCount: number;
    readonly attemptedCount: number;
    readonly contestCount: number;
  }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [solvedCount, attemptedCount, contestCount] = await Promise.all([
          tx.userProblemProgress.count({ where: { userId, solved: true } }),
          tx.userProblemProgress.count({ where: { userId } }),
          tx.contestParticipant.count({
            where: {
              userId,
              contest: {
                status: { notIn: ['DRAFT', 'CANCELLED'] },
                standingsFinalizedAt: { not: null },
              },
            },
          }),
        ]);

        await tx.profile.update({
          where: { userId },
          data: {
            solvedCount,
            attemptedCount,
            contestCount,
          },
          select: { id: true },
        });

        return { solvedCount, attemptedCount, contestCount };
      });
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to reconcile profile statistics.');
    }
  }

  public async createSession(input: CreateSessionInput): Promise<{ id: string; expiresAt: Date }> {
    try {
      const session = await this.prisma.session.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
          ipAddress: input.ipAddress ?? null,
          userAgent: input.userAgent ?? null,
        },
        select: {
          id: true,
          expiresAt: true,
        },
      });

      return session;
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to persist user session.');
    }
  }

  public async findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date = new Date(),
  ): Promise<ActiveSessionWithUserDto | null> {
    try {
      const session = await this.prisma.session.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          expiresAt: true,
          revokedAt: true,
          user: {
            select: SAFE_USER_SELECT,
          },
        },
      });

      if (!session) {
        return null;
      }

      if (session.revokedAt !== null || session.expiresAt <= now) {
        return null;
      }

      if (session.user.status !== 'ACTIVE') {
        throw new RepositoryError('FORBIDDEN', 'User account is not active.');
      }

      return {
        sessionId: session.id,
        expiresAt: session.expiresAt,
        user: session.user,
      };
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to resolve active session.');
    }
  }

  public async revokeSessionByTokenHash(
    tokenHash: string,
    revokedAt: Date = new Date(),
  ): Promise<boolean> {
    try {
      const result = await this.prisma.session.updateMany({
        where: {
          tokenHash,
          revokedAt: null,
        },
        data: {
          revokedAt,
        },
      });

      return result.count > 0;
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to revoke session.');
    }
  }

  public async revokeAllUserSessions(
    userId: string,
    revokedAt: Date = new Date(),
  ): Promise<number> {
    try {
      const result = await this.prisma.session.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt,
        },
      });

      return result.count;
    } catch (error) {
      throw mapPrismaRepositoryError(error, 'Failed to revoke user sessions.');
    }
  }
}
