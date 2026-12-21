import { describe, expect, it } from 'bun:test';
import { dashboardPeriod, dayKeyer, timelineSince } from '../src/services/dashboard-period';

describe('dashboard calendar', () => {
  it('uses inclusive local days and adjacent equal comparison windows', () => {
    for (const range of [7, 30, 90] as const) {
      const window = dashboardPeriod({ range }, '2024-03-01');
      expect(window.dates).toHaveLength(range === 90 ? 13 : range);
      expect(window.index('2024-03-01')).toBe(window.dates.length - 1);
      expect(window.index('2024-03-02')).toBe(-1);
      expect(window.previous(window.period.start)).toBe(false);
      expect(window.previous(window.period.previousStart!)).toBe(true);
      expect(Date.parse(window.period.start) - Date.parse(window.period.previousStart!)).toBe(
        range * 86400000
      );
    }
    expect(timelineSince({ range: 7 }, '2024-03-01')).toBe('2024-02-16');
  });
  it('groups the current month and eleven earlier months across leap years', () => {
    const window = dashboardPeriod({ range: '12m' }, '2024-03-31');
    expect(window.dates).toHaveLength(12);
    expect(window.dates[0]).toBe('2023-04-01');
    expect(window.dates.at(-1)).toBe('2024-03-01');
    expect(window.period.previousStart).toBe('2022-03-31');
    expect(window.index('2024-02-29')).toBe(10);
  });
  it('adapts partial custom and all-time buckets without comparing all time', () => {
    const custom = dashboardPeriod(
      { range: 'custom', start: '2025-11-28', end: '2026-04-01' },
      '2026-05-01'
    );
    expect(custom.dates).toHaveLength(6);
    expect(custom.dates[1]).toBe('2025-12-01');
    expect(custom.index('2026-03-02')).toBe(4);
    const all = dashboardPeriod({ range: 'all' }, '2026-12-31', '2010-03-31');
    expect(all.dates).toHaveLength(17);
    expect(all.dates[1]).toBe('2011-01-01');
    expect(all.period.previousStart).toBeNull();
    expect(all.previous('2010-03-30')).toBe(false);
    expect(dashboardPeriod({ range: 'all' }, '2026-01-01').dates).toEqual(['2026-01-01']);
  });
  it('assigns both sides of daylight saving transitions and falls back to UTC', () => {
    const berlin = dayKeyer('Europe/Berlin');
    expect(berlin('2026-03-28T23:00:00Z')).toBe('2026-03-29');
    expect(berlin('2026-03-29T22:00:00Z')).toBe('2026-03-30');
    expect(berlin('2026-10-25T00:30:00Z')).toBe(berlin('2026-10-25T01:30:00Z'));
    expect(dayKeyer('invalid')('2026-03-28T23:00:00Z')).toBe('2026-03-28');
  });
});
