import {
  adminContestTransitionRequestSchema,
  adminCreateContestRequestSchema,
  adminReplaceContestProblemsRequestSchema,
  adminUpdateContestRequestSchema,
  contestListQuerySchema,
  contestStandingsQuerySchema,
} from '@devarena/api-contracts';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { ApiHttpError } from '../../errors/http-error.js';
import { requireAuthenticatedStateFromContext } from '../../middleware/index.js';
import type { ContestService } from '../../services/contest.service.js';

export interface AdminContestRoutesDependencies {
  readonly contestService: ContestService;
}

const uuidParamSchema = z.string().uuid('Contest ID must be a valid UUID.');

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

export function createAdminContestRoutes(deps: AdminContestRoutesDependencies): Hono {
  const router = new Hono();

  router.get('/', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const query = contestListQuerySchema.parse(cleanEmptyQueryParams(c.req.query()));
    const response = await deps.contestService.listContestsForAdmin(authState.actor, query);
    return c.json(response, 200);
  });

  router.post('/', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const rawBody = await parseJsonBody(c);
    const parsedBody = adminCreateContestRequestSchema.parse(rawBody);
    const response = await deps.contestService.createContestForAdmin(authState.actor, parsedBody);
    return c.json(response, 201);
  });

  router.get('/:id/participants', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const contestId = uuidParamSchema.parse(c.req.param('id'));
    const query = contestStandingsQuerySchema.parse(cleanEmptyQueryParams(c.req.query()));
    const response = await deps.contestService.listContestParticipantsForAdmin(
      authState.actor,
      contestId,
      query,
    );
    return c.json(response, 200);
  });

  router.put('/:id/problems', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const contestId = uuidParamSchema.parse(c.req.param('id'));
    const rawBody = await parseJsonBody(c);
    const parsedBody = adminReplaceContestProblemsRequestSchema.parse(rawBody);
    const response = await deps.contestService.replaceContestProblemsForAdmin(
      authState.actor,
      contestId,
      parsedBody,
    );
    return c.json(response, 200);
  });

  router.post('/:id/transition', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const contestId = uuidParamSchema.parse(c.req.param('id'));
    const rawBody = await parseJsonBody(c);
    const parsedBody = adminContestTransitionRequestSchema.parse(rawBody);
    const response = await deps.contestService.transitionContestStatusForAdmin(
      authState.actor,
      contestId,
      parsedBody,
    );
    return c.json(response, 200);
  });

  router.post('/:id/finalize', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const contestId = uuidParamSchema.parse(c.req.param('id'));
    const response = await deps.contestService.finalizeContestForAdmin(authState.actor, contestId);
    return c.json(response, 200);
  });

  router.patch('/:id', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const contestId = uuidParamSchema.parse(c.req.param('id'));
    const rawBody = await parseJsonBody(c);
    const parsedBody = adminUpdateContestRequestSchema.parse(rawBody);
    const response = await deps.contestService.updateContestForAdmin(
      authState.actor,
      contestId,
      parsedBody,
    );
    return c.json(response, 200);
  });

  router.get('/:id', async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const contestId = uuidParamSchema.parse(c.req.param('id'));
    const response = await deps.contestService.getContestByIdForAdmin(authState.actor, contestId);
    return c.json(response, 200);
  });

  return router;
}
