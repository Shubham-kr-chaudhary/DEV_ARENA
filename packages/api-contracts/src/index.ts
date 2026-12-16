import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string().min(1),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const dependencyStatusSchema = z.enum(['up', 'down', 'not_configured']);

export const readinessResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  service: z.string().min(1),
  checks: z.object({
    database: dependencyStatusSchema.optional(),
    queue: dependencyStatusSchema.optional(),
  }),
});

export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;

export const apiErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'JUDGE_UNAVAILABLE',
  'CONTEST_JUDGING_INCOMPLETE',
  'INTERNAL_ERROR',
]);

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorDetailSchema = z.object({
  field: z.string().optional(),
  message: z.string().min(1),
});

export const apiErrorResponseSchema = z.object({
  error: z.object({
    code: apiErrorCodeSchema,
    message: z.string().min(1),
    requestId: z.string().optional(),
    details: z.array(apiErrorDetailSchema).optional(),
  }),
});

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const paginationMetaSchema = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(100),
  totalItems: z.number().int().min(0),
  totalPages: z.number().int().min(0),
});

export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

// Phase 3: Authentication & Authorization Contracts

export const userRoleSchema = z.enum(['USER', 'ADMIN']);
export type UserRoleDto = z.infer<typeof userRoleSchema>;

export const userStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'DELETED']);
export type UserStatusDto = z.infer<typeof userStatusSchema>;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(320, 'Email must be at most 320 characters')
  .email('Must be a valid email address');

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(32, 'Username must be at most 32 characters')
  .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers, and underscores');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');

export const registerRequestSchema = z.object({
  email: emailSchema,
  username: usernameSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(1).max(80).optional(),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authenticatedProfileSchema = z.object({
  id: z.string().uuid(),
  username: z.string(),
  displayName: z.string().nullable(),
  bio: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  rating: z.number().int(),
  maxRating: z.number().int(),
  rankTitle: z.string(),
  solvedCount: z.number().int(),
  attemptedCount: z.number().int(),
  contestCount: z.number().int(),
});

export type AuthenticatedProfileDto = z.infer<typeof authenticatedProfileSchema>;

export const authenticatedUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  role: userRoleSchema,
  status: userStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  profile: authenticatedProfileSchema.nullable(),
});

export type AuthenticatedUserDto = z.infer<typeof authenticatedUserSchema>;

export const authSessionResponseSchema = z.object({
  user: authenticatedUserSchema,
});

export type AuthSessionResponse = z.infer<typeof authSessionResponseSchema>;

export const logoutResponseSchema = z.object({
  status: z.literal('logged_out'),
});

export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

// Phase 4: Problem System Contracts

export const problemDifficultySchema = z.enum(['EASY', 'MEDIUM', 'HARD']);
export type ProblemDifficultyDto = z.infer<typeof problemDifficultySchema>;

export const problemStatusSchema = z.enum(['DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED']);
export type ProblemStatusDto = z.infer<typeof problemStatusSchema>;

export const comparisonModeSchema = z.enum([
  'EXACT',
  'TRIM_WHITESPACE',
  'TOKEN_WHITESPACE',
  'FLOAT_TOLERANCE',
  'CUSTOM_CHECKER',
]);
export type ComparisonModeDto = z.infer<typeof comparisonModeSchema>;

export const userSolveProgressStatusSchema = z.enum(['SOLVED', 'ATTEMPTED', 'UNSOLVED']);
export type UserSolveProgressStatusDto = z.infer<typeof userSolveProgressStatusSchema>;

export const problemSortFieldSchema = z.enum(['newest', 'oldest', 'title', 'difficulty']);
export type ProblemSortFieldDto = z.infer<typeof problemSortFieldSchema>;

export const sortOrderSchema = z.enum(['asc', 'desc']);
export type SortOrderDto = z.infer<typeof sortOrderSchema>;

export const problemSlugSchema = z
  .string()
  .trim()
  .min(2, 'Problem slug must be at least 2 characters')
  .max(120, 'Problem slug must be at most 120 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Problem slug must be lowercase kebab-case');

export const tagSlugSchema = z
  .string()
  .trim()
  .min(1, 'Tag slug is required')
  .max(80, 'Tag slug must be at most 80 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Tag slug must be lowercase kebab-case');

export const problemTagSchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  name: z.string().min(1),
});

export type ProblemTagDto = z.infer<typeof problemTagSchema>;

export const supportedLanguageSchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  isActive: z.boolean(),
});

export type SupportedLanguageDto = z.infer<typeof supportedLanguageSchema>;

export const problemExampleSchema = z.object({
  input: z.string().min(1, 'Example input is required'),
  output: z.string().min(1, 'Example output is required'),
  explanation: z.string().nullable().optional(),
});

export type ProblemExampleDto = z.infer<typeof problemExampleSchema>;

export const publicTestCaseSchema = z.object({
  id: z.string().uuid(),
  sequence: z.number().int().min(1),
  input: z.string(),
  expectedOutput: z.string(),
  explanation: z.string().nullable(),
  isPublic: z.literal(true),
});

export type PublicTestCaseContractDto = z.infer<typeof publicTestCaseSchema>;

export const problemListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  difficulty: problemDifficultySchema.optional(),
  tag: tagSlugSchema.optional(),
  status: userSolveProgressStatusSchema.optional(),
  sortBy: problemSortFieldSchema.default('newest'),
  sortOrder: sortOrderSchema.default('desc'),
});

export type ProblemListQuery = z.infer<typeof problemListQuerySchema>;

export const problemCatalogueItemSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  difficulty: problemDifficultySchema,
  publishedAt: z.string().nullable(),
  tags: z.array(problemTagSchema),
  userProgressStatus: userSolveProgressStatusSchema,
});

export type ProblemCatalogueItemContractDto = z.infer<typeof problemCatalogueItemSchema>;

export const problemListResponseSchema = z.object({
  items: z.array(problemCatalogueItemSchema),
  meta: paginationMetaSchema,
  availableTags: z.array(problemTagSchema),
});

export type ProblemListResponse = z.infer<typeof problemListResponseSchema>;

export const publicProblemDetailSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  statement: z.string(),
  inputFormat: z.string(),
  outputFormat: z.string(),
  constraints: z.string().nullable(),
  examples: z.array(problemExampleSchema),
  explanation: z.string().nullable(),
  difficulty: problemDifficultySchema,
  timeLimitMs: z.number().int().positive(),
  memoryLimitMb: z.number().int().positive(),
  outputLimitBytes: z.number().int().positive(),
  sourceSizeLimitBytes: z.number().int().positive(),
  comparisonMode: comparisonModeSchema,
  floatTolerance: z.number().nullable(),
  publishedAt: z.string().nullable(),
  tags: z.array(problemTagSchema),
  supportedLanguages: z.array(supportedLanguageSchema),
  publicTestCases: z.array(publicTestCaseSchema),
  userProgressStatus: userSolveProgressStatusSchema,
});

export type PublicProblemDetailContractDto = z.infer<typeof publicProblemDetailSchema>;

export const publicProblemDetailResponseSchema = z.object({
  problem: publicProblemDetailSchema,
});

export type PublicProblemDetailResponse = z.infer<typeof publicProblemDetailResponseSchema>;

// Admin Problem Management Contracts

export const adminProblemListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  difficulty: problemDifficultySchema.optional(),
  status: problemStatusSchema.optional(),
  sortBy: problemSortFieldSchema.default('newest'),
  sortOrder: sortOrderSchema.default('desc'),
});

export type AdminProblemListQuery = z.infer<typeof adminProblemListQuerySchema>;

export const adminProblemSummarySchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  difficulty: problemDifficultySchema,
  status: problemStatusSchema,
  timeLimitMs: z.number().int().positive(),
  memoryLimitMb: z.number().int().positive(),
  comparisonMode: comparisonModeSchema,
  publicTestCaseCount: z.number().int().min(0),
  hiddenTestCaseCount: z.number().int().min(0),
  publishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  tags: z.array(problemTagSchema),
});

export type AdminProblemSummaryDto = z.infer<typeof adminProblemSummarySchema>;

export const adminProblemListResponseSchema = z.object({
  items: z.array(adminProblemSummarySchema),
  meta: paginationMetaSchema,
  availableTags: z.array(problemTagSchema),
});

export type AdminProblemListResponse = z.infer<typeof adminProblemListResponseSchema>;

export const adminTestCaseSchema = z.object({
  id: z.string().uuid(),
  sequence: z.number().int().min(1),
  input: z.string(),
  expectedOutput: z.string(),
  explanation: z.string().nullable(),
  isPublic: z.boolean(),
  weight: z.number().int().min(1),
  group: z.string().nullable(),
});

export type AdminTestCaseDto = z.infer<typeof adminTestCaseSchema>;

export const adminProblemDetailSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  statement: z.string(),
  inputFormat: z.string(),
  outputFormat: z.string(),
  constraints: z.string().nullable(),
  examples: z.array(problemExampleSchema),
  explanation: z.string().nullable(),
  editorial: z.string().nullable(),
  difficulty: problemDifficultySchema,
  status: problemStatusSchema,
  authorId: z.string().uuid().nullable(),
  timeLimitMs: z.number().int().positive(),
  memoryLimitMb: z.number().int().positive(),
  outputLimitBytes: z.number().int().positive(),
  sourceSizeLimitBytes: z.number().int().positive(),
  comparisonMode: comparisonModeSchema,
  floatTolerance: z.number().nullable(),
  publishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  tags: z.array(problemTagSchema),
  testCases: z.array(adminTestCaseSchema),
});

export type AdminProblemDetailDto = z.infer<typeof adminProblemDetailSchema>;

export const adminProblemDetailResponseSchema = z.object({
  problem: adminProblemDetailSchema,
});

export type AdminProblemDetailResponse = z.infer<typeof adminProblemDetailResponseSchema>;

export const createProblemRequestSchema = z
  .object({
    slug: problemSlugSchema,
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
    statement: z.string().trim().min(10, 'Problem statement must be at least 10 characters'),
    inputFormat: z.string().trim().min(1, 'Input format is required'),
    outputFormat: z.string().trim().min(1, 'Output format is required'),
    constraints: z.string().trim().min(1).nullable().optional(),
    examples: z.array(problemExampleSchema).max(10).default([]),
    explanation: z.string().trim().min(1).nullable().optional(),
    editorial: z.string().trim().min(1).nullable().optional(),
    difficulty: problemDifficultySchema,
    timeLimitMs: z.number().int().min(100).max(15000).default(2000),
    memoryLimitMb: z.number().int().min(16).max(1024).default(256),
    outputLimitBytes: z.number().int().min(1024).max(16777216).default(1048576),
    sourceSizeLimitBytes: z.number().int().min(1024).max(262144).default(65536),
    comparisonMode: comparisonModeSchema.default('TRIM_WHITESPACE'),
    floatTolerance: z.number().positive().max(1).nullable().optional(),
    tagSlugs: z.array(tagSlugSchema).max(10).optional(),
    tagIds: z.array(z.string().uuid()).max(10).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.comparisonMode === 'FLOAT_TOLERANCE' &&
      (data.floatTolerance === undefined || data.floatTolerance === null)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['floatTolerance'],
        message: 'floatTolerance is required when comparisonMode is FLOAT_TOLERANCE.',
      });
    }
  });

export type CreateProblemRequest = z.infer<typeof createProblemRequestSchema>;

export const updateProblemRequestSchema = z
  .object({
    slug: problemSlugSchema.optional(),
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200).optional(),
    statement: z
      .string()
      .trim()
      .min(10, 'Problem statement must be at least 10 characters')
      .optional(),
    inputFormat: z.string().trim().min(1, 'Input format is required').optional(),
    outputFormat: z.string().trim().min(1, 'Output format is required').optional(),
    constraints: z.string().trim().min(1).nullable().optional(),
    examples: z.array(problemExampleSchema).max(10).optional(),
    explanation: z.string().trim().min(1).nullable().optional(),
    editorial: z.string().trim().min(1).nullable().optional(),
    difficulty: problemDifficultySchema.optional(),
    status: z.enum(['DRAFT', 'REVIEW']).optional(),
    timeLimitMs: z.number().int().min(100).max(15000).optional(),
    memoryLimitMb: z.number().int().min(16).max(1024).optional(),
    outputLimitBytes: z.number().int().min(1024).max(16777216).optional(),
    sourceSizeLimitBytes: z.number().int().min(1024).max(262144).optional(),
    comparisonMode: comparisonModeSchema.optional(),
    floatTolerance: z.number().positive().max(1).nullable().optional(),
    tagSlugs: z.array(tagSlugSchema).max(10).optional(),
    tagIds: z.array(z.string().uuid()).max(10).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.comparisonMode === 'FLOAT_TOLERANCE' && data.floatTolerance === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['floatTolerance'],
        message: 'floatTolerance cannot be null when comparisonMode is FLOAT_TOLERANCE.',
      });
    }
  });

export type UpdateProblemRequest = z.infer<typeof updateProblemRequestSchema>;

export const adminTestCaseInputSchema = z.object({
  sequence: z.number().int().min(1).max(500),
  input: z.string().min(1, 'Test case input cannot be empty').max(1048576),
  expectedOutput: z.string().min(1, 'Expected output cannot be empty').max(1048576),
  explanation: z.string().trim().max(2000).nullable().optional(),
  isPublic: z.boolean(),
  weight: z.number().int().min(1).max(100).default(1),
  group: z.string().trim().max(80).nullable().optional(),
});

export type AdminTestCaseInput = z.infer<typeof adminTestCaseInputSchema>;

export const replaceProblemTestCasesRequestSchema = z
  .object({
    testCases: z.array(adminTestCaseInputSchema).min(1).max(200),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<number>();
    data.testCases.forEach((tc, index) => {
      if (seen.has(tc.sequence)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['testCases', index, 'sequence'],
          message: `Duplicate test case sequence number: ${tc.sequence}`,
        });
      }
      seen.add(tc.sequence);
    });
  });

export type ReplaceProblemTestCasesRequest = z.infer<typeof replaceProblemTestCasesRequestSchema>;

export const adminProblemLifecycleResponseSchema = z.object({
  problem: z.object({
    id: z.string().uuid(),
    slug: z.string(),
    status: problemStatusSchema,
    publishedAt: z.string().nullable(),
  }),
});

export type AdminProblemLifecycleResponse = z.infer<typeof adminProblemLifecycleResponseSchema>;

export const adminReplaceTestCasesResponseSchema = z.object({
  problemId: z.string().uuid(),
  totalTestCases: z.number().int().min(0),
  publicTestCaseCount: z.number().int().min(0),
  hiddenTestCaseCount: z.number().int().min(0),
});

export type AdminReplaceTestCasesResponse = z.infer<typeof adminReplaceTestCasesResponseSchema>;

// Phase 6: Submission API & Lifecycle Contracts

export const submissionStatusSchema = z.enum([
  'QUEUED',
  'RUNNING',
  'ACCEPTED',
  'WRONG_ANSWER',
  'COMPILATION_ERROR',
  'RUNTIME_ERROR',
  'TIME_LIMIT_EXCEEDED',
  'MEMORY_LIMIT_EXCEEDED',
  'OUTPUT_LIMIT_EXCEEDED',
  'INTERNAL_ERROR',
  'CANCELLED',
]);

export type SubmissionStatusDto = z.infer<typeof submissionStatusSchema>;

export const submissionSourceSchema = z.enum(['RUN', 'SUBMIT']);
export type SubmissionSourceDto = z.infer<typeof submissionSourceSchema>;

export const executionModeSchema = z.enum(['PRACTICE', 'CONTEST']);
export type ExecutionModeDto = z.infer<typeof executionModeSchema>;

export const languageSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Language slug is required')
  .max(40, 'Language slug must be at most 40 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Language slug must be lowercase alphanumeric/kebab-case');

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Idempotency key cannot be empty')
  .max(128, 'Idempotency key must be at most 128 characters')
  .regex(
    /^[a-zA-Z0-9._:-]+$/,
    'Idempotency key may only contain letters, digits, dots, underscores, colons, and hyphens',
  );

const nonEmptySourceCodeSchema = z
  .string()
  .refine((val) => val.trim().length > 0, { message: 'Source code cannot be empty' });

function validateExactlyOneProblemAndLanguage(
  data: {
    readonly problemId?: string | undefined;
    readonly problemSlug?: string | undefined;
    readonly languageId?: string | undefined;
    readonly languageSlug?: string | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const hasProblemId = data.problemId !== undefined;
  const hasProblemSlug = data.problemSlug !== undefined;
  if (hasProblemId === hasProblemSlug) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['problemId'],
      message: 'Provide exactly one of problemId or problemSlug.',
    });
  }

  const hasLanguageId = data.languageId !== undefined;
  const hasLanguageSlug = data.languageSlug !== undefined;
  if (hasLanguageId === hasLanguageSlug) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['languageId'],
      message: 'Provide exactly one of languageId or languageSlug.',
    });
  }
}

export const createSubmissionRequestSchema = z
  .object({
    problemId: z.string().uuid('problemId must be a valid UUID').optional(),
    problemSlug: problemSlugSchema.optional(),
    languageId: z.string().uuid('languageId must be a valid UUID').optional(),
    languageSlug: languageSlugSchema.optional(),
    sourceCode: nonEmptySourceCodeSchema,
    mode: executionModeSchema.default('PRACTICE'),
    contestId: z.string().uuid('contestId must be a valid UUID').nullable().optional(),
    idempotencyKey: idempotencyKeySchema.optional(),
  })
  .superRefine((data, ctx) => {
    validateExactlyOneProblemAndLanguage(data, ctx);
    if (data.mode === 'CONTEST' && !data.contestId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contestId'],
        message: 'contestId is required when mode is CONTEST.',
      });
    }
  });

export type CreateSubmissionRequest = z.infer<typeof createSubmissionRequestSchema>;

export const createRunRequestSchema = z
  .object({
    problemId: z.string().uuid('problemId must be a valid UUID').optional(),
    problemSlug: problemSlugSchema.optional(),
    languageId: z.string().uuid('languageId must be a valid UUID').optional(),
    languageSlug: languageSlugSchema.optional(),
    sourceCode: nonEmptySourceCodeSchema,
    idempotencyKey: idempotencyKeySchema.optional(),
  })
  .superRefine((data, ctx) => {
    validateExactlyOneProblemAndLanguage(data, ctx);
  });

export type CreateRunRequest = z.infer<typeof createRunRequestSchema>;

export const submissionProblemRefSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
});

export type SubmissionProblemRefDto = z.infer<typeof submissionProblemRefSchema>;

export const submissionLanguageRefSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  version: z.string(),
});

export type SubmissionLanguageRefDto = z.infer<typeof submissionLanguageRefSchema>;

export const submissionSummaryContractSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  problemId: z.string().uuid(),
  languageId: z.string().uuid(),
  contestId: z.string().uuid().nullable(),
  status: submissionStatusSchema,
  source: submissionSourceSchema,
  mode: executionModeSchema,
  score: z.number().int().min(0),
  passedTests: z.number().int().min(0),
  totalTests: z.number().int().min(0),
  executionTimeMs: z.number().int().min(0).nullable(),
  memoryUsedKb: z.number().int().min(0).nullable(),
  queuedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  problem: submissionProblemRefSchema,
  language: submissionLanguageRefSchema,
});

export type SubmissionSummaryContractDto = z.infer<typeof submissionSummaryContractSchema>;

export const createSubmissionResponseSchema = z.object({
  submission: submissionSummaryContractSchema,
  created: z.boolean(),
});

export type CreateSubmissionResponse = z.infer<typeof createSubmissionResponseSchema>;

export const createRunResponseSchema = z.object({
  run: submissionSummaryContractSchema,
  created: z.boolean(),
});

export type CreateRunResponse = z.infer<typeof createRunResponseSchema>;

export const submissionTestResultContractSchema = z.object({
  id: z.string().uuid(),
  testCaseId: z.string().uuid(),
  sequence: z.number().int().min(1),
  isPublic: z.boolean(),
  status: submissionStatusSchema,
  executionTimeMs: z.number().int().min(0).nullable(),
  memoryUsedKb: z.number().int().min(0).nullable(),
  input: z.string().nullable(),
  expectedOutput: z.string().nullable(),
  actualOutput: z.string().nullable(),
  errorMessage: z.string().nullable(),
});

export type SubmissionTestResultContractDto = z.infer<typeof submissionTestResultContractSchema>;

export const submissionDetailContractSchema = submissionSummaryContractSchema.extend({
  sourceCode: z.string(),
  errorMessage: z.string().nullable(),
  testResults: z.array(submissionTestResultContractSchema),
});

export type SubmissionDetailContractDto = z.infer<typeof submissionDetailContractSchema>;

export const submissionDetailResponseSchema = z.object({
  submission: submissionDetailContractSchema,
});

export type SubmissionDetailResponse = z.infer<typeof submissionDetailResponseSchema>;

export const submissionStatusResponseSchema = z.object({
  id: z.string().uuid(),
  problemId: z.string().uuid(),
  languageId: z.string().uuid(),
  source: submissionSourceSchema,
  mode: executionModeSchema,
  status: submissionStatusSchema,
  isTerminal: z.boolean(),
  queuedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  updatedAt: z.string(),
  passedTests: z.number().int().min(0).optional(),
  totalTests: z.number().int().min(0).optional(),
  score: z.number().int().min(0).optional(),
  executionTimeMs: z.number().int().min(0).optional(),
  memoryUsedKb: z.number().int().min(0).optional(),
  errorMessage: z.string().optional(),
});

export type SubmissionStatusResponse = z.infer<typeof submissionStatusResponseSchema>;

export const submissionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  problemSlug: problemSlugSchema.optional(),
  problemId: z.string().uuid('problemId must be a valid UUID').optional(),
  languageSlug: languageSlugSchema.optional(),
  status: submissionStatusSchema.optional(),
  mode: executionModeSchema.optional(),
});

export type SubmissionListQuery = z.infer<typeof submissionListQuerySchema>;

export const problemSubmissionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  languageSlug: languageSlugSchema.optional(),
  status: submissionStatusSchema.optional(),
  scope: z.enum(['mine', 'all']).default('mine'),
});

export type ProblemSubmissionListQuery = z.infer<typeof problemSubmissionListQuerySchema>;

export const submissionListResponseSchema = z.object({
  items: z.array(submissionSummaryContractSchema),
  meta: paginationMetaSchema,
});

export type SubmissionListResponse = z.infer<typeof submissionListResponseSchema>;

export const cancelSubmissionResponseSchema = z.object({
  submission: z.object({
    id: z.string().uuid(),
    status: submissionStatusSchema,
    finishedAt: z.string().nullable(),
    updatedAt: z.string(),
  }),
});

export type CancelSubmissionResponse = z.infer<typeof cancelSubmissionResponseSchema>;

/**
 * Minimal trusted queue job reference payload (`ADR-004` & `ADR-007`).
 * Strict mode rejects forged authority fields such as `sourceCode`, `verdict`, or `score`.
 */
export const judgeJobMessageSchema = z
  .object({
    jobVersion: z.literal(1),
    submissionId: z.string().uuid(),
    problemId: z.string().uuid(),
    languageId: z.string().uuid(),
    source: submissionSourceSchema,
    mode: executionModeSchema,
    queuedAt: z.string(),
    correlationId: z.string().min(1).max(128),
  })
  .strict();

export type JudgeJobMessageContract = z.infer<typeof judgeJobMessageSchema>;

// ============================================================================
// Phase 9 — Profiles Contracts
// ============================================================================

export const profileUsernameParamSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(32, 'Username must be at most 32 characters')
  .regex(
    /^[a-zA-Z0-9_-]+$/,
    'Username may contain only letters, numbers, underscores, and hyphens',
  );

export const updateProfileRequestSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .max(80, 'Display name must be at most 80 characters')
      .nullable()
      .optional(),
    bio: z.string().trim().max(500, 'Bio must be at most 500 characters').nullable().optional(),
    avatarUrl: z
      .string()
      .trim()
      .max(2048, 'Avatar URL must be at most 2048 characters')
      .nullable()
      .optional(),
    isPublic: z.boolean().optional(),
    showSubmissionHistory: z.boolean().optional(),
  })
  .strict();

export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

export const profileDifficultySolvedSchema = z.object({
  EASY: z.number().int().min(0),
  MEDIUM: z.number().int().min(0),
  HARD: z.number().int().min(0),
});

export const profileStatsSchema = z.object({
  totalSolved: z.number().int().min(0),
  solvedByDifficulty: profileDifficultySolvedSchema,
  totalSubmissions: z.number().int().min(0),
  acceptedSubmissions: z.number().int().min(0),
  acceptanceRate: z.number().min(0).max(100),
  attemptedCount: z.number().int().min(0),
  contestCount: z.number().int().min(0),
  bestContestRank: z.number().int().min(1).nullable(),
});

export type ProfileStatsDto = z.infer<typeof profileStatsSchema>;

export const profileRatingHistoryItemSchema = z.object({
  id: z.string().uuid(),
  contestId: z.string().uuid().nullable(),
  rating: z.number().int(),
  delta: z.number().int(),
  reason: z.string(),
  createdAt: z.string(),
});

export const profileContestHistoryItemSchema = z.object({
  contestId: z.string().uuid(),
  contestSlug: z.string(),
  contestTitle: z.string(),
  contestStatus: z.enum(['DRAFT', 'UPCOMING', 'RUNNING', 'ENDED', 'CANCELLED', 'ARCHIVED']),
  startsAt: z.string(),
  endsAt: z.string(),
  registeredAt: z.string(),
  finalScore: z.number().int().min(0),
  penaltyMinutes: z.number().int().min(0),
  solvedCount: z.number().int().min(0),
  rank: z.number().int().min(1).nullable(),
  standingsFinalizedAt: z.string().nullable(),
});

export type ProfileContestHistoryItemDto = z.infer<typeof profileContestHistoryItemSchema>;

export const publicProfileDataSchema = z.object({
  username: z.string(),
  displayName: z.string().nullable(),
  bio: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  isPublic: z.boolean(),
  showSubmissionHistory: z.boolean(),
  rating: z.number().int(),
  maxRating: z.number().int(),
  rankTitle: z.string(),
  createdAt: z.string(),
  stats: profileStatsSchema,
  ratingHistory: z.array(profileRatingHistoryItemSchema),
  contestHistory: z.array(profileContestHistoryItemSchema),
});

export type PublicProfileDataDto = z.infer<typeof publicProfileDataSchema>;

export const publicProfileResponseSchema = z.object({
  profile: publicProfileDataSchema,
  isOwner: z.boolean(),
});

export type PublicProfileResponse = z.infer<typeof publicProfileResponseSchema>;

export const myProfileResponseSchema = z.object({
  profile: publicProfileDataSchema.extend({
    userId: z.string().uuid(),
    updatedAt: z.string(),
  }),
});

export type MyProfileResponse = z.infer<typeof myProfileResponseSchema>;

export const profileSubmissionItemSchema = z.object({
  id: z.string().uuid(),
  problem: z.object({
    id: z.string().uuid(),
    slug: z.string(),
    title: z.string(),
    difficulty: problemDifficultySchema,
  }),
  language: z.object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    version: z.string(),
  }),
  contestId: z.string().uuid().nullable(),
  mode: executionModeSchema,
  status: submissionStatusSchema,
  score: z.number().int().min(0),
  passedTests: z.number().int().min(0),
  totalTests: z.number().int().min(0),
  executionTimeMs: z.number().int().min(0).nullable(),
  memoryUsedKb: z.number().int().min(0).nullable(),
  createdAt: z.string(),
});

export type ProfileSubmissionItemDto = z.infer<typeof profileSubmissionItemSchema>;

export const profileSubmissionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  status: submissionStatusSchema.optional(),
});

export type ProfileSubmissionListQuery = z.infer<typeof profileSubmissionListQuerySchema>;

export const profileSubmissionListResponseSchema = z.object({
  username: z.string(),
  items: z.array(profileSubmissionItemSchema),
  meta: paginationMetaSchema,
});

export type ProfileSubmissionListResponse = z.infer<typeof profileSubmissionListResponseSchema>;

// ============================================================================
// Phase 10 — Leaderboards Contracts
// ============================================================================

export const globalLeaderboardSortBySchema = z.enum(['rating', 'solved', 'contests']);

export type GlobalLeaderboardSortBy = z.infer<typeof globalLeaderboardSortBySchema>;

export const globalLeaderboardQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  sortBy: globalLeaderboardSortBySchema.default('rating'),
  search: z.string().trim().max(64).optional(),
});

export type GlobalLeaderboardQuery = z.infer<typeof globalLeaderboardQuerySchema>;

export const globalLeaderboardEntrySchema = z.object({
  rank: z.number().int().min(1),
  userId: z.string().uuid(),
  username: z.string(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  rating: z.number().int(),
  maxRating: z.number().int(),
  rankTitle: z.string(),
  solvedCount: z.number().int().min(0),
  contestCount: z.number().int().min(0),
});

export type GlobalLeaderboardEntryContract = z.infer<typeof globalLeaderboardEntrySchema>;

export const globalLeaderboardResponseSchema = z.object({
  sortBy: globalLeaderboardSortBySchema,
  items: z.array(globalLeaderboardEntrySchema),
  meta: paginationMetaSchema,
});

export type GlobalLeaderboardResponse = z.infer<typeof globalLeaderboardResponseSchema>;

// ============================================================================
// Phase 11 — Contests Contracts
// ============================================================================

export const contestStatusSchema = z.enum([
  'DRAFT',
  'UPCOMING',
  'RUNNING',
  'ENDED',
  'CANCELLED',
  'ARCHIVED',
]);

export type ContestStatusContract = z.infer<typeof contestStatusSchema>;

export const contestSlugSchema = z
  .string()
  .trim()
  .min(3, 'Contest slug must be at least 3 characters')
  .max(120, 'Contest slug must be at most 120 characters')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Contest slug must be lowercase alphanumeric with hyphens only',
  );

export const contestListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  status: contestStatusSchema.optional(),
});

export type ContestListQuery = z.infer<typeof contestListQuerySchema>;

export const contestListItemSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  storedStatus: contestStatusSchema,
  effectiveStatus: contestStatusSchema,
  startsAt: z.string(),
  endsAt: z.string(),
  registrationClosesAt: z.string().nullable(),
  isRegistrationOpen: z.boolean(),
  canRegister: z.boolean(),
  wrongSubmissionPenaltyMinutes: z.number().int().min(0),
  standingsFinalizedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  participantCount: z.number().int().min(0),
  problemCount: z.number().int().min(0),
});

export type ContestListItemContract = z.infer<typeof contestListItemSchema>;

export const contestListResponseSchema = z.object({
  items: z.array(contestListItemSchema),
  meta: paginationMetaSchema,
});

export type ContestListResponse = z.infer<typeof contestListResponseSchema>;

export const contestProblemItemSchema = z.object({
  order: z.number().int().min(1),
  points: z.number().int().min(1),
  problem: z.object({
    id: z.string().uuid(),
    slug: z.string(),
    title: z.string(),
    difficulty: problemDifficultySchema,
  }),
});

export type ContestProblemItemContract = z.infer<typeof contestProblemItemSchema>;

export const contestDetailSchema = contestListItemSchema.extend({
  isRegistered: z.boolean(),
  canUnregister: z.boolean(),
  problems: z.array(contestProblemItemSchema),
});

export type ContestDetailContract = z.infer<typeof contestDetailSchema>;

export const contestDetailResponseSchema = z.object({
  contest: contestDetailSchema,
});

export type ContestDetailResponse = z.infer<typeof contestDetailResponseSchema>;

export const contestRegistrationResponseSchema = z.object({
  contestId: z.string().uuid(),
  contestSlug: z.string(),
  registered: z.boolean(),
  registeredAt: z.string().nullable(),
});

export type ContestRegistrationResponse = z.infer<typeof contestRegistrationResponseSchema>;

export const userContestHistoryResponseSchema = z.object({
  items: z.array(profileContestHistoryItemSchema),
  meta: paginationMetaSchema,
});

export type UserContestHistoryResponse = z.infer<typeof userContestHistoryResponseSchema>;

export const contestStandingsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export type ContestStandingsQuery = z.infer<typeof contestStandingsQuerySchema>;

export const contestStandingItemSchema = z.object({
  rank: z.number().int().min(1),
  userId: z.string().uuid(),
  username: z.string(),
  displayName: z.string().nullable(),
  finalScore: z.number().int().min(0),
  penaltyMinutes: z.number().int().min(0),
  solvedCount: z.number().int().min(0),
  lastAcceptedAt: z.string().nullable(),
  registeredAt: z.string(),
});

export type ContestStandingItemContract = z.infer<typeof contestStandingItemSchema>;

export const contestStandingsResponseSchema = z.object({
  contest: z.object({
    id: z.string().uuid(),
    slug: z.string(),
    title: z.string(),
    effectiveStatus: contestStatusSchema,
    startsAt: z.string(),
    endsAt: z.string(),
    standingsFinalizedAt: z.string().nullable(),
    wrongSubmissionPenaltyMinutes: z.number().int().min(0),
  }),
  isFinalized: z.boolean(),
  isCancelled: z.boolean(),
  items: z.array(contestStandingItemSchema),
  meta: paginationMetaSchema,
});

export type ContestStandingsResponse = z.infer<typeof contestStandingsResponseSchema>;

export const adminContestProblemInputSchema = z
  .object({
    problemId: z.string().uuid('problemId must be a valid UUID'),
    order: z.number().int().min(1).max(100),
    points: z.number().int().min(1).max(10000).default(100),
  })
  .strict();

export type AdminContestProblemInput = z.infer<typeof adminContestProblemInputSchema>;

const isoDateTimeStringSchema = z
  .string()
  .datetime({ offset: true, message: 'Must be a valid ISO-8601 UTC datetime string' });

export const adminCreateContestRequestSchema = z
  .object({
    slug: contestSlugSchema,
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(5000).nullable().optional(),
    startsAt: isoDateTimeStringSchema,
    endsAt: isoDateTimeStringSchema,
    registrationClosesAt: isoDateTimeStringSchema.nullable().optional(),
    isRegistrationOpen: z.boolean().default(true),
    wrongSubmissionPenaltyMinutes: z.number().int().min(0).max(120).default(20),
    problems: z.array(adminContestProblemInputSchema).max(50).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const start = new Date(data.startsAt);
    const end = new Date(data.endsAt);
    if (end <= start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'Contest endsAt must be after startsAt.',
      });
    }
    if (data.registrationClosesAt) {
      const regClose = new Date(data.registrationClosesAt);
      if (regClose > end) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['registrationClosesAt'],
          message: 'registrationClosesAt cannot be after endsAt.',
        });
      }
    }
  });

export type AdminCreateContestRequest = z.infer<typeof adminCreateContestRequestSchema>;

export const adminUpdateContestRequestSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    startsAt: isoDateTimeStringSchema.optional(),
    endsAt: isoDateTimeStringSchema.optional(),
    registrationClosesAt: isoDateTimeStringSchema.nullable().optional(),
    isRegistrationOpen: z.boolean().optional(),
    wrongSubmissionPenaltyMinutes: z.number().int().min(0).max(120).optional(),
  })
  .strict();

export type AdminUpdateContestRequest = z.infer<typeof adminUpdateContestRequestSchema>;

export const adminReplaceContestProblemsRequestSchema = z
  .object({
    problems: z.array(adminContestProblemInputSchema).max(50),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seenProblems = new Set<string>();
    const seenOrders = new Set<number>();
    data.problems.forEach((item, index) => {
      if (seenProblems.has(item.problemId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['problems', index, 'problemId'],
          message: 'Duplicate problemId in contest problems.',
        });
      }
      if (seenOrders.has(item.order)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['problems', index, 'order'],
          message: 'Duplicate order in contest problems.',
        });
      }
      seenProblems.add(item.problemId);
      seenOrders.add(item.order);
    });
  });

export type AdminReplaceContestProblemsRequest = z.infer<
  typeof adminReplaceContestProblemsRequestSchema
>;

export const adminContestTransitionActionSchema = z.enum(['publish', 'cancel', 'archive']);

export type AdminContestTransitionAction = z.infer<typeof adminContestTransitionActionSchema>;

export const adminContestTransitionRequestSchema = z
  .object({
    action: adminContestTransitionActionSchema,
  })
  .strict();

export type AdminContestTransitionRequest = z.infer<typeof adminContestTransitionRequestSchema>;

export const adminFinalizeContestResponseSchema = z.object({
  contestId: z.string().uuid(),
  contestSlug: z.string(),
  finalized: z.boolean(),
  alreadyFinalized: z.boolean(),
  standingsFinalizedAt: z.string(),
  participantCount: z.number().int().min(0),
});

export type AdminFinalizeContestResponse = z.infer<typeof adminFinalizeContestResponseSchema>;
