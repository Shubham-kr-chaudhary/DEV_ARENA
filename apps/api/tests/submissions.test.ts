import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { extractSessionTokenFromCookieHeader } from '../src/auth/index.js';
import type {
  ExecutionMode,
  ProblemStatus,
  Role,
  SubmissionSource,
  SubmissionStatus,
  UserStatus,
} from '../src/generated/prisma/client.js';
import {
  assertValidSubmissionStateTransition,
  buildPaginationMeta,
  isTerminalSubmissionStatus,
  normalizePagination,
  RepositoryError,
  type ActiveSessionWithUserDto,
  type AuthUserCredentialsRecord,
  type CreateSessionInput,
  type CreateSubmissionInput,
  type CreateUserWithProfileInput,
  type PaginatedResult,
  type PaginationInput,
  type ProblemSubmissionHistoryFilter,
  type ProblemSubmissionLookupSummaryDto,
  type PublishedProblemSubmissionTargetDto,
  type RepositoryActor,
  type SafeUserWithProfileDto,
  type SubmissionDetailWithContextForActorDto,
  type SubmissionStatusViewDto,
  type SubmissionSummaryDto,
  type SubmissionTestResultViewDto,
  type SubmissionWithContextSummaryDto,
  type SupportedLanguageItemDto,
  type TransitionSubmissionStatusOptions,
  type UserSubmissionHistoryFilter,
} from '../src/repositories/index.js';
import type { AuthUserRepositoryPort } from '../src/services/auth.service.js';
import type {
  SubmissionProblemLookupPort,
  SubmissionQueueMessage,
  SubmissionQueuePort,
  SubmissionRepositoryPort,
} from '../src/services/submission.service.js';

interface StoredUser {
  id: string;
  email: string;
  username: string;
  displayName: string | null;
  passwordHash: string | null;
  role: Role;
  status: UserStatus;
  createdAt: Date;
  updatedAt: Date;
  profileId: string;
}

interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

interface StoredProblem {
  id: string;
  slug: string;
  title: string;
  status: ProblemStatus;
  sourceSizeLimitBytes: number;
}

interface StoredTestResult {
  id: string;
  testCaseId: string;
  sequence: number;
  isPublic: boolean;
  status: SubmissionStatus;
  executionTimeMs: number | null;
  memoryUsedKb: number | null;
  input: string;
  expectedOutput: string;
  actualOutput: string | null;
  errorMessage: string | null;
}

interface StoredSubmission {
  id: string;
  userId: string;
  problemId: string;
  languageId: string;
  contestId: string | null;
  sourceCode: string;
  status: SubmissionStatus;
  source: SubmissionSource;
  mode: ExecutionMode;
  idempotencyKey: string | null;
  score: number;
  passedTests: number;
  totalTests: number;
  executionTimeMs: number | null;
  memoryUsedKb: number | null;
  errorMessage: string | null;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  testResults: StoredTestResult[];
}

function createSubmissionTestHarness() {
  let currentTimeMs = new Date('2026-11-19T05:00:00.000Z').getTime();
  const nextDate = (): Date => {
    currentTimeMs += 1000;
    return new Date(currentTimeMs);
  };

  const usersById = new Map<string, StoredUser>();
  const sessionsByTokenHash = new Map<string, StoredSession>();
  const submissionsById = new Map<string, StoredSubmission>();
  const enqueuedMessages: SubmissionQueueMessage[] = [];

  const publishedProblem: StoredProblem = {
    id: '10000000-0000-4000-8000-000000000001',
    slug: 'two-sum-indices',
    title: 'Two Sum Indices',
    status: 'PUBLISHED',
    sourceSizeLimitBytes: 65536,
  };

  const smallLimitProblem: StoredProblem = {
    id: '10000000-0000-4000-8000-000000000002',
    slug: 'tiny-buffer-problem',
    title: 'Tiny Buffer Problem',
    status: 'PUBLISHED',
    sourceSizeLimitBytes: 64,
  };

  const draftProblem: StoredProblem = {
    id: '10000000-0000-4000-8000-000000000003',
    slug: 'unpublished-draft-problem',
    title: 'Unpublished Draft Problem',
    status: 'DRAFT',
    sourceSizeLimitBytes: 65536,
  };

  const problems = [publishedProblem, smallLimitProblem, draftProblem];

  const cppLanguage: SupportedLanguageItemDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'cpp',
    name: 'C++20 (GCC 14.2.0)',
    version: '14.2.0',
    isActive: true,
  };

  const jsLanguage: SupportedLanguageItemDto = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    slug: 'javascript',
    name: 'JavaScript (Node.js 22 LTS)',
    version: '22.14.0',
    isActive: true,
  };

  const disabledLanguage: SupportedLanguageItemDto = {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    slug: 'python',
    name: 'Python 3',
    version: '3.12',
    isActive: false,
  };

  const languages = [cppLanguage, jsLanguage, disabledLanguage];

  const toSafeUserDto = (u: StoredUser): SafeUserWithProfileDto => ({
    id: u.id,
    email: u.email,
    role: u.role,
    status: u.status,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    profile: {
      id: u.profileId,
      userId: u.id,
      username: u.username,
      displayName: u.displayName,
      bio: null,
      avatarUrl: null,
      rating: 1200,
      maxRating: 1200,
      rankTitle: 'Unrated',
      solvedCount: 0,
      attemptedCount: 0,
      contestCount: 0,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    },
  });

  const userRepository: AuthUserRepositoryPort = {
    async createUserWithProfile(
      input: CreateUserWithProfileInput,
    ): Promise<SafeUserWithProfileDto> {
      const now = nextDate();
      const stored: StoredUser = {
        id: randomUUID(),
        email: input.email.trim().toLowerCase(),
        username: input.username.trim(),
        displayName: input.displayName ?? null,
        passwordHash: input.passwordHash ?? null,
        role: input.role ?? 'USER',
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
        profileId: randomUUID(),
      };
      usersById.set(stored.id, stored);
      return toSafeUserDto(stored);
    },
    async findAuthUserByEmail(email: string): Promise<AuthUserCredentialsRecord | null> {
      const normalized = email.trim().toLowerCase();
      for (const u of usersById.values()) {
        if (u.email === normalized) {
          return {
            id: u.id,
            email: u.email,
            passwordHash: u.passwordHash,
            role: u.role,
            status: u.status,
            profile: { username: u.username, displayName: u.displayName },
          };
        }
      }
      return null;
    },
    async findSafeUserById(userId: string): Promise<SafeUserWithProfileDto | null> {
      const u = usersById.get(userId);
      return u ? toSafeUserDto(u) : null;
    },
    async createSession(input: CreateSessionInput): Promise<{ id: string; expiresAt: Date }> {
      const session: StoredSession = {
        id: randomUUID(),
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        revokedAt: null,
      };
      sessionsByTokenHash.set(session.tokenHash, session);
      return { id: session.id, expiresAt: session.expiresAt };
    },
    async findActiveSessionByTokenHash(
      tokenHash: string,
      now: Date = new Date(currentTimeMs),
    ): Promise<ActiveSessionWithUserDto | null> {
      const session = sessionsByTokenHash.get(tokenHash);
      if (!session || session.revokedAt !== null || session.expiresAt <= now) {
        return null;
      }
      const user = usersById.get(session.userId);
      if (!user) {
        return null;
      }
      return {
        sessionId: session.id,
        expiresAt: session.expiresAt,
        user: toSafeUserDto(user),
      };
    },
    async revokeSessionByTokenHash(
      tokenHash: string,
      revokedAt: Date = new Date(currentTimeMs),
    ): Promise<boolean> {
      const session = sessionsByTokenHash.get(tokenHash);
      if (!session) {
        return false;
      }
      session.revokedAt = revokedAt;
      return true;
    },
  };

  const problemLookup: SubmissionProblemLookupPort = {
    async findPublishedProblemForSubmission(
      lookup,
    ): Promise<PublishedProblemSubmissionTargetDto | null> {
      const match = problems.find(
        (p) =>
          p.status === 'PUBLISHED' &&
          (lookup.problemId ? p.id === lookup.problemId : p.slug === lookup.problemSlug),
      );
      return match
        ? {
            id: match.id,
            slug: match.slug,
            title: match.title,
            sourceSizeLimitBytes: match.sourceSizeLimitBytes,
          }
        : null;
    },
    async findProblemSummaryBySlugForSubmissions(
      slug: string,
    ): Promise<ProblemSubmissionLookupSummaryDto | null> {
      const match = problems.find((p) => p.slug === slug);
      return match
        ? { id: match.id, slug: match.slug, title: match.title, status: match.status }
        : null;
    },
    async findActiveLanguageForSubmission(lookup): Promise<SupportedLanguageItemDto | null> {
      const match = languages.find(
        (l) =>
          l.isActive &&
          (lookup.languageId ? l.id === lookup.languageId : l.slug === lookup.languageSlug),
      );
      return match ?? null;
    },
  };

  const toSummary = (s: StoredSubmission): SubmissionSummaryDto => ({
    id: s.id,
    userId: s.userId,
    problemId: s.problemId,
    languageId: s.languageId,
    contestId: s.contestId,
    status: s.status,
    source: s.source,
    mode: s.mode,
    score: s.score,
    passedTests: s.passedTests,
    totalTests: s.totalTests,
    executionTimeMs: s.executionTimeMs,
    memoryUsedKb: s.memoryUsedKb,
    queuedAt: s.queuedAt,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  });

  const toContextSummary = (s: StoredSubmission): SubmissionWithContextSummaryDto => {
    const prob = problems.find((p) => p.id === s.problemId)!;
    const lang = languages.find((l) => l.id === s.languageId)!;
    return {
      ...toSummary(s),
      problem: { id: prob.id, slug: prob.slug, title: prob.title },
      language: { id: lang.id, slug: lang.slug, name: lang.name, version: lang.version },
    };
  };

  const submissionRepository: SubmissionRepositoryPort = {
    async createSubmission(
      input: CreateSubmissionInput,
    ): Promise<{ readonly submission: SubmissionSummaryDto; readonly created: boolean }> {
      const normalizedKey = input.idempotencyKey?.trim() || null;
      if (normalizedKey !== null) {
        for (const existing of submissionsById.values()) {
          if (existing.userId === input.userId && existing.idempotencyKey === normalizedKey) {
            return { submission: toSummary(existing), created: false };
          }
        }
      }

      const ts = nextDate();
      const created: StoredSubmission = {
        id: randomUUID(),
        userId: input.userId,
        problemId: input.problemId,
        languageId: input.languageId,
        contestId: input.contestId ?? null,
        sourceCode: input.sourceCode,
        status: 'QUEUED',
        source: input.source ?? 'SUBMIT',
        mode: input.mode ?? 'PRACTICE',
        idempotencyKey: normalizedKey,
        score: 0,
        passedTests: 0,
        totalTests: 0,
        executionTimeMs: null,
        memoryUsedKb: null,
        errorMessage: null,
        queuedAt: ts,
        startedAt: null,
        finishedAt: null,
        createdAt: ts,
        updatedAt: ts,
        testResults: [],
      };
      submissionsById.set(created.id, created);
      return { submission: toSummary(created), created: true };
    },

    async findSubmissionStatusForActor(
      submissionId: string,
      actor: RepositoryActor,
    ): Promise<SubmissionStatusViewDto | null> {
      const found = submissionsById.get(submissionId);
      if (!found) {
        return null;
      }
      if (found.userId !== actor.userId && actor.role !== 'ADMIN') {
        throw new RepositoryError(
          'FORBIDDEN',
          'You do not have permission to view another user’s submission.',
        );
      }
      return {
        id: found.id,
        userId: found.userId,
        problemId: found.problemId,
        languageId: found.languageId,
        source: found.source,
        mode: found.mode,
        status: found.status,
        score: found.score,
        passedTests: found.passedTests,
        totalTests: found.totalTests,
        executionTimeMs: found.executionTimeMs,
        memoryUsedKb: found.memoryUsedKb,
        errorMessage: found.errorMessage,
        queuedAt: found.queuedAt,
        startedAt: found.startedAt,
        finishedAt: found.finishedAt,
        updatedAt: found.updatedAt,
      };
    },

    async findSubmissionDetailWithContextForActor(
      submissionId: string,
      actor: RepositoryActor,
    ): Promise<SubmissionDetailWithContextForActorDto | null> {
      const found = submissionsById.get(submissionId);
      if (!found) {
        return null;
      }
      if (found.userId !== actor.userId && actor.role !== 'ADMIN') {
        throw new RepositoryError(
          'FORBIDDEN',
          'You do not have permission to view another user’s submission.',
        );
      }
      const isAdmin = actor.role === 'ADMIN';
      const sanitizedResults: SubmissionTestResultViewDto[] = found.testResults.map((tr) => {
        const canReveal = isAdmin || tr.isPublic;
        return {
          id: tr.id,
          testCaseId: tr.testCaseId,
          sequence: tr.sequence,
          isPublic: tr.isPublic,
          status: tr.status,
          executionTimeMs: tr.executionTimeMs,
          memoryUsedKb: tr.memoryUsedKb,
          input: canReveal ? tr.input : null,
          expectedOutput: canReveal ? tr.expectedOutput : null,
          actualOutput: canReveal ? tr.actualOutput : null,
          errorMessage: canReveal ? tr.errorMessage : null,
        };
      });

      return {
        ...toContextSummary(found),
        sourceCode: found.sourceCode,
        errorMessage: found.errorMessage,
        testResults: sanitizedResults,
      };
    },

    async listSubmissionsWithContextForUser(
      userId: string,
      filter?: UserSubmissionHistoryFilter,
      paginationInput?: PaginationInput,
    ): Promise<PaginatedResult<SubmissionWithContextSummaryDto>> {
      const pagination = normalizePagination(paginationInput);
      const filtered = Array.from(submissionsById.values())
        .filter((s) => s.userId === userId && s.source === 'SUBMIT')
        .filter((s) => (filter?.problemId ? s.problemId === filter.problemId : true))
        .filter((s) => (filter?.languageId ? s.languageId === filter.languageId : true))
        .filter((s) => (filter?.status ? s.status === filter.status : true))
        .filter((s) => (filter?.mode ? s.mode === filter.mode : true))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      const pageItems = filtered
        .slice(pagination.skip, pagination.skip + pagination.take)
        .map(toContextSummary);

      return {
        items: pageItems,
        meta: buildPaginationMeta(pagination, filtered.length),
      };
    },

    async listSubmissionsWithContextForProblem(
      problemId: string,
      actor: RepositoryActor,
      filter?: ProblemSubmissionHistoryFilter,
      paginationInput?: PaginationInput,
    ): Promise<PaginatedResult<SubmissionWithContextSummaryDto>> {
      const pagination = normalizePagination(paginationInput);
      const scopedUserId = actor.role === 'ADMIN' ? filter?.userId : actor.userId;

      const filtered = Array.from(submissionsById.values())
        .filter((s) => s.problemId === problemId && s.source === 'SUBMIT')
        .filter((s) => (scopedUserId !== undefined ? s.userId === scopedUserId : true))
        .filter((s) => (filter?.languageId ? s.languageId === filter.languageId : true))
        .filter((s) => (filter?.status ? s.status === filter.status : true))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      const pageItems = filtered
        .slice(pagination.skip, pagination.skip + pagination.take)
        .map(toContextSummary);

      return {
        items: pageItems,
        meta: buildPaginationMeta(pagination, filtered.length),
      };
    },

    async transitionSubmissionStatus(
      submissionId: string,
      targetStatus: SubmissionStatus,
      options?: TransitionSubmissionStatusOptions,
    ): Promise<SubmissionSummaryDto> {
      const found = submissionsById.get(submissionId);
      if (!found) {
        throw new RepositoryError('NOT_FOUND', `Submission not found: ${submissionId}`);
      }
      assertValidSubmissionStateTransition(found.status, targetStatus);
      const now = options?.now ?? nextDate();
      found.status = targetStatus;
      if (targetStatus === 'RUNNING' && found.startedAt === null) {
        found.startedAt = now;
      }
      if (isTerminalSubmissionStatus(targetStatus)) {
        found.finishedAt = now;
      }
      if (options?.errorMessage !== undefined) {
        found.errorMessage = options.errorMessage;
      }
      found.updatedAt = now;
      return toSummary(found);
    },

    async cancelSubmissionForActor(
      submissionId: string,
      actor: RepositoryActor,
      now: Date = nextDate(),
    ): Promise<SubmissionSummaryDto | null> {
      const found = submissionsById.get(submissionId);
      if (!found) {
        return null;
      }
      if (found.userId !== actor.userId && actor.role !== 'ADMIN') {
        throw new RepositoryError(
          'FORBIDDEN',
          'You do not have permission to cancel another user’s submission.',
        );
      }
      assertValidSubmissionStateTransition(found.status, 'CANCELLED');
      found.status = 'CANCELLED';
      found.finishedAt = now;
      found.updatedAt = now;
      return toSummary(found);
    },
  };

  const queuePort: SubmissionQueuePort = {
    async enqueue(message: SubmissionQueueMessage) {
      enqueuedMessages.push(message);
      return { enqueued: false, adapter: 'test-noop-phase6' };
    },
  };

  return {
    userRepository,
    problemLookup,
    submissionRepository,
    queuePort,
    usersById,
    submissionsById,
    enqueuedMessages,
    publishedProblem,
    smallLimitProblem,
    draftProblem,
    cppLanguage,
    jsLanguage,
    disabledLanguage,
  };
}

async function registerUserAndGetCookie(
  app: ReturnType<typeof createApp>,
  email: string,
  username: string,
): Promise<{ userId: string; cookieHeader: string }> {
  const res = await app.request('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      username,
      password: 'strong-password-1234',
    }),
  });
  expect(res.status).toBe(201);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const token = extractSessionTokenFromCookieHeader(setCookie, 'devarena_session');
  expect(token).toBeTruthy();
  const body = (await res.json()) as { user: { id: string } };
  return { userId: body.user.id, cookieHeader: `devarena_session=${token}` };
}

describe('Phase 6 Submission API & Lifecycle', () => {
  it('creates QUEUED submissions by slug or UUID and deduplicates idempotency keys', async () => {
    const harness = createSubmissionTestHarness();
    const app = createApp({
      userRepository: harness.userRepository,
      submissionRepository: harness.submissionRepository,
      submissionProblemLookup: harness.problemLookup,
      submissionQueue: harness.queuePort,
    });

    const { cookieHeader } = await registerUserAndGetCookie(
      app,
      'alice@example.com',
      'alice_coder',
    );

    // 1. Valid creation by problemSlug + languageSlug with Idempotency-Key
    const firstRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'sub-key-001',
      },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '#include <iostream>\nint main() { return 0; }\n',
      }),
    });
    expect(firstRes.status).toBe(202);
    const firstBody = (await firstRes.json()) as {
      submission: {
        id: string;
        status: string;
        source: string;
        problem: { slug: string };
        language: { slug: string };
        startedAt: string | null;
        finishedAt: string | null;
      };
      created: boolean;
    };
    expect(firstBody.created).toBe(true);
    expect(firstBody.submission.status).toBe('QUEUED');
    expect(firstBody.submission.source).toBe('SUBMIT');
    expect(firstBody.submission.problem.slug).toBe('two-sum-indices');
    expect(firstBody.submission.language.slug).toBe('cpp');
    expect(firstBody.submission.startedAt).toBeNull();
    expect(firstBody.submission.finishedAt).toBeNull();
    expect(harness.enqueuedMessages).toHaveLength(1);

    // 2. Duplicate Idempotency-Key returns same submission with created: false and no duplicate enqueue
    const replayRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'sub-key-001',
      },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '#include <iostream>\nint main() { return 0; }\n',
      }),
    });
    expect(replayRes.status).toBe(202);
    const replayBody = (await replayRes.json()) as {
      submission: { id: string };
      created: boolean;
    };
    expect(replayBody.created).toBe(false);
    expect(replayBody.submission.id).toBe(firstBody.submission.id);
    expect(harness.enqueuedMessages).toHaveLength(1);

    // 3. Valid creation by problemId + languageId
    const byIdRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        problemId: harness.publishedProblem.id,
        languageId: harness.jsLanguage.id,
        sourceCode: 'console.log("1 2");\n',
      }),
    });
    expect(byIdRes.status).toBe(202);
    const byIdBody = (await byIdRes.json()) as {
      submission: { status: string; language: { slug: string } };
    };
    expect(byIdBody.submission.status).toBe('QUEUED');
    expect(byIdBody.submission.language.slug).toBe('javascript');
  });

  it('rejects unauth, ambiguous XOR, empty/oversized code, disabled lang, and drafts', async () => {
    const harness = createSubmissionTestHarness();
    const app = createApp({
      userRepository: harness.userRepository,
      submissionRepository: harness.submissionRepository,
      submissionProblemLookup: harness.problemLookup,
      submissionQueue: harness.queuePort,
    });

    // Unauthenticated -> 401
    const unauthRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: 'int main() {}',
      }),
    });
    expect(unauthRes.status).toBe(401);

    const { cookieHeader } = await registerUserAndGetCookie(app, 'bob@example.com', 'bob_coder');

    // Both problemId and problemSlug supplied -> 400 VALIDATION_ERROR
    const bothProblemRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemId: harness.publishedProblem.id,
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: 'int main() {}',
      }),
    });
    expect(bothProblemRes.status).toBe(400);

    // Neither languageId nor languageSlug supplied -> 400 VALIDATION_ERROR
    const missingLangRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        sourceCode: 'int main() {}',
      }),
    });
    expect(missingLangRes.status).toBe(400);

    // Whitespace-only source code -> 400 VALIDATION_ERROR
    const emptyCodeRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '   \n\t  ',
      }),
    });
    expect(emptyCodeRes.status).toBe(400);

    // Exceeds problem.sourceSizeLimitBytes (64 bytes on tiny-buffer-problem) -> 400 VALIDATION_ERROR
    const oversizedRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'tiny-buffer-problem',
        languageSlug: 'cpp',
        sourceCode: 'a'.repeat(120),
      }),
    });
    expect(oversizedRes.status).toBe(400);

    // Disabled / unsupported language -> 400 VALIDATION_ERROR
    const disabledLangRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'python',
        sourceCode: 'print(1)',
      }),
    });
    expect(disabledLangRes.status).toBe(400);

    // Draft / non-existent problem -> 404 NOT_FOUND
    const draftRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'unpublished-draft-problem',
        languageSlug: 'cpp',
        sourceCode: 'int main() {}',
      }),
    });
    expect(draftRes.status).toBe(404);
  });

  it('enforces ownership/admin checks, masks hidden tests, and supports light polling', async () => {
    const harness = createSubmissionTestHarness();
    const app = createApp({
      userRepository: harness.userRepository,
      submissionRepository: harness.submissionRepository,
      submissionProblemLookup: harness.problemLookup,
      submissionQueue: harness.queuePort,
    });

    const alice = await registerUserAndGetCookie(app, 'owner@example.com', 'owner_user');
    const bob = await registerUserAndGetCookie(app, 'other@example.com', 'other_user');
    const admin = await registerUserAndGetCookie(app, 'admin@example.com', 'admin_user');
    harness.usersById.get(admin.userId)!.role = 'ADMIN';

    const createRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '// PRIVATE_ALICE_SOURCE_CODE\nint main() { return 0; }\n',
      }),
    });
    const created = (await createRes.json()) as { submission: { id: string } };
    const subId = created.submission.id;

    // 1. Lightweight /status polling while QUEUED omits sourceCode and result fields
    const queuedStatusRes = await app.request(`/api/v1/submissions/${subId}/status`, {
      headers: { Cookie: alice.cookieHeader },
    });
    expect(queuedStatusRes.status).toBe(200);
    const queuedStatusRaw = await queuedStatusRes.text();
    expect(queuedStatusRaw).not.toContain('PRIVATE_ALICE_SOURCE_CODE');
    const queuedStatus = JSON.parse(queuedStatusRaw) as Record<string, unknown>;
    expect(queuedStatus.status).toBe('QUEUED');
    expect(queuedStatus.isTerminal).toBe(false);
    expect(queuedStatus.passedTests).toBeUndefined();
    expect(queuedStatus.executionTimeMs).toBeUndefined();

    // 2. Another normal user (Bob) is blocked with 403 FORBIDDEN on both detail and status
    const bobDetailRes = await app.request(`/api/v1/submissions/${subId}`, {
      headers: { Cookie: bob.cookieHeader },
    });
    expect(bobDetailRes.status).toBe(403);
    const bobDetailText = await bobDetailRes.text();
    expect(bobDetailText).not.toContain('PRIVATE_ALICE_SOURCE_CODE');

    const bobStatusRes = await app.request(`/api/v1/submissions/${subId}/status`, {
      headers: { Cookie: bob.cookieHeader },
    });
    expect(bobStatusRes.status).toBe(403);

    // 3. Simulate a hidden test result and INTERNAL_ERROR on the stored submission to verify masking
    const stored = harness.submissionsById.get(subId)!;
    stored.status = 'INTERNAL_ERROR';
    stored.errorMessage = 'Sandbox cgroup error at /sys/fs/cgroup/devarena';
    stored.testResults = [
      {
        id: randomUUID(),
        testCaseId: randomUUID(),
        sequence: 1,
        isPublic: true,
        status: 'ACCEPTED',
        executionTimeMs: 12,
        memoryUsedKb: 2048,
        input: 'PUBLIC_IN',
        expectedOutput: 'PUBLIC_OUT',
        actualOutput: 'PUBLIC_OUT',
        errorMessage: null,
      },
      {
        id: randomUUID(),
        testCaseId: randomUUID(),
        sequence: 2,
        isPublic: false,
        status: 'WRONG_ANSWER',
        executionTimeMs: 15,
        memoryUsedKb: 2048,
        input: 'SECRET_HIDDEN_IN',
        expectedOutput: 'SECRET_HIDDEN_OUT',
        actualOutput: 'SECRET_ACTUAL_OUT',
        errorMessage: 'SECRET_ERR',
      },
    ];

    // Owner sees own source code and public test details, NEVER hidden test details or internal error stack
    const ownerDetailRes = await app.request(`/api/v1/submissions/${subId}`, {
      headers: { Cookie: alice.cookieHeader },
    });
    expect(ownerDetailRes.status).toBe(200);
    const ownerDetailText = await ownerDetailRes.text();
    expect(ownerDetailText).toContain('PRIVATE_ALICE_SOURCE_CODE');
    expect(ownerDetailText).toContain('PUBLIC_IN');
    expect(ownerDetailText).not.toContain('SECRET_HIDDEN_IN');
    expect(ownerDetailText).not.toContain('SECRET_HIDDEN_OUT');
    expect(ownerDetailText).not.toContain('/sys/fs/cgroup/devarena');

    // Admin can inspect submission details
    const adminDetailRes = await app.request(`/api/v1/submissions/${subId}`, {
      headers: { Cookie: admin.cookieHeader },
    });
    expect(adminDetailRes.status).toBe(200);
  });

  it('paginates history, isolates RUN from SUBMIT, guards transitions, and rate limits', async () => {
    const harness = createSubmissionTestHarness();
    const app = createApp({
      userRepository: harness.userRepository,
      submissionRepository: harness.submissionRepository,
      submissionProblemLookup: harness.problemLookup,
      submissionQueue: harness.queuePort,
      submitRateLimitMax: 3,
      runRateLimitMax: 2,
    });

    const alice = await registerUserAndGetCookie(app, 'hist@example.com', 'hist_user');
    const bob = await registerUserAndGetCookie(app, 'hist2@example.com', 'hist_user_2');
    const admin = await registerUserAndGetCookie(app, 'histadmin@example.com', 'hist_admin');
    harness.usersById.get(admin.userId)!.role = 'ADMIN';

    // Alice creates 2 SUBMITs and 1 RUN
    for (let i = 0; i < 2; i++) {
      const res = await app.request('/api/v1/submissions', {
        method: 'POST',
        headers: { Cookie: alice.cookieHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemSlug: 'two-sum-indices',
          languageSlug: i === 0 ? 'cpp' : 'javascript',
          sourceCode: `// submission ${i}`,
        }),
      });
      expect(res.status).toBe(202);
    }

    const runRes = await app.request('/api/v1/runs', {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '// sample run only',
      }),
    });
    expect(runRes.status).toBe(202);
    const runBody = (await runRes.json()) as {
      run: { id: string; source: string; status: string };
    };
    expect(runBody.run.source).toBe('RUN');
    expect(runBody.run.status).toBe('QUEUED');

    // Bob creates 1 SUBMIT on same problem
    const bobSub = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: bob.cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '// bob submission',
      }),
    });
    expect(bobSub.status).toBe(202);

    // User history excludes RUN records and paginates properly
    const histRes = await app.request(
      '/api/v1/users/me/submissions?problemSlug=two-sum-indices&page=1&pageSize=1',
      { headers: { Cookie: alice.cookieHeader } },
    );
    expect(histRes.status).toBe(200);
    const histBody = (await histRes.json()) as {
      items: Array<{ source: string; language: { slug: string } }>;
      meta: { totalItems: number; totalPages: number };
    };
    expect(histBody.meta.totalItems).toBe(2);
    expect(histBody.meta.totalPages).toBe(2);
    expect(histBody.items).toHaveLength(1);
    expect(histBody.items[0]?.source).toBe('SUBMIT');

    // Problem-scoped history: Alice sees only her own 2 SUBMITs; scope=all is 403 for non-admin
    const probMineRes = await app.request('/api/v1/problems/two-sum-indices/submissions', {
      headers: { Cookie: alice.cookieHeader },
    });
    expect(probMineRes.status).toBe(200);
    const probMineBody = (await probMineRes.json()) as { meta: { totalItems: number } };
    expect(probMineBody.meta.totalItems).toBe(2);

    const probAllForbidden = await app.request(
      '/api/v1/problems/two-sum-indices/submissions?scope=all',
      { headers: { Cookie: alice.cookieHeader } },
    );
    expect(probAllForbidden.status).toBe(403);

    // Admin can view scope=all (Alice's 2 + Bob's 1 = 3 SUBMITs; RUN excluded)
    const probAllAdmin = await app.request(
      '/api/v1/problems/two-sum-indices/submissions?scope=all',
      { headers: { Cookie: admin.cookieHeader } },
    );
    expect(probAllAdmin.status).toBe(200);
    const probAllAdminBody = (await probAllAdmin.json()) as { meta: { totalItems: number } };
    expect(probAllAdminBody.meta.totalItems).toBe(3);

    // Invalid status transition rejected (QUEUED -> ACCEPTED is invalid; must go through RUNNING)
    await expect(
      harness.submissionRepository.transitionSubmissionStatus(runBody.run.id, 'ACCEPTED'),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    // Valid status transition (QUEUED -> CANCELLED) records finishedAt
    const cancelled = await harness.submissionRepository.transitionSubmissionStatus(
      runBody.run.id,
      'CANCELLED',
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.finishedAt).not.toBeNull();

    // Terminal -> RUNNING is rejected
    await expect(
      harness.submissionRepository.transitionSubmissionStatus(runBody.run.id, 'RUNNING'),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    // Rate limiting: Alice already made 2 submits; 3rd succeeds, 4th returns 429 RATE_LIMITED
    const thirdSubmit = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '// 3rd submit',
      }),
    });
    expect(thirdSubmit.status).toBe(202);

    const fourthSubmit = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: '// 4th submit rate limited',
      }),
    });
    expect(fourthSubmit.status).toBe(429);
  });

  it('supports owner cancellation of QUEUED submissions, blocks non-owner cancel, and handles queue outage with 503', async () => {
    const harness = createSubmissionTestHarness();
    const app = createApp({
      userRepository: harness.userRepository,
      submissionRepository: harness.submissionRepository,
      submissionProblemLookup: harness.problemLookup,
      submissionQueue: harness.queuePort,
    });

    const alice = await registerUserAndGetCookie(app, 'cancel1@example.com', 'cancel_user_1');
    const bob = await registerUserAndGetCookie(app, 'cancel2@example.com', 'cancel_user_2');

    const createRes = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: 'int main() { return 0; }',
      }),
    });
    const created = (await createRes.json()) as { submission: { id: string } };

    // Non-owner cannot cancel
    const bobCancel = await app.request(`/api/v1/submissions/${created.submission.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: bob.cookieHeader },
    });
    expect(bobCancel.status).toBe(403);

    // Owner cancels QUEUED submission -> 200 CANCELLED
    const aliceCancel = await app.request(`/api/v1/submissions/${created.submission.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader },
    });
    expect(aliceCancel.status).toBe(200);
    const cancelledBody = (await aliceCancel.json()) as { submission: { status: string } };
    expect(cancelledBody.submission.status).toBe('CANCELLED');

    // Re-cancelling terminal submission -> 409 CONFLICT
    const repeatCancel = await app.request(`/api/v1/submissions/${created.submission.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader },
    });
    expect(repeatCancel.status).toBe(409);

    // Queue unavailable returns 503 JUDGE_UNAVAILABLE without leaking internals
    const failingQueueApp = createApp({
      userRepository: harness.userRepository,
      submissionRepository: harness.submissionRepository,
      submissionProblemLookup: harness.problemLookup,
      submissionQueue: {
        async enqueue() {
          throw new Error('SQS endpoint https://internal.sqs.local unreachable');
        },
      },
    });
    const outageRes = await failingQueueApp.request('/api/v1/submissions', {
      method: 'POST',
      headers: { Cookie: alice.cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemSlug: 'two-sum-indices',
        languageSlug: 'cpp',
        sourceCode: 'int main() { return 0; }',
      }),
    });
    expect(outageRes.status).toBe(503);
    const outageText = await outageRes.text();
    expect(outageText).toContain('JUDGE_UNAVAILABLE');
    expect(outageText).not.toContain('internal.sqs.local');
  });
});
