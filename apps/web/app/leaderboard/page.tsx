'use client';

import type { GlobalLeaderboardResponse, GlobalLeaderboardSortBy } from '@devarena/api-contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SiteHeader } from '../../components/SiteHeader';
import { ApiClientError, apiClient } from '../../lib/api-client';

export default function GlobalLeaderboardPage() {
  const [sortBy, setSortBy] = useState<GlobalLeaderboardSortBy>('rating');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<GlobalLeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getGlobalLeaderboard({
        page,
        pageSize: 20,
        sortBy,
        search: search.trim() || undefined,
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
          error instanceof ApiClientError ? error.message : 'Failed to load leaderboard.',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [page, sortBy, search]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <SiteHeader active="leaderboard" />
      <main className="mx-auto max-w-5xl space-y-6 px-6 py-10">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-white">Global Leaderboard</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Authoritative rankings ordered deterministically from verified database records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              placeholder="Search username..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
                setLoading(true);
              }}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-white"
            />
            <select
              aria-label="Sort leaderboard by"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as GlobalLeaderboardSortBy);
                setPage(1);
                setLoading(true);
              }}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-white"
            >
              <option value="rating">Sort by Rating</option>
              <option value="solved">Sort by Problems Solved</option>
              <option value="contests">Sort by Contests</option>
            </select>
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

        <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-900/30">
          {loading ? (
            <div className="p-6 text-sm text-zinc-400">Loading rankings...</div>
          ) : !data || data.items.length === 0 ? (
            <div className="p-6 text-sm text-zinc-400">No ranked users found.</div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-800 text-xs uppercase text-zinc-500">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Developer</th>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Rating</th>
                  <th className="px-4 py-3">Solved</th>
                  <th className="px-4 py-3">Contests</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {data.items.map((entry) => (
                  <tr key={entry.userId} className="hover:bg-zinc-900/60">
                    <td className="px-4 py-3 font-mono font-bold text-zinc-200">#{entry.rank}</td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/profiles/${encodeURIComponent(entry.username)}`}
                        className="font-medium text-sky-400 hover:underline"
                      >
                        {entry.displayName ?? entry.username}
                      </Link>
                      <span className="ml-2 font-mono text-xs text-zinc-500">
                        @{entry.username}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-zinc-300">{entry.rankTitle}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-white">{entry.rating}</td>
                    <td className="px-4 py-3 font-mono text-zinc-300">{entry.solvedCount}</td>
                    <td className="px-4 py-3 font-mono text-zinc-300">{entry.contestCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {data && data.meta.totalPages > 1 ? (
          <div className="flex items-center justify-between text-sm text-zinc-400">
            <span>
              Page {data.meta.page} of {data.meta.totalPages} ({data.meta.totalItems} developers)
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
