'use client';

import type { ContestStandingsResponse } from '@devarena/api-contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SiteHeader } from '../../../../components/SiteHeader';
import { ApiClientError, apiClient } from '../../../../lib/api-client';
import {
  formatUtcTimestamp,
  getContestStatusBadgeClass,
} from '../../../../lib/competitive-helpers';

export default function ContestStandingsPage() {
  const params = useParams<{ slug: string }>();
  const slug = typeof params?.slug === 'string' ? params.slug.trim() : '';

  const [data, setData] = useState<ContestStandingsResponse | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!slug) {
      return;
    }
    let cancelled = false;
    apiClient
      .getContestStandings(slug, { page, pageSize: 20 })
      .then((res) => {
        if (cancelled) {
          return;
        }
        setData(res);
        setErrorMessage(null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        setErrorMessage(
          error instanceof ApiClientError ? error.message : 'Failed to load contest standings.',
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, page, refreshTick]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <SiteHeader active="contests" />
      <main className="mx-auto max-w-5xl space-y-6 px-6 py-10">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <Link
              href={`/contests/${encodeURIComponent(slug)}`}
              className="text-xs font-medium text-sky-400 hover:underline"
            >
              ← Back to Contest
            </Link>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-white">
              {data ? `${data.contest.title} — Standings` : 'Contest Standings'}
            </h1>
            {data ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono ${getContestStatusBadgeClass(data.contest.effectiveStatus)}`}
                >
                  {data.contest.effectiveStatus}
                </span>
                {data.isFinalized ? (
                  <span className="text-emerald-300">
                    Finalized at {formatUtcTimestamp(data.contest.standingsFinalizedAt)}
                  </span>
                ) : (
                  <span>Live / provisional standings</span>
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRefreshTick((v) => v + 1);
            }}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            Refresh Standings
          </button>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-xl border border-red-800 bg-red-950/60 p-4 text-sm text-red-200"
          >
            {errorMessage}
          </div>
        ) : null}

        {data?.isCancelled ? (
          <div className="rounded-xl border border-red-800 bg-red-950/40 p-6 text-sm text-red-200">
            This contest was cancelled. No finalized competitive standings are published for
            cancelled contests.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-900/30">
            {loading ? (
              <div className="p-6 text-sm text-zinc-400">Loading standings...</div>
            ) : !data || data.items.length === 0 ? (
              <div className="p-6 text-sm text-zinc-400">No participants ranked yet.</div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-zinc-800 text-xs uppercase text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Participant</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3">Solved</th>
                    <th className="px-4 py-3">Penalty</th>
                    <th className="px-4 py-3">Last AC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {data.items.map((row) => (
                    <tr key={row.userId} className="hover:bg-zinc-900/60">
                      <td className="px-4 py-3 font-mono font-bold text-white">#{row.rank}</td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/profiles/${encodeURIComponent(row.username)}`}
                          className="font-medium text-sky-400 hover:underline"
                        >
                          {row.displayName ?? row.username}
                        </Link>
                        <span className="ml-2 font-mono text-xs text-zinc-500">
                          @{row.username}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-white">
                        {row.finalScore}
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-300">{row.solvedCount}</td>
                      <td className="px-4 py-3 font-mono text-zinc-300">{row.penaltyMinutes}m</td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-400">
                        {formatUtcTimestamp(row.lastAcceptedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {data && data.meta.totalPages > 1 ? (
          <div className="flex items-center justify-between text-sm text-zinc-400">
            <span>
              Page {data.meta.page} of {data.meta.totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => {
                  setPage((p) => Math.max(1, p - 1));
                  setLoading(true);
                }}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= data.meta.totalPages}
                onClick={() => {
                  setPage((p) => p + 1);
                  setLoading(true);
                }}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
