'use client';

import type { ProfileSubmissionListResponse, PublicProfileResponse } from '@devarena/api-contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SiteHeader } from '../../../components/SiteHeader';
import { ApiClientError, apiClient } from '../../../lib/api-client';
import {
  formatAcceptanceRate,
  formatUtcTimestamp,
  formatVerdictLabel,
  getContestStatusBadgeClass,
} from '../../../lib/competitive-helpers';

export default function UserProfilePage() {
  const params = useParams<{ username: string }>();
  const username = typeof params?.username === 'string' ? params.username.trim() : '';

  const [data, setData] = useState<PublicProfileResponse | null>(null);
  const [submissions, setSubmissions] = useState<ProfileSubmissionListResponse | null>(null);
  const [submissionsHidden, setSubmissionsHidden] = useState(false);
  const [subPage, setSubPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!username) {
      return;
    }

    let cancelled = false;
    apiClient
      .getPublicProfile(username)
      .then((profileResp) => {
        if (cancelled) {
          return;
        }
        setData(profileResp);
        setNotFound(false);
        setErrorMessage(null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        if (error instanceof ApiClientError && error.statusCode === 404) {
          setNotFound(true);
        } else if (error instanceof ApiClientError) {
          setErrorMessage(error.message);
        } else {
          setErrorMessage('Failed to load profile.');
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [username]);

  useEffect(() => {
    if (!username || !data) {
      return;
    }

    let cancelled = false;
    apiClient
      .listProfileSubmissions(username, { page: subPage, pageSize: 10 })
      .then((res) => {
        if (cancelled) {
          return;
        }
        setSubmissions(res);
        setSubmissionsHidden(false);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        if (error instanceof ApiClientError && error.statusCode === 403) {
          setSubmissionsHidden(true);
          setSubmissions(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [username, data, subPage]);

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100">
        <SiteHeader active="profile" />
        <main className="mx-auto max-w-5xl px-6 py-10">
          <div className="h-8 w-56 animate-pulse rounded bg-zinc-900" />
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="h-24 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-24 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-24 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-24 animate-pulse rounded-xl bg-zinc-900" />
          </div>
        </main>
      </div>
    );
  }

  if (notFound || !data) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100">
        <SiteHeader active="profile" />
        <main className="mx-auto max-w-2xl px-6 py-16 text-center">
          <h1 className="text-2xl font-bold text-white">Profile Not Available</h1>
          <p className="mt-2 text-sm text-zinc-400">
            {errorMessage ?? 'This profile does not exist or is set to private.'}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              href="/leaderboard"
              className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-zinc-200"
            >
              View Leaderboard
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const { profile, isOwner } = data;
  const initials = (profile.displayName || profile.username).slice(0, 2).toUpperCase();

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <SiteHeader active="profile" />
      <main className="mx-auto max-w-5xl space-y-8 px-6 py-10">
        <section className="flex flex-col justify-between gap-6 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 font-mono text-lg font-bold text-zinc-100">
              {initials}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold text-white">
                  {profile.displayName ?? profile.username}
                </h1>
                <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 font-mono text-xs text-zinc-300">
                  {profile.rankTitle}
                </span>
                {!profile.isPublic ? (
                  <span className="rounded-full border border-amber-700 bg-amber-950/60 px-2.5 py-0.5 text-xs text-amber-300">
                    Private Profile
                  </span>
                ) : null}
              </div>
              <p className="font-mono text-sm text-zinc-400">@{profile.username}</p>
              {profile.bio ? (
                <p className="mt-2 max-w-2xl text-sm text-zinc-300">{profile.bio}</p>
              ) : null}
              <p className="mt-2 text-xs text-zinc-500">
                Joined {formatUtcTimestamp(profile.createdAt)}
              </p>
            </div>
          </div>

          {isOwner ? (
            <Link
              href="/settings/profile"
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-center text-sm font-medium text-zinc-100 transition hover:bg-zinc-800"
            >
              Edit Profile
            </Link>
          ) : null}
        </section>

        <section aria-label="Profile statistics" className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-500">Problems Solved</p>
            <p className="mt-1 font-mono text-2xl font-bold text-white">
              {profile.stats.totalSolved}
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              E {profile.stats.solvedByDifficulty.EASY} / M{' '}
              {profile.stats.solvedByDifficulty.MEDIUM} / H {profile.stats.solvedByDifficulty.HARD}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-500">Acceptance Rate</p>
            <p className="mt-1 font-mono text-2xl font-bold text-white">
              {formatAcceptanceRate(profile.stats.acceptanceRate)}
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              {profile.stats.acceptedSubmissions} / {profile.stats.totalSubmissions} accepted
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-500">Rating</p>
            <p className="mt-1 font-mono text-2xl font-bold text-white">{profile.rating}</p>
            <p className="mt-1 text-xs text-zinc-400">Max {profile.maxRating}</p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
            <p className="text-xs uppercase tracking-wider text-zinc-500">Contests</p>
            <p className="mt-1 font-mono text-2xl font-bold text-white">
              {profile.stats.contestCount}
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              Best Rank: {profile.stats.bestContestRank ? `#${profile.stats.bestContestRank}` : '—'}
            </p>
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/30 p-6">
          <h2 className="text-lg font-semibold text-white">Contest History</h2>
          {profile.contestHistory.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-400">No contest participations yet.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-zinc-800 text-xs uppercase text-zinc-500">
                  <tr>
                    <th className="py-2 pr-4">Contest</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Rank</th>
                    <th className="py-2 pr-4">Score</th>
                    <th className="py-2 pr-4">Solved</th>
                    <th className="py-2">Penalty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {profile.contestHistory.map((item) => (
                    <tr key={item.contestId}>
                      <td className="py-2.5 pr-4">
                        <Link
                          href={`/contests/${encodeURIComponent(item.contestSlug)}`}
                          className="font-medium text-sky-400 hover:underline"
                        >
                          {item.contestTitle}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-xs ${getContestStatusBadgeClass(item.contestStatus)}`}
                        >
                          {item.contestStatus}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 font-mono">
                        {item.rank !== null ? `#${item.rank}` : '—'}
                      </td>
                      <td className="py-2.5 pr-4 font-mono">{item.finalScore}</td>
                      <td className="py-2.5 pr-4 font-mono">{item.solvedCount}</td>
                      <td className="py-2.5 font-mono">{item.penaltyMinutes}m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/30 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white">Submission History</h2>
            {submissions && submissions.meta.totalPages > 1 ? (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={subPage <= 1}
                  onClick={() => setSubPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-zinc-700 px-2.5 py-1 disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="font-mono text-zinc-400">
                  {submissions.meta.page} / {submissions.meta.totalPages}
                </span>
                <button
                  type="button"
                  disabled={subPage >= submissions.meta.totalPages}
                  onClick={() => setSubPage((p) => p + 1)}
                  className="rounded border border-zinc-700 px-2.5 py-1 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            ) : null}
          </div>

          {submissionsHidden ? (
            <p className="mt-3 text-sm text-zinc-400">
              This user has chosen to keep their submission history private.
            </p>
          ) : !submissions || submissions.items.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-400">No submissions recorded yet.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-zinc-800 text-xs uppercase text-zinc-500">
                  <tr>
                    <th className="py-2 pr-4">Problem</th>
                    <th className="py-2 pr-4">Language</th>
                    <th className="py-2 pr-4">Verdict</th>
                    <th className="py-2 pr-4">Runtime</th>
                    <th className="py-2">Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {submissions.items.map((sub) => (
                    <tr key={sub.id}>
                      <td className="py-2.5 pr-4">
                        <Link
                          href={`/problems/${encodeURIComponent(sub.problem.slug)}`}
                          className="font-medium text-sky-400 hover:underline"
                        >
                          {sub.problem.title}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-zinc-300">
                        {sub.language.name}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">
                        {formatVerdictLabel(sub.status)}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-zinc-400">
                        {sub.executionTimeMs !== null ? `${sub.executionTimeMs} ms` : '—'}
                      </td>
                      <td className="py-2.5 font-mono text-xs text-zinc-400">
                        {formatUtcTimestamp(sub.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
