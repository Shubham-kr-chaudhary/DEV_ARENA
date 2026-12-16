'use client';

import type { ContestDetailContract } from '@devarena/api-contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SiteHeader } from '../../../components/SiteHeader';
import { ApiClientError, apiClient } from '../../../lib/api-client';
import {
  formatDurationMinutes,
  formatUtcTimestamp,
  getContestStatusBadgeClass,
} from '../../../lib/competitive-helpers';

export default function ContestDetailPage() {
  const params = useParams<{ slug: string }>();
  const slug = typeof params?.slug === 'string' ? params.slug.trim() : '';

  const [contest, setContest] = useState<ContestDetailContract | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!slug) {
      return;
    }
    let cancelled = false;
    apiClient
      .getContestBySlug(slug)
      .then((res) => {
        if (cancelled) {
          return;
        }
        setContest(res.contest);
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
        } else {
          setErrorMessage(
            error instanceof ApiClientError ? error.message : 'Failed to load contest details.',
          );
        }
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, reloadTick]);

  async function handleRegister() {
    if (!contest) {
      return;
    }
    setBusyAction(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      await apiClient.registerForContest(contest.slug);
      setMessage('You are registered for this contest.');
      setReloadTick((v) => v + 1);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiClientError
          ? error.message
          : 'Unable to register. Please sign in and try again.',
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleUnregister() {
    if (!contest) {
      return;
    }
    setBusyAction(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      await apiClient.unregisterFromContest(contest.slug);
      setMessage('You have unregistered from this contest.');
      setReloadTick((v) => v + 1);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiClientError ? error.message : 'Unable to unregister from contest.',
      );
    } finally {
      setBusyAction(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100">
        <SiteHeader active="contests" />
        <main className="mx-auto max-w-5xl px-6 py-10">
          <div className="h-8 w-64 animate-pulse rounded bg-zinc-900" />
          <div className="mt-4 h-36 animate-pulse rounded-xl bg-zinc-900" />
        </main>
      </div>
    );
  }

  if (notFound || !contest) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100">
        <SiteHeader active="contests" />
        <main className="mx-auto max-w-2xl px-6 py-16 text-center">
          <h1 className="text-2xl font-bold text-white">Contest Not Found</h1>
          <p className="mt-2 text-sm text-zinc-400">
            This contest does not exist or has not been published yet.
          </p>
          <Link
            href="/contests"
            className="mt-6 inline-block rounded-lg bg-white px-4 py-2 text-sm font-semibold text-zinc-950"
          >
            Back to Contests
          </Link>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <SiteHeader active="contests" />
      <main className="mx-auto max-w-5xl space-y-8 px-6 py-10">
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold text-white">{contest.title}</h1>
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-xs ${getContestStatusBadgeClass(contest.effectiveStatus)}`}
                >
                  {contest.effectiveStatus}
                </span>
              </div>
              {contest.description ? (
                <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-300">
                  {contest.description}
                </p>
              ) : null}
              <dl className="mt-4 grid grid-cols-2 gap-4 font-mono text-xs text-zinc-400 sm:grid-cols-4">
                <div>
                  <dt className="text-zinc-500">Starts</dt>
                  <dd className="mt-0.5 text-zinc-200">{formatUtcTimestamp(contest.startsAt)}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Ends</dt>
                  <dd className="mt-0.5 text-zinc-200">{formatUtcTimestamp(contest.endsAt)}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Duration</dt>
                  <dd className="mt-0.5 text-zinc-200">
                    {formatDurationMinutes(contest.startsAt, contest.endsAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Wrong Penalty</dt>
                  <dd className="mt-0.5 text-zinc-200">
                    {contest.wrongSubmissionPenaltyMinutes} min
                  </dd>
                </div>
              </dl>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!contest.isRegistered && contest.canRegister ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleRegister}
                  className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:opacity-50"
                >
                  {busyAction ? 'Registering...' : 'Register'}
                </button>
              ) : null}
              {contest.isRegistered ? (
                <span className="rounded-lg border border-emerald-700 bg-emerald-950/50 px-3 py-2 text-xs font-medium text-emerald-300">
                  Registered
                </span>
              ) : null}
              {contest.canUnregister ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleUnregister}
                  className="rounded-lg border border-red-800 bg-red-950/40 px-3 py-2 text-xs font-medium text-red-200 hover:bg-red-950/70 disabled:opacity-50"
                >
                  Unregister
                </button>
              ) : null}
              <Link
                href={`/contests/${encodeURIComponent(contest.slug)}/standings`}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                Standings
              </Link>
            </div>
          </div>

          {message ? (
            <div className="mt-4 rounded-lg border border-emerald-700 bg-emerald-950/50 p-3 text-sm text-emerald-200">
              {message}
            </div>
          ) : null}
          {errorMessage ? (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-800 bg-red-950/50 p-3 text-sm text-red-200"
            >
              {errorMessage}
            </div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/30 p-6">
          <h2 className="text-lg font-semibold text-white">Contest Problems</h2>
          {contest.effectiveStatus === 'UPCOMING' && contest.problems.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-400">
              Problems are concealed until the contest begins at{' '}
              <span className="font-mono text-zinc-200">
                {formatUtcTimestamp(contest.startsAt)}
              </span>
              .
            </p>
          ) : contest.effectiveStatus === 'CANCELLED' ? (
            <p className="mt-3 text-sm text-red-300">
              This contest has been cancelled and will not produce finalized competitive standings.
            </p>
          ) : contest.problems.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-400">No problems configured for this contest.</p>
          ) : (
            <div className="mt-4 divide-y divide-zinc-800/80">
              {contest.problems.map((entry) => (
                <div
                  key={entry.problem.id}
                  className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                >
                  <div>
                    <span className="mr-3 font-mono text-xs text-zinc-500">#{entry.order}</span>
                    <span className="font-medium text-white">{entry.problem.title}</span>
                    <span className="ml-3 font-mono text-xs text-zinc-400">
                      {entry.problem.difficulty} · {entry.points} pts
                    </span>
                  </div>
                  <Link
                    href={`/arena/${encodeURIComponent(entry.problem.slug)}?contest=${encodeURIComponent(contest.slug)}`}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-center text-xs font-medium text-zinc-100 hover:bg-zinc-800"
                  >
                    {contest.effectiveStatus === 'RUNNING' ? 'Solve in Arena' : 'Practice in Arena'}
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
