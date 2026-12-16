'use client';

import type { ContestListResponse } from '@devarena/api-contracts';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { SiteHeader } from '../../../components/SiteHeader';
import { ApiClientError, apiClient } from '../../../lib/api-client';
import { formatUtcTimestamp, getContestStatusBadgeClass } from '../../../lib/competitive-helpers';

export default function AdminContestsPage() {
  const [contests, setContests] = useState<ContestListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Create draft contest form state
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [penaltyMinutes, setPenaltyMinutes] = useState('20');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .listAdminContests({ page: 1, pageSize: 50 })
      .then((res) => {
        if (cancelled) {
          return;
        }
        setContests(res);
        setForbidden(false);
        setErrorMessage(null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        if (
          error instanceof ApiClientError &&
          (error.statusCode === 401 || error.statusCode === 403)
        ) {
          setForbidden(true);
        } else {
          setErrorMessage(
            error instanceof ApiClientError ? error.message : 'Failed to load admin contests.',
          );
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  async function handleCreateContest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      await apiClient.createAdminContest({
        slug: slug.trim(),
        title: title.trim(),
        description: description.trim() || null,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(endsAt).toISOString(),
        isRegistrationOpen: true,
        wrongSubmissionPenaltyMinutes: Number.parseInt(penaltyMinutes, 10) || 20,
      });
      setSlug('');
      setTitle('');
      setDescription('');
      setStatusMessage('Draft contest created. Add published problems before publishing.');
      setReloadTick((v) => v + 1);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiClientError ? error.message : 'Failed to create contest.',
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleTransition(contestId: string, action: 'publish' | 'cancel' | 'archive') {
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await apiClient.transitionAdminContest(contestId, { action });
      setStatusMessage(`Contest ${action} action completed.`);
      setReloadTick((v) => v + 1);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiClientError ? error.message : `Failed to ${action} contest.`,
      );
    }
  }

  async function handleFinalize(contestId: string) {
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await apiClient.finalizeAdminContest(contestId);
      setStatusMessage(
        res.alreadyFinalized
          ? `Standings were already finalized at ${formatUtcTimestamp(res.standingsFinalizedAt)}.`
          : `Finalized standings for ${res.participantCount} participant(s).`,
      );
      setReloadTick((v) => v + 1);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ApiClientError ? error.message : 'Failed to finalize contest.',
      );
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <SiteHeader active="admin-contests" />
      <main className="mx-auto max-w-6xl space-y-8 px-6 py-10">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Contest Administration</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Create, schedule, publish, cancel, finalize, and archive DevArena contests.
          </p>
        </div>

        {loading ? (
          <div className="h-40 animate-pulse rounded-xl bg-zinc-900" />
        ) : forbidden ? (
          <div className="rounded-xl border border-red-800 bg-red-950/50 p-6 text-sm text-red-200">
            Administrator authorization is required to manage contests.
          </div>
        ) : (
          <>
            {statusMessage ? (
              <div className="rounded-xl border border-emerald-700 bg-emerald-950/50 p-4 text-sm text-emerald-200">
                {statusMessage}
              </div>
            ) : null}
            {errorMessage ? (
              <div
                role="alert"
                className="rounded-xl border border-red-800 bg-red-950/50 p-4 text-sm text-red-200"
              >
                {errorMessage}
              </div>
            ) : null}

            <section className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6">
              <h2 className="text-lg font-semibold text-white">Create Draft Contest</h2>
              <form
                onSubmit={handleCreateContest}
                className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2"
              >
                <div>
                  <label className="block text-xs font-medium text-zinc-400">Slug</label>
                  <input
                    required
                    placeholder="weekly-round-12"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400">Title</label>
                  <input
                    required
                    placeholder="Weekly Round #12"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400">Starts At (UTC)</label>
                  <input
                    required
                    type="datetime-local"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400">Ends At (UTC)</label>
                  <input
                    required
                    type="datetime-local"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400">
                    Wrong Penalty (minutes)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={penaltyMinutes}
                    onChange={(e) => setPenaltyMinutes(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400">Description</label>
                  <input
                    placeholder="Optional rules and summary"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={creating}
                    className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-zinc-200 disabled:opacity-50"
                  >
                    {creating ? 'Creating...' : 'Create Draft Contest'}
                  </button>
                </div>
              </form>
            </section>

            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-white">Managed Contests</h2>
              {!contests || contests.items.length === 0 ? (
                <p className="text-sm text-zinc-400">No contests created yet.</p>
              ) : (
                contests.items.map((contest) => (
                  <div
                    key={contest.id}
                    className="flex flex-col justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-900/30 p-4 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-white">{contest.title}</span>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-xs ${getContestStatusBadgeClass(contest.effectiveStatus)}`}
                        >
                          {contest.effectiveStatus}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-zinc-400">
                        {contest.slug} · {formatUtcTimestamp(contest.startsAt)} →{' '}
                        {formatUtcTimestamp(contest.endsAt)} · {contest.problemCount} problems ·{' '}
                        {contest.participantCount} participants
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {contest.effectiveStatus === 'DRAFT' ? (
                        <button
                          type="button"
                          onClick={() => handleTransition(contest.id, 'publish')}
                          className="rounded-lg border border-emerald-700 bg-emerald-950/50 px-3 py-1.5 text-xs font-medium text-emerald-200"
                        >
                          Publish
                        </button>
                      ) : null}
                      {contest.effectiveStatus === 'ENDED' && !contest.standingsFinalizedAt ? (
                        <button
                          type="button"
                          onClick={() => handleFinalize(contest.id)}
                          className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950"
                        >
                          Finalize Standings
                        </button>
                      ) : null}
                      {contest.effectiveStatus === 'DRAFT' ||
                      contest.effectiveStatus === 'UPCOMING' ||
                      contest.effectiveStatus === 'RUNNING' ? (
                        <button
                          type="button"
                          onClick={() => handleTransition(contest.id, 'cancel')}
                          className="rounded-lg border border-red-800 bg-red-950/40 px-3 py-1.5 text-xs font-medium text-red-200"
                        >
                          Cancel
                        </button>
                      ) : null}
                      {contest.effectiveStatus === 'ENDED' ||
                      contest.effectiveStatus === 'CANCELLED' ? (
                        <button
                          type="button"
                          onClick={() => handleTransition(contest.id, 'archive')}
                          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200"
                        >
                          Archive
                        </button>
                      ) : null}
                      <Link
                        href={`/contests/${encodeURIComponent(contest.slug)}/standings`}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200"
                      >
                        Standings
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
