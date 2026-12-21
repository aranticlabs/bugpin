import type { DashboardPeriod, DashboardRange } from '@shared/types';

export interface OverviewQuery {
  projectId?: string;
  range: DashboardRange;
  timeZone?: string;
  start?: string;
  end?: string;
}

export function dayKeyer(timeZone = 'UTC'): (iso: string | Date) => string {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return dayKeyer();
  }
  return (value) => format.format(typeof value === 'string' ? new Date(value) : value);
}

const DAY = 86_400_000;
export function shiftDay(key: string, days: number): string {
  const ms = Date.parse(key) + days * DAY;
  if (ms < Date.parse('0001-01-01')) return '0001-01-01';
  return new Date(ms).toISOString().slice(0, 10);
}

function distance(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / DAY;
}

export function dashboardPeriod(query: OverviewQuery, today: string, earliest = today) {
  const { range } = query;
  const end = range === 'custom' && query.end ? query.end : today;
  let start: string;
  if (range === '12m') {
    const first = new Date(today.slice(0, 7) + '-01');
    first.setUTCMonth(first.getUTCMonth() - 11);
    start = first.toISOString().slice(0, 10);
  } else if (range === 'all') {
    start = earliest < today ? earliest : today;
  } else if (range === 'custom') {
    start = query.start ?? today;
  } else {
    start = shiftDay(today, 1 - range);
  }
  const days = distance(start, end) + 1;
  const interval = days <= 31 ? 'day' : days <= 120 ? 'week' : days <= 3653 ? 'month' : 'year';
  const previousStart = range === 'all' ? null : shiftDay(start, -days);
  const period: DashboardPeriod = { start, end, interval, previousStart };
  const index = (day: string) => {
    if (day < start || day > end) return -1;
    if (interval === 'day') return distance(start, day);
    if (interval === 'week') return Math.floor(distance(start, day) / 7);
    const years = Number(day.slice(0, 4)) - Number(start.slice(0, 4));
    if (interval === 'year') return years;
    return years * 12 + Number(day.slice(5, 7)) - Number(start.slice(5, 7));
  };
  const dates = Array.from({ length: index(end) + 1 }, (_, i) => {
    if (i === 0) return start;
    if (interval === 'day' || interval === 'week')
      return shiftDay(start, i * (interval === 'day' ? 1 : 7));
    const date = new Date(start);
    date.setUTCDate(1);
    if (interval === 'month') date.setUTCMonth(date.getUTCMonth() + i);
    else date.setUTCFullYear(date.getUTCFullYear() + i, 0);
    return date.toISOString().slice(0, 10);
  });
  const previous = (day: string) => previousStart !== null && day >= previousStart && day < start;
  return { period, dates, index, previous };
}

// Include the UTC day before the local start so even UTC+14 is covered.
export function timelineSince(query: OverviewQuery, today: string) {
  const { period } = dashboardPeriod(query, today);
  return period.previousStart ? shiftDay(period.previousStart, -1) : '';
}
