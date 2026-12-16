import { globalLeaderboardQuerySchema } from '@devarena/api-contracts';
import { Hono } from 'hono';
import { createRateLimitMiddleware, type RateLimitStore } from '../../middleware/index.js';
import type { LeaderboardService } from '../../services/leaderboard.service.js';

export interface LeaderboardRoutesDependencies {
  readonly leaderboardService: LeaderboardService;
  readonly rateLimitStore: RateLimitStore;
  readonly trustProxy: boolean;
  readonly nowFn?: (() => Date) | undefined;
}

function cleanEmptyQueryParams(rawQuery: Record<string, string>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawQuery)) {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      cleaned[key] = trimmed;
    }
  }
  return cleaned;
}

export function createLeaderboardRoutes(deps: LeaderboardRoutesDependencies): Hono {
  const router = new Hono();

  const leaderboardRateLimiter = createRateLimitMiddleware({
    store: deps.rateLimitStore,
    windowMs: 60 * 1000,
    maxRequests: 60,
    namespace: 'leaderboards:global',
    trustProxy: deps.trustProxy,
    nowFn: deps.nowFn ? () => (deps.nowFn ? deps.nowFn().getTime() : Date.now()) : undefined,
  });

  router.get('/global', leaderboardRateLimiter, async (c) => {
    const query = globalLeaderboardQuerySchema.parse(cleanEmptyQueryParams(c.req.query()));
    const response = await deps.leaderboardService.getGlobalLeaderboard(query);
    return c.json(response, 200);
  });

  return router;
}
