import type { ContestStatusContract } from '@devarena/api-contracts';

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

export function formatDurationMinutes(startsAtIso: string, endsAtIso: string): string {
  const start = new Date(startsAtIso).getTime();
  const end = new Date(endsAtIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    return '—';
  }
  const totalMinutes = Math.round((end - start) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${minutes}m`;
  }
  if (minutes === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${minutes}m`;
}

export function getContestStatusBadgeClass(status: ContestStatusContract): string {
  switch (status) {
    case 'RUNNING':
      return 'border-emerald-700 bg-emerald-950/60 text-emerald-300';
    case 'UPCOMING':
      return 'border-sky-700 bg-sky-950/60 text-sky-300';
    case 'ENDED':
      return 'border-zinc-700 bg-zinc-900 text-zinc-300';
    case 'CANCELLED':
      return 'border-red-800 bg-red-950/60 text-red-300';
    case 'ARCHIVED':
      return 'border-zinc-800 bg-zinc-900/60 text-zinc-400';
    case 'DRAFT':
    default:
      return 'border-amber-700 bg-amber-950/60 text-amber-300';
  }
}

export function formatAcceptanceRate(rate: number): string {
  if (!Number.isFinite(rate) || rate < 0) {
    return '0.0%';
  }
  return `${rate.toFixed(1)}%`;
}

export function formatVerdictLabel(status: string): string {
  return status.replace(/_/g, ' ');
}
