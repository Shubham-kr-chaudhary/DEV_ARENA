import {
  myProfileResponseSchema,
  profileSubmissionListResponseSchema,
  publicProfileResponseSchema,
  type MyProfileResponse,
  type ProfileSubmissionListQuery,
  type ProfileSubmissionListResponse,
  type PublicProfileDataDto,
  type PublicProfileResponse,
  type UpdateProfileRequest,
} from '@devarena/api-contracts';
import { ApiHttpError } from '../errors/http-error.js';
import type {
  FullProfileDetailsRecord,
  PaginatedResult,
  PaginationInput,
  ProfileSubmissionRecord,
  RepositoryActor,
  UpdateProfileInput,
} from '../repositories/index.js';
import type { SubmissionStatus } from '../generated/prisma/client.js';
import { ValidatedHttpsAvatarUrlAdapter, type AvatarStoragePort } from './avatar-storage.port.js';

export interface ProfileRepositoryPort {
  findProfileDetailsByUsername(
    username: string,
    now?: Date,
  ): Promise<FullProfileDetailsRecord | null>;
  findProfileDetailsByUserId(userId: string, now?: Date): Promise<FullProfileDetailsRecord | null>;
  updateProfileForUser(
    userId: string,
    input: UpdateProfileInput,
    now?: Date,
  ): Promise<FullProfileDetailsRecord>;
  listProfileSubmissionsByUserId(
    userId: string,
    filter?: { readonly status?: SubmissionStatus | undefined },
    paginationInput?: PaginationInput,
  ): Promise<PaginatedResult<ProfileSubmissionRecord>>;
}

export interface ProfileServiceDependencies {
  readonly profileRepository: ProfileRepositoryPort;
  readonly avatarStorage?: AvatarStoragePort | undefined;
  readonly nowFn?: (() => Date) | undefined;
}

function formatPublicProfileData(record: FullProfileDetailsRecord): PublicProfileDataDto {
  return {
    username: record.username,
    displayName: record.displayName,
    bio: record.bio,
    avatarUrl: record.avatarUrl,
    isPublic: record.isPublic,
    showSubmissionHistory: record.showSubmissionHistory,
    rating: record.rating,
    maxRating: record.maxRating,
    rankTitle: record.rankTitle,
    createdAt: record.createdAt.toISOString(),
    stats: {
      totalSolved: record.stats.totalSolved,
      solvedByDifficulty: {
        EASY: record.stats.solvedByDifficulty.EASY,
        MEDIUM: record.stats.solvedByDifficulty.MEDIUM,
        HARD: record.stats.solvedByDifficulty.HARD,
      },
      totalSubmissions: record.stats.totalSubmissions,
      acceptedSubmissions: record.stats.acceptedSubmissions,
      acceptanceRate: record.stats.acceptanceRate,
      attemptedCount: record.stats.attemptedCount,
      contestCount: record.stats.contestCount,
      bestContestRank: record.stats.bestContestRank,
    },
    ratingHistory: record.ratingHistory.map((item) => ({
      id: item.id,
      contestId: item.contestId,
      rating: item.rating,
      delta: item.delta,
      reason: item.reason,
      createdAt: item.createdAt.toISOString(),
    })),
    contestHistory: record.contestHistory.map((item) => ({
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
  };
}

export class ProfileService {
  private readonly profileRepository: ProfileRepositoryPort;
  private readonly avatarStorage: AvatarStoragePort;
  private readonly nowFn: () => Date;

  public constructor(deps: ProfileServiceDependencies) {
    this.profileRepository = deps.profileRepository;
    this.avatarStorage = deps.avatarStorage ?? new ValidatedHttpsAvatarUrlAdapter();
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  public async getMyProfile(actor: RepositoryActor): Promise<MyProfileResponse> {
    const profile = await this.profileRepository.findProfileDetailsByUserId(
      actor.userId,
      this.nowFn(),
    );
    if (!profile) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'User profile not found.');
    }

    return myProfileResponseSchema.parse({
      profile: {
        ...formatPublicProfileData(profile),
        userId: profile.userId,
        updatedAt: profile.updatedAt.toISOString(),
      },
    });
  }

  public async updateMyProfile(
    actor: RepositoryActor,
    input: UpdateProfileRequest,
  ): Promise<MyProfileResponse> {
    const normalizedAvatarUrl =
      input.avatarUrl !== undefined
        ? this.avatarStorage.validateAndNormalizeAvatarUrl(input.avatarUrl)
        : undefined;

    const normalizedDisplayName =
      input.displayName !== undefined
        ? input.displayName === null || input.displayName.length === 0
          ? null
          : input.displayName
        : undefined;

    const normalizedBio =
      input.bio !== undefined
        ? input.bio === null || input.bio.length === 0
          ? null
          : input.bio
        : undefined;

    const updated = await this.profileRepository.updateProfileForUser(
      actor.userId,
      {
        displayName: normalizedDisplayName,
        bio: normalizedBio,
        avatarUrl: normalizedAvatarUrl,
        isPublic: input.isPublic,
        showSubmissionHistory: input.showSubmissionHistory,
      },
      this.nowFn(),
    );

    return myProfileResponseSchema.parse({
      profile: {
        ...formatPublicProfileData(updated),
        userId: updated.userId,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  }

  public async getPublicProfile(
    username: string,
    viewer?: RepositoryActor | undefined,
  ): Promise<PublicProfileResponse> {
    const profile = await this.profileRepository.findProfileDetailsByUsername(
      username,
      this.nowFn(),
    );
    if (!profile) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Profile not found.');
    }

    const isOwner = viewer?.userId === profile.userId;
    const isAdmin = viewer?.role === 'ADMIN';
    if (!profile.isPublic && !isOwner && !isAdmin) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Profile not found.');
    }

    return publicProfileResponseSchema.parse({
      profile: formatPublicProfileData(profile),
      isOwner,
    });
  }

  public async listProfileSubmissions(
    username: string,
    query: ProfileSubmissionListQuery,
    viewer?: RepositoryActor | undefined,
  ): Promise<ProfileSubmissionListResponse> {
    const profile = await this.profileRepository.findProfileDetailsByUsername(
      username,
      this.nowFn(),
    );
    if (!profile) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Profile not found.');
    }

    const isOwner = viewer?.userId === profile.userId;
    const isAdmin = viewer?.role === 'ADMIN';
    if (!profile.isPublic && !isOwner && !isAdmin) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Profile not found.');
    }

    if (!profile.showSubmissionHistory && !isOwner && !isAdmin) {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'This user has restricted public access to their submission history.',
      );
    }

    const page = await this.profileRepository.listProfileSubmissionsByUserId(
      profile.userId,
      { status: query.status },
      { page: query.page, pageSize: query.pageSize },
    );

    return profileSubmissionListResponseSchema.parse({
      username: profile.username,
      items: page.items.map((item) => ({
        id: item.id,
        problem: {
          id: item.problem.id,
          slug: item.problem.slug,
          title: item.problem.title,
          difficulty: item.problem.difficulty,
        },
        language: {
          id: item.language.id,
          slug: item.language.slug,
          name: item.language.name,
          version: item.language.version,
        },
        contestId: item.contestId,
        mode: item.mode,
        status: item.status,
        score: item.score,
        passedTests: item.passedTests,
        totalTests: item.totalTests,
        executionTimeMs: item.executionTimeMs,
        memoryUsedKb: item.memoryUsedKb,
        createdAt: item.createdAt.toISOString(),
      })),
      meta: page.meta,
    });
  }
}
