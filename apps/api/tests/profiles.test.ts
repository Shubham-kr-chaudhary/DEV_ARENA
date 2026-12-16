import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { hashSessionToken } from '../src/auth/index.js';
import type {
  ActiveSessionWithUserDto,
  FullProfileDetailsRecord,
  PaginatedResult,
  ProfileSubmissionRecord,
  SafeUserWithProfileDto,
  UpdateProfileInput,
} from '../src/repositories/index.js';
import type { AuthUserRepositoryPort } from '../src/services/auth.service.js';
import { ValidatedHttpsAvatarUrlAdapter } from '../src/services/avatar-storage.port.js';
import type { ProfileRepositoryPort } from '../src/services/profile.service.js';

const ALICE_ID = '11111111-1111-4111-8111-111111111111';
const BOB_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';
const SESSION_COOKIE = 'devarena_session';
const ORIGIN = 'http://localhost:3000';

function createProfileFixture(
  overrides: Partial<FullProfileDetailsRecord> = {},
): FullProfileDetailsRecord {
  const now = new Date('2026-12-10T10:00:00.000Z');
  return {
    userId: ALICE_ID,
    userStatus: 'ACTIVE',
    username: 'alice_dev',
    displayName: 'Alice Developer',
    bio: 'Algorithms enthusiast',
    avatarUrl: 'https://cdn.example.com/avatars/alice.png',
    isPublic: true,
    showSubmissionHistory: true,
    rating: 1450,
    maxRating: 1500,
    rankTitle: 'Specialist',
    createdAt: now,
    updatedAt: now,
    stats: {
      totalSolved: 12,
      solvedByDifficulty: { EASY: 6, MEDIUM: 4, HARD: 2 },
      totalSubmissions: 20,
      acceptedSubmissions: 14,
      acceptanceRate: 70,
      attemptedCount: 15,
      contestCount: 2,
      bestContestRank: 3,
    },
    ratingHistory: [],
    contestHistory: [],
    ...overrides,
  };
}

function createTestHarness() {
  const users = new Map<string, SafeUserWithProfileDto>();
  const sessions = new Map<string, ActiveSessionWithUserDto>();
  const profiles = new Map<string, FullProfileDetailsRecord>();
  const submissionsByUser = new Map<string, ProfileSubmissionRecord[]>();

  const now = new Date('2026-12-10T12:00:00.000Z');

  const registerTestUser = (
    id: string,
    username: string,
    email: string,
    role: 'USER' | 'ADMIN',
    token: string,
  ) => {
    const user: SafeUserWithProfileDto = {
      id,
      email,
      role,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
      profile: {
        id: `prof-${id}`,
        userId: id,
        username,
        displayName: username,
        bio: null,
        avatarUrl: null,
        isPublic: true,
        showSubmissionHistory: true,
        rating: 1200,
        maxRating: 1200,
        rankTitle: 'Unrated',
        solvedCount: 0,
        attemptedCount: 0,
        contestCount: 0,
        createdAt: now,
        updatedAt: now,
      },
    };
    users.set(id, user);
    sessions.set(hashSessionToken(token), {
      sessionId: `sess-${id}`,
      expiresAt: new Date(now.getTime() + 3600_000),
      user,
    });
  };

  registerTestUser(ALICE_ID, 'alice_dev', 'alice@example.com', 'USER', 'alice-token');
  registerTestUser(BOB_ID, 'bob_coder', 'bob@example.com', 'USER', 'bob-token');
  registerTestUser(ADMIN_ID, 'root_admin', 'admin@example.com', 'ADMIN', 'admin-token');

  profiles.set(ALICE_ID, createProfileFixture());
  submissionsByUser.set(ALICE_ID, [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      problem: {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        slug: 'two-sum',
        title: 'Two Sum',
        difficulty: 'EASY',
      },
      language: {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        slug: 'cpp',
        name: 'C++20',
        version: 'GCC 14.2.0',
      },
      contestId: null,
      mode: 'PRACTICE',
      status: 'ACCEPTED',
      score: 100,
      passedTests: 10,
      totalTests: 10,
      executionTimeMs: 12,
      memoryUsedKb: 4096,
      createdAt: now,
    },
  ]);

  const userRepository: AuthUserRepositoryPort = {
    async createUserWithProfile() {
      throw new Error('Not used');
    },
    async findAuthUserByEmail() {
      return null;
    },
    async findSafeUserById(userId) {
      return users.get(userId) ?? null;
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

  const profileRepository: ProfileRepositoryPort = {
    async findProfileDetailsByUsername(username) {
      for (const p of profiles.values()) {
        if (p.username === username) {
          return { ...p };
        }
      }
      return null;
    },
    async findProfileDetailsByUserId(userId) {
      const p = profiles.get(userId);
      return p ? { ...p } : null;
    },
    async updateProfileForUser(userId: string, input: UpdateProfileInput) {
      const existing = profiles.get(userId);
      if (!existing) {
        throw new Error('Profile not found');
      }
      const updated: FullProfileDetailsRecord = {
        ...existing,
        displayName: input.displayName !== undefined ? input.displayName : existing.displayName,
        bio: input.bio !== undefined ? input.bio : existing.bio,
        avatarUrl: input.avatarUrl !== undefined ? input.avatarUrl : existing.avatarUrl,
        isPublic: input.isPublic !== undefined ? input.isPublic : existing.isPublic,
        showSubmissionHistory:
          input.showSubmissionHistory !== undefined
            ? input.showSubmissionHistory
            : existing.showSubmissionHistory,
        updatedAt: new Date('2026-12-10T12:30:00.000Z'),
      };
      profiles.set(userId, updated);
      return updated;
    },
    async listProfileSubmissionsByUserId(
      userId,
    ): Promise<PaginatedResult<ProfileSubmissionRecord>> {
      const items = submissionsByUser.get(userId) ?? [];
      return {
        items,
        meta: {
          page: 1,
          pageSize: 20,
          totalItems: items.length,
          totalPages: items.length > 0 ? 1 : 0,
        },
      };
    },
  };

  const app = createApp({
    userRepository,
    profileRepository,
    nowFn: () => now,
  });

  return { app, profiles };
}

describe('Phase 9 — Profiles API & Avatar Validation', () => {
  it('returns public profile with authoritative stats and never exposes email or source code', async () => {
    const { app } = createTestHarness();

    const res = await app.request('/api/v1/profiles/alice_dev');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      profile: Record<string, unknown> & { stats: { totalSolved: number; acceptanceRate: number } };
      isOwner: boolean;
    };
    expect(body.isOwner).toBe(false);
    expect(body.profile.username).toBe('alice_dev');
    expect(body.profile.stats.totalSolved).toBe(12);
    expect(body.profile.stats.acceptanceRate).toBe(70);
    expect('email' in body.profile).toBe(false);
    expect('passwordHash' in body.profile).toBe(false);

    const subRes = await app.request('/api/v1/profiles/alice_dev/submissions');
    expect(subRes.status).toBe(200);
    const subBody = (await subRes.json()) as { items: Array<Record<string, unknown>> };
    expect(subBody.items).toHaveLength(1);
    expect('sourceCode' in (subBody.items[0] ?? {})).toBe(false);
  });

  it('enforces isPublic and showSubmissionHistory privacy controls for non-owners while allowing owner and admin', async () => {
    const { app } = createTestHarness();

    // Alice sets profile to private and hides submission history
    const patchRes = await app.request('/api/v1/profiles/me', {
      method: 'PATCH',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=alice-token`,
      },
      body: JSON.stringify({
        isPublic: false,
        showSubmissionHistory: false,
      }),
    });
    expect(patchRes.status).toBe(200);

    // Anonymous and Bob cannot view Alice's private profile
    const anonRes = await app.request('/api/v1/profiles/alice_dev');
    expect(anonRes.status).toBe(404);

    const bobRes = await app.request('/api/v1/profiles/alice_dev', {
      headers: { Cookie: `${SESSION_COOKIE}=bob-token` },
    });
    expect(bobRes.status).toBe(404);

    // Owner and Admin can still view
    const ownerRes = await app.request('/api/v1/profiles/alice_dev', {
      headers: { Cookie: `${SESSION_COOKIE}=alice-token` },
    });
    expect(ownerRes.status).toBe(200);
    const ownerBody = (await ownerRes.json()) as { isOwner: boolean };
    expect(ownerBody.isOwner).toBe(true);

    const adminRes = await app.request('/api/v1/profiles/alice_dev', {
      headers: { Cookie: `${SESSION_COOKIE}=admin-token` },
    });
    expect(adminRes.status).toBe(200);

    // Re-open profile but keep submission history hidden
    await app.request('/api/v1/profiles/me', {
      method: 'PATCH',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=alice-token`,
      },
      body: JSON.stringify({ isPublic: true, showSubmissionHistory: false }),
    });

    const bobSubRes = await app.request('/api/v1/profiles/alice_dev/submissions', {
      headers: { Cookie: `${SESSION_COOKIE}=bob-token` },
    });
    expect(bobSubRes.status).toBe(403);

    const ownerSubRes = await app.request('/api/v1/profiles/alice_dev/submissions', {
      headers: { Cookie: `${SESSION_COOKIE}=alice-token` },
    });
    expect(ownerSubRes.status).toBe(200);
  });

  it('rejects unauthenticated profile edits and mass-assignment fields', async () => {
    const { app } = createTestHarness();

    const unauthRes = await app.request('/api/v1/profiles/me', {
      method: 'PATCH',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ displayName: 'Hacker' }),
    });
    expect(unauthRes.status).toBe(401);

    const massAssignRes = await app.request('/api/v1/profiles/me', {
      method: 'PATCH',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=alice-token`,
      },
      body: JSON.stringify({
        displayName: 'Alice',
        rating: 9999,
        solvedCount: 500,
      }),
    });
    expect(massAssignRes.status).toBe(400);
  });

  it('validates avatar URLs strictly without server-side fetching (blocks SSRF/non-HTTPS)', () => {
    const adapter = new ValidatedHttpsAvatarUrlAdapter();

    expect(adapter.validateAndNormalizeAvatarUrl('https://cdn.example.com/a.png')).toBe(
      'https://cdn.example.com/a.png',
    );
    expect(adapter.validateAndNormalizeAvatarUrl(null)).toBeNull();
    expect(adapter.validateAndNormalizeAvatarUrl('   ')).toBeNull();

    const rejected = [
      'http://cdn.example.com/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd',
      'https://user:pass@cdn.example.com/a.png',
      'https://localhost/avatar.png',
      'https://127.0.0.1/avatar.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/avatar.png',
      'https://192.168.1.1/avatar.png',
      'https://[::1]/avatar.png',
    ];

    for (const badUrl of rejected) {
      expect(() => adapter.validateAndNormalizeAvatarUrl(badUrl)).toThrow();
    }

    const strictAdapter = new ValidatedHttpsAvatarUrlAdapter('avatars.devarena.io');
    expect(strictAdapter.validateAndNormalizeAvatarUrl('https://avatars.devarena.io/u1.png')).toBe(
      'https://avatars.devarena.io/u1.png',
    );
    expect(() =>
      strictAdapter.validateAndNormalizeAvatarUrl('https://other.example.com/u1.png'),
    ).toThrow();
  });
});
