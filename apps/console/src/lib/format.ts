import type { ApiTokenScope } from '@shared/types';

export function formatDate(date: string | Date): string {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

const DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

export function formatDateTime(date: string | Date): string {
  return new Date(date).toLocaleDateString('en-US', DATE_TIME_OPTIONS);
}

/** Reuse one formatter across a list while picking up the local time zone on each render. */
export function createDateTimeFormatter() {
  const formatter = new Intl.DateTimeFormat('en-US', DATE_TIME_OPTIONS);
  return (date: string | Date): string => {
    const value = new Date(date);
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : formatter.format(value);
  };
}

export function formatShortDate(date: string | Date): string {
  return new Date(date).toLocaleDateString('en-US', { dateStyle: 'medium' });
}

export function formatTokenScope(scopes: readonly ApiTokenScope[]): string {
  if (scopes.includes('admin')) return 'Admin';
  if (scopes.includes('write')) return 'Read and write';
  return 'Read';
}
