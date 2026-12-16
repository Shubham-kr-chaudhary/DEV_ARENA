import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type {
  GlobalLeaderboardEntryDto,
  GlobalLeaderboardQueryOptions,
  PaginatedResult,
  PaginationInput,
} from '../src/repositories/index.js';
import type { LeaderboardRepositoryPort } from '../src/services/leaderboard.service.js';

describe('Phase 10 — Global Leaderboard API', () => {
  const sampleEntries: GlobalLeaderboardEntryDto[] = [
    {
      rank: 1,
      userId: '11111111-1111-4111-8111-111111111111',
      username: 'alpha',
      displayName: 'Alpha Coder',
      avatarUrl: null,
      rating: 1850,
      maxRating: 1900,
      rankTitle: 'Expert',
      solvedCount: 40,
      contestCount: 5,
    },
    {
      rank: 2,
      userId: '22222222-2222-4222-8222-222222222222',
      username: 'beta',
      displayName: 'Beta Dev',
      avatarUrl: null,
      rating: 1850,
      maxRating: 1850,
      rankTitle: 'Expert',
      solvedCount: 55,
      contestCount: 3,
    },
    {
      rank: 3,
      userId: '33333333-3333-4333-8333-333333333333',
      username: 'gamma',
      displayName: 'Gamma Solver',
      avatarUrl: null,
      rating: 1500,
      maxRating: 1500,
      rankTitle: 'Specialist',
      solvedCount: 100,
      contestCount: 9,
    },
  ];

  function createLeaderboardApp() {
    const leaderboardRepository: LeaderboardRepositoryPort = {
      async getGlobalLeaderboard(
        paginationInput?: PaginationInput,
        options?: GlobalLeaderboardQueryOptions,
      ): Promise<PaginatedResult<GlobalLeaderboardEntryDto>> {
        const sortBy = options?.sortBy ?? 'rating';
        const search = options?.search?.trim().toLowerCase();
        const filtered = sampleEntries.filter((entry) => {
          if (!search) {
            return true;
          }
          return (
            entry.username.toLowerCase().includes(search) ||
            (entry.displayName?.toLowerCase().includes(search) ?? false)
          );
        });

        const sorted = [...filtered].sort((a, b) => {
          if (sortBy === 'solved') {
            return (
              b.solvedCount - a.solvedCount ||
              b.rating - a.rating ||
              b.contestCount - a.contestCount ||
              a.username.localeCompare(b.username) ||
              a.userId.localeCompare(b.userId)
            );
          }
          if (sortBy === 'contests') {
            return (
              b.contestCount - a.contestCount ||
              b.rating - a.rating ||
              b.solvedCount - a.solvedCount ||
              a.username.localeCompare(b.username) ||
              a.userId.localeCompare(b.userId)
            );
          }
          return (
            b.rating - a.rating ||
            b.solvedCount - a.solvedCount ||
            b.contestCount - a.contestCount ||
            a.username.localeCompare(b.username) ||
            a.userId.localeCompare(b.userId)
          );
        });

        const page = paginationInput?.page ?? 1;
        const pageSize = paginationInput?.pageSize ?? 20;
        const skip = (page - 1) * pageSize;
        const sliced = sorted.slice(skip, skip + pageSize).map((item, idx) => ({
          ...item,
          rank: skip + idx + 1,
        }));

        return {
          items: sliced,
          meta: {
            page,
            pageSize,
            totalItems: sorted.length,
            totalPages: sorted.length === 0 ? 0 : Math.ceil(sorted.length / pageSize),
          },
        };
      },
    };

    return createApp({ leaderboardRepository });
  }

  it('orders global rankings deterministically with tie-breaking across sortBy modes', async () => {
    const app = createLeaderboardApp();

    // Rating tie (1850 vs 1850) breaks on solvedCount DESC -> beta before alpha
    const ratingRes = await app.request('/api/v1/leaderboards/global?sortBy=rating');
    expect(ratingRes.status).toBe(200);
    const ratingBody = (await ratingRes.json()) as {
      sortBy: string;
      items: Array<{ rank: number; username: string }>;
    };
    expect(ratingBody.sortBy).toBe('rating');
    expect(ratingBody.items.map((i) => `${i.rank}:${i.username}`)).toEqual([
      '1:beta',
      '2:alpha',
      '3:gamma',
    ]);

    // Sort by solvedCount -> gamma first
    const solvedRes = await app.request('/api/v1/leaderboards/global?sortBy=solved');
    expect(solvedRes.status).toBe(200);
    const solvedBody = (await solvedRes.json()) as {
      items: Array<{ rank: number; username: string }>;
    };
    expect(solvedBody.items.map((i) => i.username)).toEqual(['gamma', 'beta', 'alpha']);
  });

  it('supports search filtering and enforces pagination caps', async () => {
    const app = createLeaderboardApp();

    const searchRes = await app.request('/api/v1/leaderboards/global?search=gam');
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as { items: Array<{ username: string }> };
    expect(searchBody.items).toHaveLength(1);
    expect(searchBody.items[0]?.username).toBe('gamma');

    const badPageSizeRes = await app.request('/api/v1/leaderboards/global?pageSize=250');
    expect(badPageSizeRes.status).toBe(400);
  });
});
