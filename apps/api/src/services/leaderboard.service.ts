import {
  globalLeaderboardResponseSchema,
  type GlobalLeaderboardQuery,
  type GlobalLeaderboardResponse,
} from '@devarena/api-contracts';
import type {
  GlobalLeaderboardEntryDto,
  GlobalLeaderboardQueryOptions,
  PaginatedResult,
  PaginationInput,
} from '../repositories/index.js';

export interface LeaderboardRepositoryPort {
  getGlobalLeaderboard(
    paginationInput?: PaginationInput,
    options?: GlobalLeaderboardQueryOptions,
  ): Promise<PaginatedResult<GlobalLeaderboardEntryDto>>;
}

export class LeaderboardService {
  public constructor(private readonly leaderboardRepository: LeaderboardRepositoryPort) {}

  public async getGlobalLeaderboard(
    query: GlobalLeaderboardQuery,
  ): Promise<GlobalLeaderboardResponse> {
    const result = await this.leaderboardRepository.getGlobalLeaderboard(
      {
        page: query.page,
        pageSize: query.pageSize,
      },
      {
        sortBy: query.sortBy,
        search: query.search,
      },
    );

    return globalLeaderboardResponseSchema.parse({
      sortBy: query.sortBy,
      items: result.items.map((item) => ({
        rank: item.rank,
        userId: item.userId,
        username: item.username,
        displayName: item.displayName,
        avatarUrl: item.avatarUrl,
        rating: item.rating,
        maxRating: item.maxRating,
        rankTitle: item.rankTitle,
        solvedCount: item.solvedCount,
        contestCount: item.contestCount,
      })),
      meta: result.meta,
    });
  }
}
