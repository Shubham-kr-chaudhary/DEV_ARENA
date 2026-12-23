'use client';

import type { AuthenticatedUserDto } from '@devarena/api-contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiClient } from '../lib/api-client';

export function SiteHeader({ active }: { readonly active?: string | undefined }) {
  const [user, setUser] = useState<AuthenticatedUserDto | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getCurrentUser()
      .then((loaded) => {
        if (!cancelled) {
          setUser(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUser(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const linkClass = (name: string) =>
    active === name
      ? 'text-sm font-semibold text-white'
      : 'text-sm font-medium text-zinc-400 transition hover:text-zinc-100';

  return (
    <header className="border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
        <div className="flex items-center gap-6">
          <Link href="/" className="font-mono text-base font-bold tracking-tight text-white">
            DevArena
          </Link>
          <nav aria-label="Main navigation" className="flex items-center gap-5">
            <Link href="/problems" className={linkClass('problems')}>
              Problems
            </Link>
            <Link href="/contests" className={linkClass('contests')}>
              Contests
            </Link>
            <Link href="/leaderboard" className={linkClass('leaderboard')}>
              Leaderboard
            </Link>
            {user?.role === 'ADMIN' ? (
              <Link href="/admin/contests" className={linkClass('admin-contests')}>
                Admin Contests
              </Link>
            ) : null}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {user ? (
            <>
              {user.profile?.username ? (
                <Link
                  href={`/profiles/${encodeURIComponent(user.profile.username)}`}
                  className={linkClass('profile')}
                >
                  @{user.profile.username}
                </Link>
              ) : (
                <span className="text-sm font-medium text-zinc-400">{user.email}</span>
              )}
              <Link
                href="/settings/profile"
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
              >
                Settings
              </Link>
            </>
          ) : (
            <>
              <Link href="/login" className="text-sm font-medium text-zinc-300 hover:text-white">
                Sign In
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
              >
                Register
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
