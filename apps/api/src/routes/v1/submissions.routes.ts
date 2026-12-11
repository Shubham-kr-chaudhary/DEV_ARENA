import {
  createRunRequestSchema,
  createSubmissionRequestSchema,
  idempotencyKeySchema,
  problemSubmissionListQuerySchema,
  submissionListQuerySchema,
} from '@devarena/api-contracts';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { ApiHttpError } from '../../errors/http-error.js';
import {
  createRateLimitMiddleware,
  requireAuthenticatedStateFromContext,
  type RateLimitStore,
} from '../../middleware/index.js';
import type { SubmissionService } from '../../services/submission.service.js';

export interface SubmissionRoutesDependencies {
  readonly submissionService: SubmissionService;
  readonly requireAuthMiddleware: MiddlewareHandler;
  readonly rateLimitStore: RateLimitStore;
  readonly trustProxy: boolean;
  readonly submitRateLimitMax?: number | undefined;
  readonly runRateLimitMax?: number | undefined;
  readonly pollRateLimitMax?: number | undefined;
  readonly historyRateLimitMax?: number | undefined;
  readonly rateLimitWindowMs?: number | undefined;
  readonly nowFn?: (() => Date) | undefined;
}

const DEFAULT_SUBMISSION_WINDOW_MS = 60 * 1000;
const DEFAULT_SUBMIT_MAX_PER_MIN = 10;
const DEFAULT_RUN_MAX_PER_MIN = 15;
const DEFAULT_POLL_MAX_PER_MIN = 120;
const DEFAULT_HISTORY_MAX_PER_MIN = 60;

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

function resolveHeaderIdempotencyKey(c: Context): string | undefined {
  const rawHeader = c.req.header('idempotency-key');
  if (rawHeader === undefined || rawHeader.trim().length === 0) {
    return undefined;
  }
  return idempotencyKeySchema.parse(rawHeader);
}

function createPerUserRateLimiter(
  deps: SubmissionRoutesDependencies,
  namespace: string,
  maxRequests: number,
): MiddlewareHandler {
  const windowMs = deps.rateLimitWindowMs ?? DEFAULT_SUBMISSION_WINDOW_MS;
  const nowFn = deps.nowFn;
  const nowMsFn = nowFn ? () => nowFn().getTime() : undefined;

  return createRateLimitMiddleware({
    namespace,
    maxRequests,
    windowMs,
    trustProxy: deps.trustProxy,
    store: deps.rateLimitStore,
    keyResolver: (c) => {
      const authState = requireAuthenticatedStateFromContext(c);
      return `user:${authState.actor.userId}`;
    },
    nowFn: nowMsFn,
  });
}

export function createSubmissionRoutes(deps: SubmissionRoutesDependencies): Hono {
  const router = new Hono();
  const submitRateLimiter = createPerUserRateLimiter(
    deps,
    'submissions-create',
    deps.submitRateLimitMax ?? DEFAULT_SUBMIT_MAX_PER_MIN,
  );
  const pollRateLimiter = createPerUserRateLimiter(
    deps,
    'submissions-poll',
    deps.pollRateLimitMax ?? DEFAULT_POLL_MAX_PER_MIN,
  );

  router.post('/', deps.requireAuthMiddleware, submitRateLimiter, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const body = await parseJsonBody(c);
    const payload = createSubmissionRequestSchema.parse(body);
    const headerKey = resolveHeaderIdempotencyKey(c);

    const response = await deps.submissionService.createSubmission(
      authState.actor,
      payload,
      headerKey,
    );

    return c.json(response, 202);
  });

  router.post('/:id/cancel', deps.requireAuthMiddleware, submitRateLimiter, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const submissionId = c.req.param('id');
    const response = await deps.submissionService.cancelSubmission(authState.actor, submissionId);
    return c.json(response, 200);
  });

  router.get('/:id/status', deps.requireAuthMiddleware, pollRateLimiter, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const submissionId = c.req.param('id');

    const response = await deps.submissionService.getSubmissionStatus(
      authState.actor,
      submissionId,
    );

    return c.json(response, 200);
  });

  router.get('/:id', deps.requireAuthMiddleware, pollRateLimiter, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const submissionId = c.req.param('id');

    const response = await deps.submissionService.getSubmissionById(authState.actor, submissionId);

    return c.json(response, 200);
  });

  return router;
}

export function createRunRoutes(deps: SubmissionRoutesDependencies): Hono {
  const router = new Hono();
  const runRateLimiter = createPerUserRateLimiter(
    deps,
    'runs-create',
    deps.runRateLimitMax ?? DEFAULT_RUN_MAX_PER_MIN,
  );

  router.post('/', deps.requireAuthMiddleware, runRateLimiter, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const body = await parseJsonBody(c);
    const payload = createRunRequestSchema.parse(body);
    const headerKey = resolveHeaderIdempotencyKey(c);

    const response = await deps.submissionService.createRun(authState.actor, payload, headerKey);

    return c.json(response, 202);
  });

  return router;
}

export function createSubmissionHistoryHandlers(deps: SubmissionRoutesDependencies): {
  readonly listUserSubmissionsHandler: (c: Context) => Promise<Response>;
  readonly listProblemSubmissionsHandler: (c: Context) => Promise<Response>;
  readonly historyRateLimiter: MiddlewareHandler;
} {
  const historyRateLimiter = createPerUserRateLimiter(
    deps,
    'submissions-history',
    deps.historyRateLimitMax ?? DEFAULT_HISTORY_MAX_PER_MIN,
  );

  return {
    historyRateLimiter,
    listUserSubmissionsHandler: async (c: Context) => {
      const authState = requireAuthenticatedStateFromContext(c);
      const rawQuery = cleanEmptyQueryParams(c.req.query());
      const parsedQuery = submissionListQuerySchema.parse(rawQuery);

      const response = await deps.submissionService.listUserSubmissions(
        authState.actor,
        parsedQuery,
      );

      return c.json(response, 200);
    },
    listProblemSubmissionsHandler: async (c: Context) => {
      const authState = requireAuthenticatedStateFromContext(c);
      const slug = c.req.param('slug') ?? '';
      const rawQuery = cleanEmptyQueryParams(c.req.query());
      const parsedQuery = problemSubmissionListQuerySchema.parse(rawQuery);

      const response = await deps.submissionService.listProblemSubmissions(
        authState.actor,
        slug,
        parsedQuery,
      );

      return c.json(response, 200);
    },
  };
}
