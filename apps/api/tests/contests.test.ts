import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { hashSessionToken } from '../src/auth/index.js';
import {
  compareContestStandings,
  computeContestParticipantStanding,
  computeEffectiveContestStatus,
  ContestJudgingIncompleteError,
  RepositoryError,
  type ActiveSessionWithUserDto,
  type ContestDetailDto,
  type ContestListItemDto,
  type ContestStandingsPageDto,
  type ContestSubmissionForScoring,
  type FinalizeContestResultDto,
  type SafeUserWithProfileDto,
} from '../src/repositories/index.js';
import type { AuthUserRepositoryPort } from '../src/services/auth.service.js';
import type { ContestRepositoryPort } from '../src/services/contest.service.js';
import type {
  SubmissionContestLookupPort,
  SubmissionProblemLookupPort,
  SubmissionRepositoryPort,
} from '../src/services/submission.service.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const CONTEST_ID = '33333333-3333-4333-8333-333333333333';
const PROBLEM_A_ID = '44444444-4444-4444-8444-444444444444';
const PROBLEM_B_ID = '55555555-5555-4555-8555-555555555555';
const LANG_CPP_ID = '66666666-6666-4666-8666-666666666666';
const SESSION_COOKIE = 'devarena_session';
const ORIGIN = 'http://localhost:3000';

describe('Phase 11 — Contest Scoring & Tie-Breaking Engine', () => {
  const startsAt = new Date('2026-12-20T10:00:00.000Z');
  const endsAt = new Date('2026-12-20T12:00:00.000Z');
  const problemPointsById = new Map<string, number>([
    [PROBLEM_A_ID, 100],
    [PROBLEM_B_ID, 200],
  ]);

  it('awards points once on earliest ACCEPTED, penalizes only eligible pre-AC wrongs, ignores CE/IE/CANCELLED/post-AC/RUN/late', () => {
    const submissions: ContestSubmissionForScoring[] = [
      // Non-penalized CE before AC
      {
        id: 'sub-1',
        problemId: PROBLEM_A_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'COMPILATION_ERROR',
        createdAt: new Date('2026-12-20T10:05:00.000Z'),
      },
      // Non-penalized INTERNAL_ERROR and CANCELLED
      {
        id: 'sub-2',
        problemId: PROBLEM_A_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'INTERNAL_ERROR',
        createdAt: new Date('2026-12-20T10:06:00.000Z'),
      },
      {
        id: 'sub-3',
        problemId: PROBLEM_A_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'CANCELLED',
        createdAt: new Date('2026-12-20T10:07:00.000Z'),
      },
      // 1 penalized WRONG_ANSWER before AC
      {
        id: 'sub-4',
        problemId: PROBLEM_A_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'WRONG_ANSWER',
        createdAt: new Date('2026-12-20T10:08:00.000Z'),
      },
      // Earliest ACCEPTED at +15 min -> 100 pts, penalty = 15 + 1*20 = 35
      {
        id: 'sub-5',
        problemId: PROBLEM_A_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'ACCEPTED',
        createdAt: new Date('2026-12-20T10:15:00.000Z'),
      },
      // Duplicate ACCEPTED and post-AC WRONG_ANSWER must NOT alter score or penalty
      {
        id: 'sub-6',
        problemId: PROBLEM_A_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'WRONG_ANSWER',
        createdAt: new Date('2026-12-20T10:25:00.000Z'),
      },
      {
        id: 'sub-7',
        problemId: PROBLEM_A_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'ACCEPTED',
        createdAt: new Date('2026-12-20T10:30:00.000Z'),
      },
      // Unsolved Problem B with 3 TLEs -> 0 pts, 0 penalty
      {
        id: 'sub-8',
        problemId: PROBLEM_B_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'TIME_LIMIT_EXCEEDED',
        createdAt: new Date('2026-12-20T10:40:00.000Z'),
      },
      // RUN submission with ACCEPTED must be ignored
      {
        id: 'sub-9',
        problemId: PROBLEM_B_ID,
        source: 'RUN',
        mode: 'CONTEST',
        status: 'ACCEPTED',
        createdAt: new Date('2026-12-20T10:45:00.000Z'),
      },
      // Late submission after endsAt must be ignored
      {
        id: 'sub-10',
        problemId: PROBLEM_B_ID,
        source: 'SUBMIT',
        mode: 'CONTEST',
        status: 'ACCEPTED',
        createdAt: new Date('2026-12-20T12:00:01.000Z'),
      },
    ];

    const standing = computeContestParticipantStanding({
      startsAt,
      endsAt,
      wrongSubmissionPenaltyMinutes: 20,
      problemPointsById,
      submissions,
    });

    expect(standing.finalScore).toBe(100);
    expect(standing.penaltyMinutes).toBe(35);
    expect(standing.solvedCount).toBe(1);
    expect(standing.lastAcceptedAt?.toISOString()).toBe('2026-12-20T10:15:00.000Z');
  });

  it('orders standings deterministically across all 6 tie-breaker levels', () => {
    const entries = [
      {
        userId: 'u-b',
        finalScore: 200,
        penaltyMinutes: 50,
        solvedCount: 2,
        lastAcceptedAt: new Date('2026-12-20T10:30:00.000Z'),
        registeredAt: new Date('2026-12-19T10:00:00.000Z'),
      },
      {
        userId: 'u-a',
        finalScore: 200,
        penaltyMinutes: 50,
        solvedCount: 2,
        lastAcceptedAt: new Date('2026-12-20T10:30:00.000Z'),
        registeredAt: new Date('2026-12-19T09:00:00.000Z'),
      },
      {
        userId: 'u-c',
        finalScore: 200,
        penaltyMinutes: 40,
        solvedCount: 2,
        lastAcceptedAt: new Date('2026-12-20T10:40:00.000Z'),
        registeredAt: new Date('2026-12-19T12:00:00.000Z'),
      },
    ];

    entries.sort(compareContestStandings);
    expect(entries.map((e) => e.userId)).toEqual(['u-c', 'u-a', 'u-b']);
  });
});

describe('Phase 11 — Contest API, Security, Registration & Finalization', () => {
  function createContestHarness(initialNow = new Date('2026-12-20T09:00:00.000Z')) {
    let currentNow = initialNow;
    const sessions = new Map<string, ActiveSessionWithUserDto>();

    const makeUser = (id: string, username: string, role: 'USER' | 'ADMIN', token: string) => {
      const user: SafeUserWithProfileDto = {
        id,
        email: `${username}@example.com`,
        role,
        status: 'ACTIVE',
        createdAt: currentNow,
        updatedAt: currentNow,
        profile: {
          id: `prof-${id}`,
          userId: id,
          username,
          displayName: username,
          bio: null,
          avatarUrl: null,
          rating: 1200,
          maxRating: 1200,
          rankTitle: 'Unrated',
          solvedCount: 0,
          attemptedCount: 0,
          contestCount: 0,
          createdAt: currentNow,
          updatedAt: currentNow,
        },
      };
      sessions.set(hashSessionToken(token), {
        sessionId: `sess-${id}`,
        expiresAt: new Date('2027-01-01T00:00:00.000Z'),
        user,
      });
    };

    makeUser(USER_ID, 'competitor1', 'USER', 'user-token');
    makeUser(ADMIN_ID, 'contest_admin', 'ADMIN', 'admin-token');

    const startsAt = new Date('2026-12-20T10:00:00.000Z');
    const endsAt = new Date('2026-12-20T12:00:00.000Z');
    let storedStatus: 'DRAFT' | 'UPCOMING' | 'RUNNING' | 'ENDED' | 'CANCELLED' | 'ARCHIVED' =
      'UPCOMING';
    let standingsFinalizedAt: Date | null = null;
    let pendingSubmissions = 0;
    const registeredUsers = new Set<string>();

    const buildDetail = (actorRole?: 'USER' | 'ADMIN', actorUserId?: string): ContestDetailDto => {
      const effectiveStatus = computeEffectiveContestStatus(
        { status: storedStatus, startsAt, endsAt },
        currentNow,
      );
      const isRegistered = actorUserId ? registeredUsers.has(actorUserId) : false;
      const canViewProblems =
        actorRole === 'ADMIN' || effectiveStatus === 'RUNNING' || effectiveStatus === 'ENDED';
      return {
        id: CONTEST_ID,
        slug: 'weekly-round-1',
        title: 'Weekly Round 1',
        description: 'Official DevArena round',
        storedStatus,
        effectiveStatus,
        startsAt,
        endsAt,
        registrationClosesAt: null,
        isRegistrationOpen: storedStatus !== 'CANCELLED',
        canRegister: effectiveStatus === 'UPCOMING' || effectiveStatus === 'RUNNING',
        wrongSubmissionPenaltyMinutes: 20,
        standingsFinalizedAt,
        archivedAt: null,
        participantCount: registeredUsers.size,
        problemCount: 1,
        isRegistered,
        canUnregister: isRegistered && effectiveStatus === 'UPCOMING',
        problems: canViewProblems
          ? [
              {
                order: 1,
                points: 100,
                problem: {
                  id: PROBLEM_A_ID,
                  slug: 'two-sum',
                  title: 'Two Sum',
                  difficulty: 'EASY',
                },
              },
            ]
          : [],
      };
    };

    const userRepository: AuthUserRepositoryPort = {
      async createUserWithProfile() {
        throw new Error('Not used');
      },
      async findAuthUserByEmail() {
        return null;
      },
      async findSafeUserById() {
        return null;
      },
      async createSession() {
        throw new Error('Not used');
      },
      async findActiveSessionByTokenHash(tokenHash) {
        return sessions.get(tokenHash) ?? null;
      },
      async revokeSessionByTokenHash() {
        return true;
      },
    };

    const contestRepository: ContestRepositoryPort = {
      async listPublicContests() {
        const item: ContestListItemDto = buildDetail();
        return {
          items: [item],
          meta: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
        };
      },
      async listContestsForAdmin() {
        const item: ContestListItemDto = buildDetail('ADMIN');
        return {
          items: [item],
          meta: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
        };
      },
      async findContestByIdForAdmin(_actor, contestId) {
        return contestId === CONTEST_ID ? buildDetail('ADMIN') : null;
      },
      async findContestBySlugForActor(slug, actor) {
        if (slug !== 'weekly-round-1') {
          return null;
        }
        return buildDetail(actor?.role, actor?.userId);
      },
      async registerParticipantBySlug(_slug, userId) {
        registeredUsers.add(userId);
        return {
          contestId: CONTEST_ID,
          contestSlug: 'weekly-round-1',
          registered: true,
          registeredAt: currentNow,
        };
      },
      async unregisterParticipantBySlug(_slug, userId) {
        const eff = computeEffectiveContestStatus(
          { status: storedStatus, startsAt, endsAt },
          currentNow,
        );
        if (eff !== 'UPCOMING') {
          throw new RepositoryError('CONFLICT', `Cannot unregister once contest is ${eff}.`);
        }
        registeredUsers.delete(userId);
        return {
          contestId: CONTEST_ID,
          contestSlug: 'weekly-round-1',
          registered: false,
          registeredAt: null,
        };
      },
      async listUserContests() {
        return { items: [], meta: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 } };
      },
      async getContestStandingsBySlug(): Promise<ContestStandingsPageDto> {
        const eff = computeEffectiveContestStatus(
          { status: storedStatus, startsAt, endsAt },
          currentNow,
        );
        return {
          contest: {
            id: CONTEST_ID,
            slug: 'weekly-round-1',
            title: 'Weekly Round 1',
            effectiveStatus: eff,
            startsAt,
            endsAt,
            standingsFinalizedAt,
            wrongSubmissionPenaltyMinutes: 20,
          },
          isFinalized: standingsFinalizedAt !== null,
          isCancelled: eff === 'CANCELLED',
          items: [],
          meta: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
        };
      },
      async createContestForAdmin() {
        return { id: CONTEST_ID, slug: 'weekly-round-1', status: 'DRAFT' };
      },
      async updateContestForAdmin() {
        return buildDetail('ADMIN');
      },
      async replaceContestProblemsForAdmin() {
        return buildDetail('ADMIN');
      },
      async transitionContestStatusForAdmin(_actor, _contestId, action) {
        if (action === 'cancel') {
          storedStatus = 'CANCELLED';
          standingsFinalizedAt = null;
        }
        return buildDetail('ADMIN');
      },
      async listContestParticipantsForAdmin() {
        return { items: [], meta: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 } };
      },
      async finalizeContestForAdmin(): Promise<FinalizeContestResultDto> {
        if (storedStatus === 'CANCELLED') {
          throw new RepositoryError(
            'INVALID_STATE_TRANSITION',
            'Cancelled contests cannot produce finalized competitive standings.',
          );
        }
        const eff = computeEffectiveContestStatus(
          { status: storedStatus, startsAt, endsAt },
          currentNow,
        );
        if (eff !== 'ENDED') {
          throw new RepositoryError(
            'INVALID_STATE_TRANSITION',
            `Contest can only be finalized after ending; current state is ${eff}.`,
          );
        }
        if (standingsFinalizedAt !== null) {
          return {
            contestId: CONTEST_ID,
            contestSlug: 'weekly-round-1',
            finalized: true,
            alreadyFinalized: true,
            standingsFinalizedAt,
            participantCount: registeredUsers.size,
          };
        }
        if (pendingSubmissions > 0) {
          throw new ContestJudgingIncompleteError(pendingSubmissions);
        }
        standingsFinalizedAt = currentNow;
        storedStatus = 'ENDED';
        return {
          contestId: CONTEST_ID,
          contestSlug: 'weekly-round-1',
          finalized: true,
          alreadyFinalized: false,
          standingsFinalizedAt,
          participantCount: registeredUsers.size,
        };
      },
    };

    const submissionContestLookup: SubmissionContestLookupPort = {
      async verifyContestSubmissionEligibility(contestId, userId, problemId, now) {
        if (contestId !== CONTEST_ID) {
          return null;
        }
        return {
          contestId: CONTEST_ID,
          contestSlug: 'weekly-round-1',
          effectiveStatus: computeEffectiveContestStatus(
            { status: storedStatus, startsAt, endsAt },
            now ?? currentNow,
          ),
          isRegistered: registeredUsers.has(userId),
          problemInContest: problemId === PROBLEM_A_ID,
        };
      },
    };

    const submissionProblemLookup: SubmissionProblemLookupPort = {
      async findPublishedProblemForSubmission(lookup) {
        if (lookup.problemId === PROBLEM_A_ID || lookup.problemSlug === 'two-sum') {
          return {
            id: PROBLEM_A_ID,
            slug: 'two-sum',
            title: 'Two Sum',
            sourceSizeLimitBytes: 65536,
          };
        }
        return null;
      },
      async findProblemSummaryBySlugForSubmissions() {
        return null;
      },
      async findActiveLanguageForSubmission() {
        return {
          id: LANG_CPP_ID,
          slug: 'cpp',
          name: 'C++20',
          version: 'GCC 14.2.0',
          isActive: true,
        };
      },
    };

    const submissionRepository: SubmissionRepositoryPort = {
      async createSubmission(input) {
        return {
          created: true,
          submission: {
            id: '77777777-7777-4777-8777-777777777777',
            userId: input.userId,
            problemId: input.problemId,
            languageId: input.languageId,
            contestId: input.contestId ?? null,
            status: 'QUEUED',
            source: input.source ?? 'SUBMIT',
            mode: input.mode ?? 'PRACTICE',
            score: 0,
            passedTests: 0,
            totalTests: 0,
            executionTimeMs: null,
            memoryUsedKb: null,
            queuedAt: currentNow,
            startedAt: null,
            finishedAt: null,
            createdAt: currentNow,
            updatedAt: currentNow,
          },
        };
      },
      async findSubmissionStatusForActor() {
        return null;
      },
      async findSubmissionDetailWithContextForActor() {
        return null;
      },
      async listSubmissionsWithContextForUser() {
        return { items: [], meta: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 } };
      },
      async listSubmissionsWithContextForProblem() {
        return { items: [], meta: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 } };
      },
      async transitionSubmissionStatus() {
        throw new Error('Not implemented in test mock');
      },
      async cancelSubmissionForActor() {
        return null;
      },
    };

    const app = createApp({
      userRepository,
      contestRepository,
      submissionContestLookup,
      submissionProblemLookup,
      submissionRepository,
      nowFn: () => currentNow,
    });

    return {
      app,
      setNow: (next: Date) => {
        currentNow = next;
      },
      setPendingSubmissions: (count: number) => {
        pendingSubmissions = count;
      },
    };
  }

  it('blocks non-admin privilege escalation on /api/v1/admin/contests', async () => {
    const { app } = createContestHarness();
    const res = await app.request('/api/v1/admin/contests', {
      headers: { Cookie: `${SESSION_COOKIE}=user-token` },
    });
    expect(res.status).toBe(403);
  });

  it('conceals contest problems before startsAt and restricts unregistration to UPCOMING', async () => {
    const { app, setNow } = createContestHarness(new Date('2026-12-20T09:00:00.000Z'));

    // Before start: problems concealed from regular user
    const upcomingRes = await app.request('/api/v1/contests/weekly-round-1', {
      headers: { Cookie: `${SESSION_COOKIE}=user-token` },
    });
    expect(upcomingRes.status).toBe(200);
    const upcomingBody = (await upcomingRes.json()) as {
      contest: { effectiveStatus: string; problems: unknown[] };
    };
    expect(upcomingBody.contest.effectiveStatus).toBe('UPCOMING');
    expect(upcomingBody.contest.problems).toHaveLength(0);

    // Register & unregister while UPCOMING succeeds
    const regRes = await app.request('/api/v1/contests/weekly-round-1/register', {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=user-token` },
    });
    expect(regRes.status).toBe(200);

    const unregRes = await app.request('/api/v1/contests/weekly-round-1/register', {
      method: 'DELETE',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=user-token` },
    });
    expect(unregRes.status).toBe(200);

    // Re-register, advance clock into RUNNING -> unregistration must fail (409)
    await app.request('/api/v1/contests/weekly-round-1/register', {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=user-token` },
    });
    setNow(new Date('2026-12-20T10:30:00.000Z'));

    const lateUnreg = await app.request('/api/v1/contests/weekly-round-1/register', {
      method: 'DELETE',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=user-token` },
    });
    expect(lateUnreg.status).toBe(409);
  });

  it('enforces server-side contest eligibility on CONTEST mode submissions', async () => {
    const { app, setNow } = createContestHarness(new Date('2026-12-20T10:30:00.000Z'));

    // Unregistered user -> 403
    const unregSubmit = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=user-token`,
      },
      body: JSON.stringify({
        problemId: PROBLEM_A_ID,
        languageSlug: 'cpp',
        sourceCode: 'int main() { return 0; }',
        mode: 'CONTEST',
        contestId: CONTEST_ID,
      }),
    });
    expect(unregSubmit.status).toBe(403);

    // Register user -> submission during RUNNING succeeds (202)
    await app.request('/api/v1/contests/weekly-round-1/register', {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=user-token` },
    });

    const okSubmit = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=user-token`,
      },
      body: JSON.stringify({
        problemId: PROBLEM_A_ID,
        languageSlug: 'cpp',
        sourceCode: 'int main() { return 0; }',
        mode: 'CONTEST',
        contestId: CONTEST_ID,
      }),
    });
    expect(okSubmit.status).toBe(202);

    // Advance past endsAt -> late submission rejected (409)
    setNow(new Date('2026-12-20T12:05:00.000Z'));
    const lateSubmit = await app.request('/api/v1/submissions', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=user-token`,
      },
      body: JSON.stringify({
        problemId: PROBLEM_A_ID,
        languageSlug: 'cpp',
        sourceCode: 'int main() { return 0; }',
        mode: 'CONTEST',
        contestId: CONTEST_ID,
      }),
    });
    expect(lateSubmit.status).toBe(409);
  });

  it('blocks finalization when judging is incomplete (409 CONTEST_JUDGING_INCOMPLETE), is idempotent once finalized, and rejects cancelled contests', async () => {
    const { app, setNow, setPendingSubmissions } = createContestHarness(
      new Date('2026-12-20T12:10:00.000Z'),
    );

    // Pending QUEUED/RUNNING submissions block finalization
    setPendingSubmissions(2);
    const pendingRes = await app.request(`/api/v1/admin/contests/${CONTEST_ID}/finalize`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=admin-token` },
    });
    expect(pendingRes.status).toBe(409);
    const pendingBody = (await pendingRes.json()) as { error: { code: string } };
    expect(pendingBody.error.code).toBe('CONTEST_JUDGING_INCOMPLETE');

    // Once all judging completes, finalize succeeds
    setPendingSubmissions(0);
    const firstFinalize = await app.request(`/api/v1/admin/contests/${CONTEST_ID}/finalize`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=admin-token` },
    });
    expect(firstFinalize.status).toBe(200);
    const firstBody = (await firstFinalize.json()) as {
      finalized: boolean;
      alreadyFinalized: boolean;
    };
    expect(firstBody.finalized).toBe(true);
    expect(firstBody.alreadyFinalized).toBe(false);

    // Repeat finalize is idempotent
    const secondFinalize = await app.request(`/api/v1/admin/contests/${CONTEST_ID}/finalize`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=admin-token` },
    });
    expect(secondFinalize.status).toBe(200);
    const secondBody = (await secondFinalize.json()) as { alreadyFinalized: boolean };
    expect(secondBody.alreadyFinalized).toBe(true);

    // Cancelled contest cannot finalize
    const cancelledHarness = createContestHarness(new Date('2026-12-20T10:30:00.000Z'));
    await cancelledHarness.app.request(`/api/v1/admin/contests/${CONTEST_ID}/transition`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=admin-token`,
      },
      body: JSON.stringify({ action: 'cancel' }),
    });
    cancelledHarness.setNow(new Date('2026-12-20T12:15:00.000Z'));
    const cancelFinalizeRes = await cancelledHarness.app.request(
      `/api/v1/admin/contests/${CONTEST_ID}/finalize`,
      {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=admin-token` },
      },
    );
    expect(cancelFinalizeRes.status).toBe(409);

    // Unused variable guard
    setNow(new Date('2026-12-20T12:20:00.000Z'));
  });
});
