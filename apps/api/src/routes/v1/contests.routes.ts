import {
  contestListQuerySchema,
  contestSlugSchema,
  contestStandingsQuerySchema,
  paginationQuerySchema,
} from '@devarena/api-contracts';
import { Hono, type MiddlewareHandler } from 'hono';
import {
  createRateLimitMiddleware,
  getAuthenticatedStateFromContext,
  requireAuthenticatedStateFromContext,
  type RateLimitStore,
} from '../../middleware/index.js';
import type { ContestService } from '../../services/contest.service.js';

export interface ContestRoutesDependencies {
  readonly contestService: ContestService;
  readonly optionalAuthMiddleware: MiddlewareHandler;
  readonly requireAuthMiddleware: MiddlewareHandler;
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

export function createContestRoutes(deps: ContestRoutesDependencies): Hono {
  const router = new Hono();

  const readRateLimiter = createRateLimitMiddleware({
    store: deps.rateLimitStore,
    windowMs: 60 * 1000,
    maxRequests: 60,
    namespace: 'contests:read',
    trustProxy: deps.trustProxy,
    nowFn: deps.nowFn ? () => (deps.nowFn ? deps.nowFn().getTime() : Date.now()) : undefined,
  });

  const registrationRateLimiter = createRateLimitMiddleware({
    store: deps.rateLimitStore,
    windowMs: 60 * 1000,
    maxRequests: 20,
    namespace: 'contests:register',
    trustProxy: deps.trustProxy,
    nowFn: deps.nowFn ? () => (deps.nowFn ? deps.nowFn().getTime() : Date.now()) : undefined,
    keyResolver: (c) => requireAuthenticatedStateFromContext(c).actor.userId,
  });

  router.get('/', readRateLimiter, async (c) => {
    const query = contestListQuerySchema.parse(cleanEmptyQueryParams(c.req.query()));
    const response = await deps.contestService.listPublicContests(query);
    return c.json(response, 200);
  });

  router.get('/:slug/standings', deps.optionalAuthMiddleware, readRateLimiter, async (c) => {
    const slug = contestSlugSchema.parse(c.req.param('slug'));
    const query = contestStandingsQuerySchema.parse(cleanEmptyQueryParams(c.req.query()));
    const actor = getAuthenticatedStateFromContext(c)?.actor;
    const response = await deps.contestService.getContestStandings(slug, query, actor);
    return c.json(response, 200);
  });

  router.post('/:slug/register', deps.requireAuthMiddleware, registrationRateLimiter, async (c) => {
    const slug = contestSlugSchema.parse(c.req.param('slug'));
    const authState = requireAuthenticatedStateFromContext(c);
    const response = await deps.contestService.registerForContest(slug, authState.actor);
    return c.json(response, 200);
  });

  router.delete(
    '/:slug/register',
    deps.requireAuthMiddleware,
    registrationRateLimiter,
    async (c) => {
      const slug = contestSlugSchema.parse(c.req.param('slug'));
      const authState = requireAuthenticatedStateFromContext(c);
      const response = await deps.contestService.unregisterFromContest(slug, authState.actor);
      return c.json(response, 200);
    },
  );

  router.get('/:slug', deps.optionalAuthMiddleware, readRateLimiter, async (c) => {
    const slug = contestSlugSchema.parse(c.req.param('slug'));
    const actor = getAuthenticatedStateFromContext(c)?.actor;
    const response = await deps.contestService.getContestBySlug(slug, actor);
    return c.json(response, 200);
  });

  return router;
}

export function createUserContestHistoryHandler(deps: {
  readonly contestService: ContestService;
  readonly rateLimitStore: RateLimitStore;
  readonly trustProxy: boolean;
  readonly nowFn?: (() => Date) | undefined;
}) {
  const historyRateLimiter = createRateLimitMiddleware({
    store: deps.rateLimitStore,
    windowMs: 60 * 1000,
    maxRequests: 60,
    namespace: 'users:contests',
    trustProxy: deps.trustProxy,
    nowFn: deps.nowFn ? () => (deps.nowFn ? deps.nowFn().getTime() : Date.now()) : undefined,
    keyResolver: (c) => requireAuthenticatedStateFromContext(c).actor.userId,
  });

  return {
    historyRateLimiter,
    listMyContestsHandler: async (c: Parameters<MiddlewareHandler>[0]) => {
      const authState = requireAuthenticatedStateFromContext(c);
      const query = paginationQuerySchema.parse(cleanEmptyQueryParams(c.req.query()));
      const response = await deps.contestService.listMyContests(authState.actor, query);
      return c.json(response, 200);
    },
  };
}
