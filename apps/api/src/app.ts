import { randomUUID } from 'node:crypto';
import {
  authSessionResponseSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from '@devarena/api-contracts';
import { loadServerConfig, type ServerConfig } from '@devarena/config';
import { Hono } from 'hono';
import { checkDatabaseHealth, getPrismaClient } from './db/index.js';
import {
  ApiHttpError,
  buildApiErrorPayload,
  normalizeToApiHttpError,
} from './errors/http-error.js';
import {
  assertOwnershipOrAdmin,
  createCsrfProtectionMiddleware,
  createOptionalAuthMiddleware,
  createRequireAdminMiddleware,
  createRequireAuthMiddleware,
  InMemorySlidingWindowRateLimitStore,
  requireAuthenticatedStateFromContext,
  type RateLimitStore,
} from './middleware/index.js';
import {
  ContestRepository,
  LeaderboardRepository,
  ProblemRepository,
  SubmissionRepository,
  UserRepository,
} from './repositories/index.js';
import { createAdminContestRoutes } from './routes/v1/admin-contests.routes.js';
import { createAdminProblemRoutes } from './routes/v1/admin-problems.routes.js';
import { createAuthRoutes } from './routes/v1/auth.routes.js';
import {
  createContestRoutes,
  createUserContestHistoryHandler,
} from './routes/v1/contests.routes.js';
import { createLeaderboardRoutes } from './routes/v1/leaderboards.routes.js';
import { createProblemRoutes } from './routes/v1/problems.routes.js';
import { createProfileRoutes } from './routes/v1/profiles.routes.js';
import {
  createRunRoutes,
  createSubmissionHistoryHandlers,
  createSubmissionRoutes,
} from './routes/v1/submissions.routes.js';
import {
  AuthService,
  formatAuthenticatedUserDto,
  type AuthUserRepositoryPort,
} from './services/auth.service.js';
import {
  ValidatedHttpsAvatarUrlAdapter,
  type AvatarStoragePort,
} from './services/avatar-storage.port.js';
import { ContestService, type ContestRepositoryPort } from './services/contest.service.js';
import {
  LeaderboardService,
  type LeaderboardRepositoryPort,
} from './services/leaderboard.service.js';
import { ProblemService, type ProblemRepositoryPort } from './services/problem.service.js';
import { ProfileService, type ProfileRepositoryPort } from './services/profile.service.js';
import {
  SubmissionService,
  type SubmissionContestLookupPort,
  type SubmissionProblemLookupPort,
  type SubmissionQueuePort,
  type SubmissionRepositoryPort,
} from './services/submission.service.js';

const MAX_REQUEST_BODY_BYTES = 128 * 1024; // 128 KB

export interface AppDependencies {
  readonly checkDatabaseReadiness?: (() => Promise<boolean>) | undefined;
  readonly userRepository?: AuthUserRepositoryPort | undefined;
  readonly profileRepository?: ProfileRepositoryPort | undefined;
  readonly leaderboardRepository?: LeaderboardRepositoryPort | undefined;
  readonly contestRepository?: ContestRepositoryPort | undefined;
  readonly problemRepository?: ProblemRepositoryPort | undefined;
  readonly submissionRepository?: SubmissionRepositoryPort | undefined;
  readonly submissionProblemLookup?: SubmissionProblemLookupPort | undefined;
  readonly submissionContestLookup?: SubmissionContestLookupPort | undefined;
  readonly submissionQueue?: SubmissionQueuePort | undefined;
  readonly avatarStorage?: AvatarStoragePort | undefined;
  readonly submitRateLimitMax?: number | undefined;
  readonly runRateLimitMax?: number | undefined;
  readonly config?: Partial<ServerConfig> | undefined;
  readonly rateLimitStore?: RateLimitStore | undefined;
  readonly nowFn?: (() => Date) | undefined;
}

async function defaultDatabaseReadinessCheck(): Promise<boolean> {
  const prisma = getPrismaClient();
  return checkDatabaseHealth(prisma);
}

function getDefaultUserRepository(): UserRepository {
  return new UserRepository(getPrismaClient());
}

function getDefaultProblemRepository(): ProblemRepository {
  return new ProblemRepository(getPrismaClient());
}

function getDefaultSubmissionRepository(): SubmissionRepositoryPort {
  return new SubmissionRepository(getPrismaClient());
}

function getDefaultLeaderboardRepository(): LeaderboardRepositoryPort {
  return new LeaderboardRepository(getPrismaClient());
}

function getDefaultContestRepository(): ContestRepository {
  return new ContestRepository(getPrismaClient());
}

export function createApp(dependencies: AppDependencies = {}): Hono {
  const app = new Hono();
  const baseConfig = loadServerConfig({});
  const config: ServerConfig = {
    ...baseConfig,
    ...dependencies.config,
  };

  const verifyDatabase = dependencies.checkDatabaseReadiness ?? defaultDatabaseReadinessCheck;
  const isProduction = config.NODE_ENV === 'production';
  const rateLimitStore =
    dependencies.rateLimitStore ?? new InMemorySlidingWindowRateLimitStore({ maxKeys: 10_000 });

  let resolvedUserRepository: AuthUserRepositoryPort | undefined = dependencies.userRepository;
  const getUserRepo = (): AuthUserRepositoryPort => {
    if (!resolvedUserRepository) {
      resolvedUserRepository = getDefaultUserRepository();
    }
    return resolvedUserRepository;
  };

  const lazyUserRepositoryPort: AuthUserRepositoryPort = {
    createUserWithProfile: (input) => getUserRepo().createUserWithProfile(input),
    findAuthUserByEmail: (email) => getUserRepo().findAuthUserByEmail(email),
    findSafeUserById: (userId) => getUserRepo().findSafeUserById(userId),
    updateUserPasswordHash: async (userId, passwordHash) => {
      const repo = getUserRepo();
      if (repo.updateUserPasswordHash) {
        await repo.updateUserPasswordHash(userId, passwordHash);
      }
    },
    createSession: (input) => getUserRepo().createSession(input),
    findActiveSessionByTokenHash: (tokenHash, now) =>
      getUserRepo().findActiveSessionByTokenHash(tokenHash, now),
    revokeSessionByTokenHash: (tokenHash, revokedAt) =>
      getUserRepo().revokeSessionByTokenHash(tokenHash, revokedAt),
  };

  let resolvedProfileRepository: ProfileRepositoryPort | undefined = dependencies.profileRepository;
  const getProfileRepo = (): ProfileRepositoryPort => {
    if (!resolvedProfileRepository) {
      resolvedProfileRepository = getDefaultUserRepository();
    }
    return resolvedProfileRepository;
  };

  const lazyProfileRepositoryPort: ProfileRepositoryPort = {
    findProfileDetailsByUsername: (username, now) =>
      getProfileRepo().findProfileDetailsByUsername(username, now),
    findProfileDetailsByUserId: (userId, now) =>
      getProfileRepo().findProfileDetailsByUserId(userId, now),
    updateProfileForUser: (userId, input, now) =>
      getProfileRepo().updateProfileForUser(userId, input, now),
    listProfileSubmissionsByUserId: (userId, filter, pagination) =>
      getProfileRepo().listProfileSubmissionsByUserId(userId, filter, pagination),
  };

  let resolvedLeaderboardRepository: LeaderboardRepositoryPort | undefined =
    dependencies.leaderboardRepository;
  const getLeaderboardRepo = (): LeaderboardRepositoryPort => {
    if (!resolvedLeaderboardRepository) {
      resolvedLeaderboardRepository = getDefaultLeaderboardRepository();
    }
    return resolvedLeaderboardRepository;
  };

  const lazyLeaderboardRepositoryPort: LeaderboardRepositoryPort = {
    getGlobalLeaderboard: (pagination, options) =>
      getLeaderboardRepo().getGlobalLeaderboard(pagination, options),
  };

  let resolvedContestRepository: ContestRepositoryPort | undefined = dependencies.contestRepository;
  const getContestRepo = (): ContestRepositoryPort => {
    if (!resolvedContestRepository) {
      resolvedContestRepository = getDefaultContestRepository();
    }
    return resolvedContestRepository;
  };

  const lazyContestRepositoryPort: ContestRepositoryPort = {
    listPublicContests: (pagination, now, statusFilter) =>
      getContestRepo().listPublicContests(pagination, now, statusFilter),
    listContestsForAdmin: (actor, pagination, now, statusFilter) =>
      getContestRepo().listContestsForAdmin(actor, pagination, now, statusFilter),
    findContestByIdForAdmin: (actor, contestId, now) =>
      getContestRepo().findContestByIdForAdmin(actor, contestId, now),
    findContestBySlugForActor: (slug, actor, now) =>
      getContestRepo().findContestBySlugForActor(slug, actor, now),
    registerParticipantBySlug: (slug, userId, now) =>
      getContestRepo().registerParticipantBySlug(slug, userId, now),
    unregisterParticipantBySlug: (slug, userId, now) =>
      getContestRepo().unregisterParticipantBySlug(slug, userId, now),
    listUserContests: (userId, pagination, now) =>
      getContestRepo().listUserContests(userId, pagination, now),
    getContestStandingsBySlug: (slug, actor, pagination, now) =>
      getContestRepo().getContestStandingsBySlug(slug, actor, pagination, now),
    createContestForAdmin: (actor, input) => getContestRepo().createContestForAdmin(actor, input),
    updateContestForAdmin: (actor, contestId, input, now) =>
      getContestRepo().updateContestForAdmin(actor, contestId, input, now),
    replaceContestProblemsForAdmin: (actor, contestId, problems, now) =>
      getContestRepo().replaceContestProblemsForAdmin(actor, contestId, problems, now),
    transitionContestStatusForAdmin: (actor, contestId, action, now) =>
      getContestRepo().transitionContestStatusForAdmin(actor, contestId, action, now),
    listContestParticipantsForAdmin: (actor, contestId, pagination) =>
      getContestRepo().listContestParticipantsForAdmin(actor, contestId, pagination),
    finalizeContestForAdmin: (actor, contestId, now) =>
      getContestRepo().finalizeContestForAdmin(actor, contestId, now),
  };

  let resolvedProblemRepository: ProblemRepositoryPort | undefined = dependencies.problemRepository;
  const getProblemRepo = (): ProblemRepositoryPort => {
    if (!resolvedProblemRepository) {
      resolvedProblemRepository = getDefaultProblemRepository();
    }
    return resolvedProblemRepository;
  };

  const lazyProblemRepositoryPort: ProblemRepositoryPort = {
    listAllTags: () => getProblemRepo().listAllTags(),
    listActiveLanguages: () => getProblemRepo().listActiveLanguages(),
    listPublishedProblems: (filter, pagination) =>
      getProblemRepo().listPublishedProblems(filter, pagination),
    findPublishedProblemBySlug: (slug, options) =>
      getProblemRepo().findPublishedProblemBySlug(slug, options),
    listProblemsForAdmin: (actor, filter, pagination) =>
      getProblemRepo().listProblemsForAdmin(actor, filter, pagination),
    findProblemByIdForAdmin: (actor, problemId) =>
      getProblemRepo().findProblemByIdForAdmin(actor, problemId),
    createProblemForAdmin: (actor, input) => getProblemRepo().createProblemForAdmin(actor, input),
    updateProblemForAdmin: (actor, problemId, input) =>
      getProblemRepo().updateProblemForAdmin(actor, problemId, input),
    replaceProblemTestCasesForAdmin: (actor, problemId, testCases) =>
      getProblemRepo().replaceProblemTestCasesForAdmin(actor, problemId, testCases),
    transitionProblemStatusForAdmin: (actor, problemId, targetStatus) =>
      getProblemRepo().transitionProblemStatusForAdmin(actor, problemId, targetStatus),
  };

  const authService = new AuthService({
    userRepository: lazyUserRepositoryPort,
    sessionTtlSeconds: config.SESSION_TTL_SECONDS,
    nowFn: dependencies.nowFn,
  });

  const profileService = new ProfileService({
    profileRepository: lazyProfileRepositoryPort,
    avatarStorage:
      dependencies.avatarStorage ?? new ValidatedHttpsAvatarUrlAdapter(config.AVATAR_ALLOWED_HOSTS),
    nowFn: dependencies.nowFn,
  });

  const leaderboardService = new LeaderboardService(lazyLeaderboardRepositoryPort);

  const contestService = new ContestService({
    contestRepository: lazyContestRepositoryPort,
    nowFn: dependencies.nowFn,
  });

  const problemService = new ProblemService(lazyProblemRepositoryPort);

  let resolvedSubmissionRepository: SubmissionRepositoryPort | undefined =
    dependencies.submissionRepository;
  const getSubmissionRepo = (): SubmissionRepositoryPort => {
    if (!resolvedSubmissionRepository) {
      resolvedSubmissionRepository = getDefaultSubmissionRepository();
    }
    return resolvedSubmissionRepository;
  };

  let resolvedSubmissionProblemLookup: SubmissionProblemLookupPort | undefined =
    dependencies.submissionProblemLookup;
  const getSubmissionProblemLookup = (): SubmissionProblemLookupPort => {
    if (!resolvedSubmissionProblemLookup) {
      resolvedSubmissionProblemLookup = getDefaultProblemRepository();
    }
    return resolvedSubmissionProblemLookup;
  };

  let resolvedSubmissionContestLookup: SubmissionContestLookupPort | undefined =
    dependencies.submissionContestLookup;
  const getSubmissionContestLookup = (): SubmissionContestLookupPort => {
    if (!resolvedSubmissionContestLookup) {
      resolvedSubmissionContestLookup = getDefaultContestRepository();
    }
    return resolvedSubmissionContestLookup;
  };

  const lazySubmissionRepositoryPort: SubmissionRepositoryPort = {
    createSubmission: (input) => getSubmissionRepo().createSubmission(input),
    findSubmissionStatusForActor: (submissionId, actor) =>
      getSubmissionRepo().findSubmissionStatusForActor(submissionId, actor),
    findSubmissionDetailWithContextForActor: (submissionId, actor) =>
      getSubmissionRepo().findSubmissionDetailWithContextForActor(submissionId, actor),
    listSubmissionsWithContextForUser: (userId, filter, pagination) =>
      getSubmissionRepo().listSubmissionsWithContextForUser(userId, filter, pagination),
    listSubmissionsWithContextForProblem: (problemId, actor, filter, pagination) =>
      getSubmissionRepo().listSubmissionsWithContextForProblem(
        problemId,
        actor,
        filter,
        pagination,
      ),
    transitionSubmissionStatus: (submissionId, targetStatus, options) =>
      getSubmissionRepo().transitionSubmissionStatus(submissionId, targetStatus, options),
    cancelSubmissionForActor: (submissionId, actor, now) =>
      getSubmissionRepo().cancelSubmissionForActor(submissionId, actor, now),
  };

  const lazySubmissionProblemLookupPort: SubmissionProblemLookupPort = {
    findPublishedProblemForSubmission: (lookup) =>
      getSubmissionProblemLookup().findPublishedProblemForSubmission(lookup),
    findProblemSummaryBySlugForSubmissions: (slug) =>
      getSubmissionProblemLookup().findProblemSummaryBySlugForSubmissions(slug),
    findActiveLanguageForSubmission: (lookup) =>
      getSubmissionProblemLookup().findActiveLanguageForSubmission(lookup),
  };

  const lazySubmissionContestLookupPort: SubmissionContestLookupPort = {
    verifyContestSubmissionEligibility: (contestId, userId, problemId, now) =>
      getSubmissionContestLookup().verifyContestSubmissionEligibility(
        contestId,
        userId,
        problemId,
        now,
      ),
  };

  const submissionService = new SubmissionService({
    submissionRepository: lazySubmissionRepositoryPort,
    problemLookup: lazySubmissionProblemLookupPort,
    contestLookup: lazySubmissionContestLookupPort,
    queuePort: dependencies.submissionQueue,
    nowFn: dependencies.nowFn,
  });

  const sessionResolverDeps = {
    findActiveSessionByTokenHash: (tokenHash: string, now?: Date) =>
      lazyUserRepositoryPort.findActiveSessionByTokenHash(tokenHash, now),
    revokeSessionByTokenHash: (tokenHash: string, now?: Date) =>
      lazyUserRepositoryPort.revokeSessionByTokenHash(tokenHash, now),
    cookieName: config.SESSION_COOKIE_NAME,
    isProduction,
    nowFn: dependencies.nowFn,
  };

  const optionalAuthMiddleware = createOptionalAuthMiddleware(sessionResolverDeps);
  const requireAuthMiddleware = createRequireAuthMiddleware(sessionResolverDeps);
  const requireAdminMiddleware = createRequireAdminMiddleware(sessionResolverDeps);
  const csrfMiddleware = createCsrfProtectionMiddleware({
    allowedOrigin: config.CORS_ORIGIN,
  });

  app.use('*', async (c, next) => {
    const requestId = randomUUID();
    c.set('requestId' as never, requestId as never);
    c.header('X-Request-Id', requestId);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');

    const requestOrigin = c.req.header('origin');
    if (requestOrigin && requestOrigin === config.CORS_ORIGIN) {
      c.header('Access-Control-Allow-Origin', config.CORS_ORIGIN);
      c.header('Access-Control-Allow-Credentials', 'true');
      c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key');
      c.header('Vary', 'Origin');
    }

    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }

    const contentLengthHeader = c.req.header('content-length');
    if (contentLengthHeader) {
      const contentLength = Number.parseInt(contentLengthHeader, 10);
      if (Number.isInteger(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
        throw new ApiHttpError(
          413,
          'VALIDATION_ERROR',
          `Request body exceeds maximum size of ${MAX_REQUEST_BODY_BYTES} bytes.`,
        );
      }
    }

    await next();
  });

  app.get('/health', (c) => {
    const response = healthResponseSchema.parse({
      status: 'ok',
      service: 'api',
    });

    return c.json(response, 200);
  });

  app.get('/ready', async (c) => {
    try {
      const databaseHealthy = await verifyDatabase();

      if (!databaseHealthy) {
        const notReadyResponse = readinessResponseSchema.parse({
          status: 'not_ready',
          service: 'api',
          checks: {
            database: 'down',
          },
        });

        return c.json(notReadyResponse, 503);
      }

      const readyResponse = readinessResponseSchema.parse({
        status: 'ready',
        service: 'api',
        checks: {
          database: 'up',
        },
      });

      return c.json(readyResponse, 200);
    } catch {
      const notReadyResponse = readinessResponseSchema.parse({
        status: 'not_ready',
        service: 'api',
        checks: {
          database: 'down',
        },
      });

      return c.json(notReadyResponse, 503);
    }
  });

  app.use('/api/v1/*', csrfMiddleware);

  app.route(
    '/api/v1/auth',
    createAuthRoutes({
      authService,
      requireAuthMiddleware,
      rateLimitStore,
      cookieName: config.SESSION_COOKIE_NAME,
      sessionTtlSeconds: config.SESSION_TTL_SECONDS,
      isProduction,
      trustProxy: config.TRUST_PROXY,
      rateLimitWindowMs: config.AUTH_RATE_LIMIT_WINDOW_MS,
      registerRateLimitMax: config.AUTH_REGISTER_RATE_LIMIT_MAX,
      loginRateLimitMax: config.AUTH_LOGIN_RATE_LIMIT_MAX,
      nowFn: dependencies.nowFn,
    }),
  );

  // Phase 9 — Profiles
  app.route(
    '/api/v1/profiles',
    createProfileRoutes({
      profileService,
      optionalAuthMiddleware,
      requireAuthMiddleware,
      rateLimitStore,
      trustProxy: config.TRUST_PROXY,
      nowFn: dependencies.nowFn,
    }),
  );

  // Phase 10 — Leaderboards
  app.route(
    '/api/v1/leaderboards',
    createLeaderboardRoutes({
      leaderboardService,
      rateLimitStore,
      trustProxy: config.TRUST_PROXY,
      nowFn: dependencies.nowFn,
    }),
  );

  // Phase 11 — Contests
  app.route(
    '/api/v1/contests',
    createContestRoutes({
      contestService,
      optionalAuthMiddleware,
      requireAuthMiddleware,
      rateLimitStore,
      trustProxy: config.TRUST_PROXY,
      nowFn: dependencies.nowFn,
    }),
  );

  const userContestHistoryHandler = createUserContestHistoryHandler({
    contestService,
    rateLimitStore,
    trustProxy: config.TRUST_PROXY,
    nowFn: dependencies.nowFn,
  });

  app.get(
    '/api/v1/users/me/contests',
    requireAuthMiddleware,
    userContestHistoryHandler.historyRateLimiter,
    userContestHistoryHandler.listMyContestsHandler,
  );

  const submissionRouteDeps = {
    submissionService,
    requireAuthMiddleware,
    rateLimitStore,
    trustProxy: config.TRUST_PROXY,
    submitRateLimitMax: dependencies.submitRateLimitMax,
    runRateLimitMax: dependencies.runRateLimitMax,
    nowFn: dependencies.nowFn,
  };

  const submissionHistoryHandlers = createSubmissionHistoryHandlers(submissionRouteDeps);

  app.get(
    '/api/v1/problems/:slug/submissions',
    requireAuthMiddleware,
    submissionHistoryHandlers.historyRateLimiter,
    submissionHistoryHandlers.listProblemSubmissionsHandler,
  );

  app.route(
    '/api/v1/problems',
    createProblemRoutes({
      problemService,
      optionalAuthMiddleware,
    }),
  );

  app.route('/api/v1/submissions', createSubmissionRoutes(submissionRouteDeps));
  app.route('/api/v1/runs', createRunRoutes(submissionRouteDeps));

  app.get(
    '/api/v1/users/me/submissions',
    requireAuthMiddleware,
    submissionHistoryHandlers.historyRateLimiter,
    submissionHistoryHandlers.listUserSubmissionsHandler,
  );

  app.get('/api/v1/users/:userId/account', requireAuthMiddleware, async (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    const targetUserId = c.req.param('userId');

    assertOwnershipOrAdmin(authState.actor, targetUserId, 'user account');

    const targetUser = await lazyUserRepositoryPort.findSafeUserById(targetUserId);
    if (!targetUser) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'User account not found.');
    }

    const response = authSessionResponseSchema.parse({
      user: formatAuthenticatedUserDto(targetUser),
    });

    return c.json(response, 200);
  });

  app.use('/api/v1/admin/*', requireAdminMiddleware);
  app.get('/api/v1/admin/session', (c) => {
    const authState = requireAuthenticatedStateFromContext(c);
    return c.json(
      {
        status: 'authorized' as const,
        user: formatAuthenticatedUserDto(authState.user),
      },
      200,
    );
  });

  app.route(
    '/api/v1/admin/problems',
    createAdminProblemRoutes({
      problemService,
    }),
  );

  app.route(
    '/api/v1/admin/contests',
    createAdminContestRoutes({
      contestService,
    }),
  );

  app.notFound((c) => {
    const requestId = c.get('requestId' as never) as string | undefined;
    const notFoundError = new ApiHttpError(404, 'NOT_FOUND', 'Requested endpoint was not found.');
    return c.json(buildApiErrorPayload(notFoundError, requestId), 404);
  });

  app.onError((error, c) => {
    const requestId = c.get('requestId' as never) as string | undefined;
    const httpError = normalizeToApiHttpError(error);
    return c.json(buildApiErrorPayload(httpError, requestId), httpError.statusCode);
  });

  return app;
}
