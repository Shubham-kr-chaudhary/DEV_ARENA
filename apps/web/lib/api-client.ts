import {
  adminContestTransitionRequestSchema,
  adminCreateContestRequestSchema,
  adminFinalizeContestResponseSchema,
  adminProblemDetailResponseSchema,
  adminReplaceContestProblemsRequestSchema,
  adminUpdateContestRequestSchema,
  contestDetailResponseSchema,
  contestListQuerySchema,
  contestListResponseSchema,
  contestRegistrationResponseSchema,
  contestSlugSchema,
  contestStandingsQuerySchema,
  contestStandingsResponseSchema,
  globalLeaderboardQuerySchema,
  globalLeaderboardResponseSchema,
  myProfileResponseSchema,
  profileSubmissionListQuerySchema,
  profileSubmissionListResponseSchema,
  profileUsernameParamSchema,
  publicProfileResponseSchema,
  updateProfileRequestSchema,
  userContestHistoryResponseSchema,
  adminProblemLifecycleResponseSchema,
  adminProblemListQuerySchema,
  adminProblemListResponseSchema,
  adminReplaceTestCasesResponseSchema,
  apiErrorResponseSchema,
  authSessionResponseSchema,
  cancelSubmissionResponseSchema,
  createProblemRequestSchema,
  createRunRequestSchema,
  createRunResponseSchema,
  createSubmissionRequestSchema,
  createSubmissionResponseSchema,
  loginRequestSchema,
  logoutResponseSchema,
  problemListQuerySchema,
  problemListResponseSchema,
  problemSlugSchema,
  problemSubmissionListQuerySchema,
  publicProblemDetailResponseSchema,
  registerRequestSchema,
  replaceProblemTestCasesRequestSchema,
  submissionDetailResponseSchema,
  submissionListQuerySchema,
  submissionListResponseSchema,
  submissionStatusResponseSchema,
  updateProblemRequestSchema,
  type AdminContestTransitionRequest,
  type AdminCreateContestRequest,
  type AdminFinalizeContestResponse,
  type AdminProblemDetailDto,
  type AdminReplaceContestProblemsRequest,
  type AdminUpdateContestRequest,
  type ContestDetailResponse,
  type ContestListQuery,
  type ContestListResponse,
  type ContestRegistrationResponse,
  type ContestStandingsQuery,
  type ContestStandingsResponse,
  type GlobalLeaderboardQuery,
  type GlobalLeaderboardResponse,
  type MyProfileResponse,
  type ProfileSubmissionListQuery,
  type ProfileSubmissionListResponse,
  type PublicProfileResponse,
  type UpdateProfileRequest,
  type UserContestHistoryResponse,
  type AdminProblemLifecycleResponse,
  type AdminProblemListQuery,
  type AdminProblemListResponse,
  type AdminReplaceTestCasesResponse,
  type ApiErrorCode,
  type AuthenticatedUserDto,
  type CancelSubmissionResponse,
  type CreateProblemRequest,
  type CreateRunRequest,
  type CreateRunResponse,
  type CreateSubmissionRequest,
  type CreateSubmissionResponse,
  type LoginRequest,
  type LogoutResponse,
  type ProblemListQuery,
  type ProblemListResponse,
  type ProblemSubmissionListQuery,
  type PublicProblemDetailContractDto,
  type RegisterRequest,
  type ReplaceProblemTestCasesRequest,
  type SubmissionDetailContractDto,
  type SubmissionListQuery,
  type SubmissionListResponse,
  type SubmissionStatusResponse,
  type UpdateProblemRequest,
} from '@devarena/api-contracts';

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode;
  public readonly details?:
    ReadonlyArray<{ readonly field?: string | undefined; readonly message: string }> | undefined;

  public constructor(
    statusCode: number,
    code: ApiErrorCode,
    message: string,
    details?:
      ReadonlyArray<{ readonly field?: string | undefined; readonly message: string }> | undefined,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface ApiClientOptions {
  readonly baseUrl?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

const DEFAULT_API_BASE_URL =
  typeof process !== 'undefined' && process.env.NEXT_PUBLIC_API_BASE_URL
    ? process.env.NEXT_PUBLIC_API_BASE_URL
    : 'http://localhost:4000';

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).trim().length > 0) {
      searchParams.set(key, String(value).trim());
    }
  }
  const serialized = searchParams.toString();
  return serialized.length > 0 ? `?${serialized}` : '';
}

/**
 * Typed HTTP client for the DevArena `/api/v1` backend.
 *
 * Security invariant: Relies exclusively on `credentials: 'include'` so the browser
 * transmits the `HttpOnly` `devarena_session` cookie automatically without persisting
 * credentials in client-readable browser storage.
 */
export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? fetch;

  async function requestJson<T>(
    path: string,
    init: RequestInit,
    parseResponse: (data: unknown) => T,
  ): Promise<T> {
    const response = await fetchFn(`${baseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });

    const rawBody: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      const parsedError = apiErrorResponseSchema.safeParse(rawBody);
      if (parsedError.success) {
        throw new ApiClientError(
          response.status,
          parsedError.data.error.code,
          parsedError.data.error.message,
          parsedError.data.error.details,
        );
      }

      throw new ApiClientError(
        response.status,
        'INTERNAL_ERROR',
        `Request failed with HTTP status ${response.status}.`,
      );
    }

    return parseResponse(rawBody);
  }

  return {
    async register(input: RegisterRequest): Promise<AuthenticatedUserDto> {
      const validated = registerRequestSchema.parse(input);
      const result = await requestJson(
        '/api/v1/auth/register',
        {
          method: 'POST',
          body: JSON.stringify(validated),
        },
        (data) => authSessionResponseSchema.parse(data),
      );
      return result.user;
    },

    async login(input: LoginRequest): Promise<AuthenticatedUserDto> {
      const validated = loginRequestSchema.parse(input);
      const result = await requestJson(
        '/api/v1/auth/login',
        {
          method: 'POST',
          body: JSON.stringify(validated),
        },
        (data) => authSessionResponseSchema.parse(data),
      );
      return result.user;
    },

    async logout(): Promise<LogoutResponse> {
      return await requestJson(
        '/api/v1/auth/logout',
        {
          method: 'POST',
        },
        (data) => logoutResponseSchema.parse(data),
      );
    },

    async getCurrentUser(cookieHeader?: string): Promise<AuthenticatedUserDto | null> {
      try {
        const result = await requestJson(
          '/api/v1/auth/me',
          {
            method: 'GET',
            ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
          },
          (data) => authSessionResponseSchema.parse(data),
        );
        return result.user;
      } catch (error) {
        if (error instanceof ApiClientError && error.statusCode === 401) {
          return null;
        }
        throw error;
      }
    },

    async listProblems(
      query: Partial<ProblemListQuery> = {},
      cookieHeader?: string,
    ): Promise<ProblemListResponse> {
      const validatedQuery = problemListQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        search: validatedQuery.search,
        difficulty: validatedQuery.difficulty,
        tag: validatedQuery.tag,
        status: validatedQuery.status,
        sortBy: validatedQuery.sortBy,
        sortOrder: validatedQuery.sortOrder,
      });

      return await requestJson(
        `/api/v1/problems${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => problemListResponseSchema.parse(data),
      );
    },

    async getProblemBySlug(
      slug: string,
      cookieHeader?: string,
    ): Promise<PublicProblemDetailContractDto> {
      const validatedSlug = problemSlugSchema.parse(slug);
      const result = await requestJson(
        `/api/v1/problems/${encodeURIComponent(validatedSlug)}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => publicProblemDetailResponseSchema.parse(data),
      );
      return result.problem;
    },

    async listAdminProblems(
      query: Partial<AdminProblemListQuery> = {},
      cookieHeader?: string,
    ): Promise<AdminProblemListResponse> {
      const validatedQuery = adminProblemListQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        search: validatedQuery.search,
        difficulty: validatedQuery.difficulty,
        status: validatedQuery.status,
        sortBy: validatedQuery.sortBy,
        sortOrder: validatedQuery.sortOrder,
      });

      return await requestJson(
        `/api/v1/admin/problems${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => adminProblemListResponseSchema.parse(data),
      );
    },

    async getAdminProblemById(
      problemId: string,
      cookieHeader?: string,
    ): Promise<AdminProblemDetailDto> {
      const result = await requestJson(
        `/api/v1/admin/problems/${encodeURIComponent(problemId)}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => adminProblemDetailResponseSchema.parse(data),
      );
      return result.problem;
    },

    async createAdminProblem(input: CreateProblemRequest): Promise<AdminProblemDetailDto> {
      const validated = createProblemRequestSchema.parse(input);
      const result = await requestJson(
        '/api/v1/admin/problems',
        {
          method: 'POST',
          body: JSON.stringify(validated),
        },
        (data) => adminProblemDetailResponseSchema.parse(data),
      );
      return result.problem;
    },

    async updateAdminProblem(
      problemId: string,
      input: UpdateProblemRequest,
    ): Promise<AdminProblemDetailDto> {
      const validated = updateProblemRequestSchema.parse(input);
      const result = await requestJson(
        `/api/v1/admin/problems/${encodeURIComponent(problemId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(validated),
        },
        (data) => adminProblemDetailResponseSchema.parse(data),
      );
      return result.problem;
    },

    async replaceAdminProblemTestCases(
      problemId: string,
      input: ReplaceProblemTestCasesRequest,
    ): Promise<AdminReplaceTestCasesResponse> {
      const validated = replaceProblemTestCasesRequestSchema.parse(input);
      return await requestJson(
        `/api/v1/admin/problems/${encodeURIComponent(problemId)}/test-cases`,
        {
          method: 'PUT',
          body: JSON.stringify(validated),
        },
        (data) => adminReplaceTestCasesResponseSchema.parse(data),
      );
    },

    async publishAdminProblem(
      problemId: string,
    ): Promise<AdminProblemLifecycleResponse['problem']> {
      const result = await requestJson(
        `/api/v1/admin/problems/${encodeURIComponent(problemId)}/publish`,
        {
          method: 'POST',
        },
        (data) => adminProblemLifecycleResponseSchema.parse(data),
      );
      return result.problem;
    },

    async unpublishAdminProblem(
      problemId: string,
    ): Promise<AdminProblemLifecycleResponse['problem']> {
      const result = await requestJson(
        `/api/v1/admin/problems/${encodeURIComponent(problemId)}/unpublish`,
        {
          method: 'POST',
        },
        (data) => adminProblemLifecycleResponseSchema.parse(data),
      );
      return result.problem;
    },

    async archiveAdminProblem(
      problemId: string,
    ): Promise<AdminProblemLifecycleResponse['problem']> {
      const result = await requestJson(
        `/api/v1/admin/problems/${encodeURIComponent(problemId)}/archive`,
        {
          method: 'POST',
        },
        (data) => adminProblemLifecycleResponseSchema.parse(data),
      );
      return result.problem;
    },

    async createSubmission(
      input: CreateSubmissionRequest,
      idempotencyKey?: string,
    ): Promise<CreateSubmissionResponse> {
      const validated = createSubmissionRequestSchema.parse(input);
      return await requestJson(
        '/api/v1/submissions',
        {
          method: 'POST',
          headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
          body: JSON.stringify(validated),
        },
        (data) => createSubmissionResponseSchema.parse(data),
      );
    },

    async createRun(input: CreateRunRequest, idempotencyKey?: string): Promise<CreateRunResponse> {
      const validated = createRunRequestSchema.parse(input);
      return await requestJson(
        '/api/v1/runs',
        {
          method: 'POST',
          headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
          body: JSON.stringify(validated),
        },
        (data) => createRunResponseSchema.parse(data),
      );
    },

    async getSubmissionById(
      submissionId: string,
      cookieHeader?: string,
    ): Promise<SubmissionDetailContractDto> {
      const result = await requestJson(
        `/api/v1/submissions/${encodeURIComponent(submissionId)}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => submissionDetailResponseSchema.parse(data),
      );
      return result.submission;
    },

    async cancelSubmission(submissionId: string): Promise<CancelSubmissionResponse> {
      return await requestJson(
        `/api/v1/submissions/${encodeURIComponent(submissionId)}/cancel`,
        {
          method: 'POST',
        },
        (data) => cancelSubmissionResponseSchema.parse(data),
      );
    },

    async getSubmissionStatus(
      submissionId: string,
      cookieHeader?: string,
    ): Promise<SubmissionStatusResponse> {
      return await requestJson(
        `/api/v1/submissions/${encodeURIComponent(submissionId)}/status`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => submissionStatusResponseSchema.parse(data),
      );
    },

    async listMySubmissions(
      query: Partial<SubmissionListQuery> = {},
      cookieHeader?: string,
    ): Promise<SubmissionListResponse> {
      const validatedQuery = submissionListQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        problemSlug: validatedQuery.problemSlug,
        problemId: validatedQuery.problemId,
        languageSlug: validatedQuery.languageSlug,
        status: validatedQuery.status,
        mode: validatedQuery.mode,
      });

      return await requestJson(
        `/api/v1/users/me/submissions${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => submissionListResponseSchema.parse(data),
      );
    },

    async listProblemSubmissions(
      slug: string,
      query: Partial<ProblemSubmissionListQuery> = {},
      cookieHeader?: string,
    ): Promise<SubmissionListResponse> {
      const validatedSlug = problemSlugSchema.parse(slug);
      const validatedQuery = problemSubmissionListQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        languageSlug: validatedQuery.languageSlug,
        status: validatedQuery.status,
        scope: validatedQuery.scope,
      });

      return await requestJson(
        `/api/v1/problems/${encodeURIComponent(validatedSlug)}/submissions${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => submissionListResponseSchema.parse(data),
      );
    },

    // ---- Phase 9: Profiles ----
    async getMyProfile(cookieHeader?: string): Promise<MyProfileResponse> {
      return await requestJson(
        '/api/v1/profiles/me',
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => myProfileResponseSchema.parse(data),
      );
    },

    async updateMyProfile(
      payload: UpdateProfileRequest,
      cookieHeader?: string,
    ): Promise<MyProfileResponse> {
      const validated = updateProfileRequestSchema.parse(payload);
      return await requestJson(
        '/api/v1/profiles/me',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
          body: JSON.stringify(validated),
        },
        (data) => myProfileResponseSchema.parse(data),
      );
    },

    async getPublicProfile(
      username: string,
      cookieHeader?: string,
    ): Promise<PublicProfileResponse> {
      const validatedUsername = profileUsernameParamSchema.parse(username);
      return await requestJson(
        `/api/v1/profiles/${encodeURIComponent(validatedUsername)}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => publicProfileResponseSchema.parse(data),
      );
    },

    async listProfileSubmissions(
      username: string,
      query: Partial<ProfileSubmissionListQuery> = {},
      cookieHeader?: string,
    ): Promise<ProfileSubmissionListResponse> {
      const validatedUsername = profileUsernameParamSchema.parse(username);
      const validatedQuery = profileSubmissionListQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        status: validatedQuery.status,
      });
      return await requestJson(
        `/api/v1/profiles/${encodeURIComponent(validatedUsername)}/submissions${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => profileSubmissionListResponseSchema.parse(data),
      );
    },

    // ---- Phase 10: Leaderboards ----
    async getGlobalLeaderboard(
      query: Partial<GlobalLeaderboardQuery> = {},
    ): Promise<GlobalLeaderboardResponse> {
      const validatedQuery = globalLeaderboardQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        sortBy: validatedQuery.sortBy,
        search: validatedQuery.search,
      });
      return await requestJson(`/api/v1/leaderboards/global${qs}`, { method: 'GET' }, (data) =>
        globalLeaderboardResponseSchema.parse(data),
      );
    },

    // ---- Phase 11: Contests ----
    async listContests(query: Partial<ContestListQuery> = {}): Promise<ContestListResponse> {
      const validatedQuery = contestListQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        status: validatedQuery.status,
      });
      return await requestJson(`/api/v1/contests${qs}`, { method: 'GET' }, (data) =>
        contestListResponseSchema.parse(data),
      );
    },

    async getContestBySlug(slug: string, cookieHeader?: string): Promise<ContestDetailResponse> {
      const validatedSlug = contestSlugSchema.parse(slug);
      return await requestJson(
        `/api/v1/contests/${encodeURIComponent(validatedSlug)}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => contestDetailResponseSchema.parse(data),
      );
    },

    async registerForContest(
      slug: string,
      cookieHeader?: string,
    ): Promise<ContestRegistrationResponse> {
      const validatedSlug = contestSlugSchema.parse(slug);
      return await requestJson(
        `/api/v1/contests/${encodeURIComponent(validatedSlug)}/register`,
        {
          method: 'POST',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => contestRegistrationResponseSchema.parse(data),
      );
    },

    async unregisterFromContest(
      slug: string,
      cookieHeader?: string,
    ): Promise<ContestRegistrationResponse> {
      const validatedSlug = contestSlugSchema.parse(slug);
      return await requestJson(
        `/api/v1/contests/${encodeURIComponent(validatedSlug)}/register`,
        {
          method: 'DELETE',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => contestRegistrationResponseSchema.parse(data),
      );
    },

    async getContestStandings(
      slug: string,
      query: Partial<ContestStandingsQuery> = {},
      cookieHeader?: string,
    ): Promise<ContestStandingsResponse> {
      const validatedSlug = contestSlugSchema.parse(slug);
      const validatedQuery = contestStandingsQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
      });
      return await requestJson(
        `/api/v1/contests/${encodeURIComponent(validatedSlug)}/standings${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => contestStandingsResponseSchema.parse(data),
      );
    },

    async listMyContests(
      query: { page?: number; pageSize?: number } = {},
      cookieHeader?: string,
    ): Promise<UserContestHistoryResponse> {
      const qs = buildQueryString({
        page: query.page ?? 1,
        pageSize: query.pageSize ?? 20,
      });
      return await requestJson(
        `/api/v1/users/me/contests${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => userContestHistoryResponseSchema.parse(data),
      );
    },

    // ---- Phase 11: Admin Contests ----
    async listAdminContests(
      query: Partial<ContestListQuery> = {},
      cookieHeader?: string,
    ): Promise<ContestListResponse> {
      const validatedQuery = contestListQuerySchema.parse(query);
      const qs = buildQueryString({
        page: validatedQuery.page,
        pageSize: validatedQuery.pageSize,
        status: validatedQuery.status,
      });
      return await requestJson(
        `/api/v1/admin/contests${qs}`,
        {
          method: 'GET',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => contestListResponseSchema.parse(data),
      );
    },

    async createAdminContest(
      payload: AdminCreateContestRequest,
      cookieHeader?: string,
    ): Promise<ContestDetailResponse> {
      const validated = adminCreateContestRequestSchema.parse(payload);
      return await requestJson(
        '/api/v1/admin/contests',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
          body: JSON.stringify(validated),
        },
        (data) => contestDetailResponseSchema.parse(data),
      );
    },

    async updateAdminContest(
      contestId: string,
      payload: AdminUpdateContestRequest,
      cookieHeader?: string,
    ): Promise<ContestDetailResponse> {
      const validated = adminUpdateContestRequestSchema.parse(payload);
      return await requestJson(
        `/api/v1/admin/contests/${encodeURIComponent(contestId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
          body: JSON.stringify(validated),
        },
        (data) => contestDetailResponseSchema.parse(data),
      );
    },

    async replaceAdminContestProblems(
      contestId: string,
      payload: AdminReplaceContestProblemsRequest,
      cookieHeader?: string,
    ): Promise<ContestDetailResponse> {
      const validated = adminReplaceContestProblemsRequestSchema.parse(payload);
      return await requestJson(
        `/api/v1/admin/contests/${encodeURIComponent(contestId)}/problems`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
          body: JSON.stringify(validated),
        },
        (data) => contestDetailResponseSchema.parse(data),
      );
    },

    async transitionAdminContest(
      contestId: string,
      payload: AdminContestTransitionRequest,
      cookieHeader?: string,
    ): Promise<ContestDetailResponse> {
      const validated = adminContestTransitionRequestSchema.parse(payload);
      return await requestJson(
        `/api/v1/admin/contests/${encodeURIComponent(contestId)}/transition`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
          body: JSON.stringify(validated),
        },
        (data) => contestDetailResponseSchema.parse(data),
      );
    },

    async finalizeAdminContest(
      contestId: string,
      cookieHeader?: string,
    ): Promise<AdminFinalizeContestResponse> {
      return await requestJson(
        `/api/v1/admin/contests/${encodeURIComponent(contestId)}/finalize`,
        {
          method: 'POST',
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        },
        (data) => adminFinalizeContestResponseSchema.parse(data),
      );
    },
  };
}

export const apiClient = createApiClient();
