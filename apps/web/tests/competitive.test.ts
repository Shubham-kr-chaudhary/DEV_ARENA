import { describe, expect, it } from 'vitest';
import {
  formatAcceptanceRate,
  formatDurationMinutes,
  formatUtcTimestamp,
  formatVerdictLabel,
  getContestStatusBadgeClass,
} from '../lib/competitive-helpers';

describe('Phases 9-11 frontend competitive helpers', () => {
  it('formats UTC timestamps and durations deterministically', () => {
    expect(formatUtcTimestamp('2026-12-20T10:30:00.000Z')).toBe('2026-12-20 10:30 UTC');
    expect(formatUtcTimestamp(null)).toBe('—');
    expect(formatDurationMinutes('2026-12-20T10:00:00.000Z', '2026-12-20T12:30:00.000Z')).toBe(
      '2h 30m',
    );
    expect(formatDurationMinutes('2026-12-20T10:00:00.000Z', '2026-12-20T10:45:00.000Z')).toBe(
      '45m',
    );
  });

  it('formats acceptance rates, verdicts, and contest status badges', () => {
    expect(formatAcceptanceRate(72.345)).toBe('72.3%');
    expect(formatAcceptanceRate(-1)).toBe('0.0%');
    expect(formatVerdictLabel('TIME_LIMIT_EXCEEDED')).toBe('TIME LIMIT EXCEEDED');
    expect(getContestStatusBadgeClass('RUNNING')).toContain('emerald');
    expect(getContestStatusBadgeClass('CANCELLED')).toContain('red');
    expect(getContestStatusBadgeClass('UPCOMING')).toContain('sky');
  });
});
