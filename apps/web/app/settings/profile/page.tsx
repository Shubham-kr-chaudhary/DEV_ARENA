'use client';

import type { MyProfileResponse } from '@devarena/api-contracts';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { SiteHeader } from '../../../components/SiteHeader';
import { ApiClientError, apiClient } from '../../../lib/api-client';

export default function ProfileSettingsPage() {
  const [profile, setProfile] = useState<MyProfileResponse['profile'] | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [showSubmissionHistory, setShowSubmissionHistory] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getMyProfile()
      .then((res) => {
        if (cancelled) {
          return;
        }
        setProfile(res.profile);
        setDisplayName(res.profile.displayName ?? '');
        setBio(res.profile.bio ?? '');
        setAvatarUrl(res.profile.avatarUrl ?? '');
        setIsPublic(res.profile.isPublic);
        setShowSubmissionHistory(res.profile.showSubmissionHistory);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        if (error instanceof ApiClientError && error.statusCode === 401) {
          setUnauthorized(true);
        } else if (error instanceof ApiClientError) {
          setErrorMessage(error.message);
        } else {
          setErrorMessage('Failed to load profile settings.');
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const updated = await apiClient.updateMyProfile({
        displayName: displayName.trim().length > 0 ? displayName.trim() : null,
        bio: bio.trim().length > 0 ? bio.trim() : null,
        avatarUrl: avatarUrl.trim().length > 0 ? avatarUrl.trim() : null,
        isPublic,
        showSubmissionHistory,
      });
      setProfile(updated.profile);
      setStatusMessage('Profile updated successfully.');
    } catch (error: unknown) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage('Failed to save profile changes.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <SiteHeader active="profile" />
      <main className="mx-auto max-w-2xl px-6 py-10">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white">Profile Settings</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Manage your public developer profile and privacy controls.
            </p>
          </div>
          {profile ? (
            <Link
              href={`/profiles/${encodeURIComponent(profile.username)}`}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              View Profile
            </Link>
          ) : null}
        </div>

        {loading ? (
          <div className="mt-6 h-48 animate-pulse rounded-xl bg-zinc-900" />
        ) : unauthorized ? (
          <div className="mt-6 rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-sm text-zinc-300">
            <p>Sign in to manage your profile settings.</p>
            <Link
              href="/login"
              className="mt-4 inline-block rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
            >
              Sign In
            </Link>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="mt-6 space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6"
          >
            {statusMessage ? (
              <div className="rounded-lg border border-emerald-700 bg-emerald-950/60 p-3 text-sm text-emerald-200">
                {statusMessage}
              </div>
            ) : null}
            {errorMessage ? (
              <div
                role="alert"
                className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200"
              >
                {errorMessage}
              </div>
            ) : null}

            <div>
              <label htmlFor="displayName" className="block text-sm font-medium text-zinc-200">
                Display Name
              </label>
              <input
                id="displayName"
                type="text"
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="bio" className="block text-sm font-medium text-zinc-200">
                Bio
              </label>
              <textarea
                id="bio"
                rows={4}
                maxLength={500}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="avatarUrl" className="block text-sm font-medium text-zinc-200">
                Avatar URL (HTTPS only)
              </label>
              <input
                id="avatarUrl"
                type="url"
                maxLength={2048}
                placeholder="https://example.com/avatar.png"
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="space-y-3 border-t border-zinc-800 pt-4">
              <label className="flex items-center gap-3 text-sm text-zinc-200">
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                />
                Make my profile publicly visible
              </label>
              <label className="flex items-center gap-3 text-sm text-zinc-200">
                <input
                  type="checkbox"
                  checked={showSubmissionHistory}
                  onChange={(e) => setShowSubmissionHistory(e.target.checked)}
                />
                Show submission history metadata on my public profile (source code is never shared)
              </label>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-white px-5 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
