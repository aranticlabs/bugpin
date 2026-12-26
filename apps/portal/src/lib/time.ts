// Share one pair per render so the next render picks up the current locale and time zone.
export function createTimeFormatters(locale: string) {
  let relative: Intl.RelativeTimeFormat | undefined;
  let absolute: Intl.DateTimeFormat | undefined;

  return {
    relativeTime(value: string): string {
      const ts = Date.parse(value);
      if (!Number.isFinite(ts)) return value;
      const minutes = Math.round((ts - Date.now()) / 60000);
      relative ??= new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
      if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
      if (Math.abs(minutes) < 1440) return relative.format(Math.round(minutes / 60), 'hour');
      return relative.format(Math.round(minutes / 1440), 'day');
    },

    absoluteTime(value: string): string {
      const ts = Date.parse(value);
      if (!Number.isFinite(ts)) return value;
      absolute ??= new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
      return absolute.format(ts);
    },
  };
}

export function relativeTime(value: string, locale: string): string {
  return createTimeFormatters(locale).relativeTime(value);
}

export function absoluteTime(value: string, locale: string): string {
  return createTimeFormatters(locale).absoluteTime(value);
}
