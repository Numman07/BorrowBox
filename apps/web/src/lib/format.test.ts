import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from './format';

describe('format helpers', () => {
  it('renders in the given profile timezone', () => {
    // 2026-12-14T20:00Z is 2026-12-15 02:00 in Asia/Dhaka (UTC+6)
    // and 2026-12-14 15:00 in America/New_York (UTC-5).
    const iso = '2026-12-14T20:00:00.000Z';
    expect(formatDate(iso, 'Asia/Dhaka')).toContain('15');
    expect(formatDate(iso, 'America/New_York')).toContain('14');
    expect(formatDateTime(iso, 'Asia/Dhaka')).not.toBe(formatDateTime(iso, 'America/New_York'));
  });

  it('falls back instead of throwing on an invalid timezone', () => {
    expect(() => formatDateTime('2026-12-14T20:00:00.000Z', 'Not/AZone')).not.toThrow();
    expect(formatDate('2026-12-14T20:00:00.000Z', 'Not/AZone')).toContain('2026');
  });
});
