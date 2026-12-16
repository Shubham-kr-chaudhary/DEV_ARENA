import {
  profileSubmissionListQuerySchema,
  profileUsernameParamSchema,
  updateProfileRequestSchema,
} from '@devarena/api-contracts';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { ApiHttpError } from '../../errors/http-error.js';
import {
  createRateLimitMiddleware,
  getAuthenticatedStateFromContext,
  requireAuthenticatedStateFromContext,
  type RateLimitStore,
} from '../../middleware/index.js';
import type { ProfileService } from '../../services/profile.service.js';

export interface ProfileRoutesDependencies {
  readonly profileService: ProfileService;
  readonly optionalAuthMiddleware: MiddlewareHandler;
  readonly requireAuthMiddleware: MiddlewareHandler;
  readonly rateLimitStore: RateLimitStore;
  readonly trustProxy: boolean;
  readonly nowFn?: (() => Date) | undefined;
}

const PROFILE_WINDOW_MS = 60 * 1000;

async function parseJsonBody(c: Context): Promise<unknown> {
  const contentType = c.req.header('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Content-Type must be application/json.');
  }

  try {
    return await c.req.json();
  } catch {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON.');
  }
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

export function createProfileRoutes(deps: ProfileRoutesDependencies): Hono {
  const router = new Hono();

  const readRateLimiter = createRateLimitMiddleware({
    store: deps.rateLimitStore,
    windowMs: PROFILE_WINDOW_MS,
    maxRequests: 60,
    namespace: 'profiles:read',
    trustProxy: deps.trustProxy,
    nowFn: deps.nowFn ? () => (deps.nowFn ? deps.nowFn().getTime() : Date.now()) : undefined,
  });

  const updateRateLimiter = createRateLimitMiddleware({
    store: deps.rateLimitStore,
    windowMs: PROFILE_WINDOW_MS,
    maxRequests: 20,
    namespace: 'profiles:update',
    trustProxy: deps.trustProxy,
    nowFn: deps.nowFn ? () => (deps.nowFn ? deps.nowFn().getTime() : Date.now()) : undefined,
    keyResolver: (c) => requireAuthenticatedStateFromContext(c).actor.userId,
  });

  router.get('/me', deps.requireAuthMiddleware, readRateLimiter, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const response = await deps.profileService.getMyProfile(authState.actor);
    return c.json(response, 200);
  });

  router.patch('/me', deps.requireAuthMiddleware, updateRateLimiter, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const rawBody = await parseJsonBody(c);
    const parsedBody = updateProfileRequestSchema.parse(rawBody);
    const response = await deps.profileService.updateMyProfile(authState.actor, parsedBody);
    return c.json(response, 200);
  });

  router.get('/:username/submissions', deps.optionalAuthMiddleware, readRateLimiter, async (c) => {
    const username = profileUsernameParamSchema.parse(c.req.param('username'));
    const query = profileSubmissionListQuerySchema.parse(cleanEmptyQueryParams(c.req.query()));
    const viewer = getAuthenticatedStateFromContext(c)?.actor;
    const response = await deps.profileService.listProfileSubmissions(username, query, viewer);
    return c.json(response, 200);
  });

  router.get('/:username', deps.optionalAuthMiddleware, readRateLimiter, async (c) => {
    const username = profileUsernameParamSchema.parse(c.req.param('username'));
    const viewer = getAuthenticatedStateFromContext(c)?.actor;
    const response = await deps.profileService.getPublicProfile(username, viewer);
    return c.json(response, 200);
  });

  return router;
}
