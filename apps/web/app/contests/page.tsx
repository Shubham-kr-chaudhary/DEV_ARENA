'use client';

import type { ContestListResponse, ContestStatusContract } from '@devarena/api-contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SiteHeader } from '../../components/SiteHeader';
import { ApiClientError, apiClient } from '../../lib/api-client';
import {
  formatDurationMinutes,
  formatUtcTimestamp,
  getContestStatusBadgeClass,
} from '../../lib/competitive-helpers';

const STATUS_FILTERS: ReadonlyArray<{ label: string; value: ContestStatusContract | 'ALL' }> = [
  { label: 'All', value: 'ALL' },
  { label: 'Running', value: 'RUNNING' },
  { label: 'Upcoming', value: 'UPCOMING' },
  { label: 'Ended', value: 'ENDED' },
  { label: 'Cancelled', value: 'CANCELLED' },
];

export default function ContestsPage() {
  const [statusFilter, setStatusFilter] = useState<ContestStatusContract | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ContestListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .listContests({
        page,
        pageSize: 20,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
      })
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
          error instanceof ApiClientError ? error.message : 'Failed to load contests.',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [page, statusFilter]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <SiteHeader active="contests" />
      <main className="mx-auto max-w-5xl space-y-6 px-6 py-10">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-white">Contests</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Official timed competitions using server-authoritative UTC schedules.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {STATUS_FILTERS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setStatusFilter(opt.value);
                  setPage(1);
                  setLoading(true);
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  statusFilter === opt.value
                    ? 'border-white bg-white text-zinc-950'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-xl border border-red-800 bg-red-950/60 p-4 text-sm text-red-200"
          >
            {errorMessage}
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-3">
            <div className="h-24 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-24 animate-pulse rounded-xl bg-zinc-900" />
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/30 p-8 text-center text-sm text-zinc-400">
            No contests match the selected filter.
          </div>
        ) : (
          <div className="space-y-4">
            {data.items.map((contest) => (
              <article
                key={contest.id}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-5 sm:flex-row sm:items-center"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link
                      href={`/contests/${encodeURIComponent(contest.slug)}`}
                      className="text-lg font-semibold text-white hover:text-sky-400"
                    >
                      {contest.title}
                    </Link>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-mono text-xs ${getContestStatusBadgeClass(contest.effectiveStatus)}`}
                    >
                      {contest.effectiveStatus}
                    </span>
                    {contest.standingsFinalizedAt ? (
                      <span className="rounded-full border border-emerald-800 bg-emerald-950/40 px-2 py-0.5 text-xs text-emerald-300">
                        Finalized
                      </span>
                    ) : null}
                  </div>
                  {contest.description ? (
                    <p className="line-clamp-2 text-sm text-zinc-400">{contest.description}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-4 font-mono text-xs text-zinc-500">
                    <span>Starts: {formatUtcTimestamp(contest.startsAt)}</span>
                    <span>Duration: {formatDurationMinutes(contest.startsAt, contest.endsAt)}</span>
                    <span>{contest.participantCount} registered</span>
                    <span>{contest.problemCount} problems</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    href={`/contests/${encodeURIComponent(contest.slug)}`}
                    className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
                  >
                    Open Contest
                  </Link>
                  <Link
                    href={`/contests/${encodeURIComponent(contest.slug)}/standings`}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
                  >
                    Standings
                  </Link>
                </div>
              </article>
            ))}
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
