import { afterEach, expect, it, vi } from 'vitest';
import { absoluteTime, createTimeFormatters, relativeTime } from '../src/lib/time';

const timestamp = '2026-03-01T10:00:00Z';

afterEach(() => {
  vi.unstubAllEnvs();
});

it('shares formatters across rows but reads the clock for each label', () => {
  const { RelativeTimeFormat, DateTimeFormat } = Intl;
  const relative = vi.spyOn(Intl, 'RelativeTimeFormat').mockImplementation(function (...args) {
    return new RelativeTimeFormat(...args);
  });
  const absolute = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (...args) {
    return new DateTimeFormat(...args);
  });
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(timestamp) + 60000);
  const time = createTimeFormatters('en');
  expect(time.relativeTime(timestamp)).toBe('1 minute ago');
  const title = time.absoluteTime(timestamp);

  now.mockReturnValue(Date.parse(timestamp) + 60 * 60000);
  expect(time.relativeTime(timestamp)).toBe('1 hour ago');
  expect(time.absoluteTime('2026-03-02T10:00:00Z')).not.toBe(title);
  expect(relative).toHaveBeenCalledTimes(1);
  expect(absolute).toHaveBeenCalledTimes(1);
});

it('uses the current language and preserves rounding across unit boundaries', () => {
  const now = vi.spyOn(Date, 'now');
  for (const locale of ['en', 'de', 'ja', 'en']) {
    const time = createTimeFormatters(locale);
    const expected = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    now.mockReturnValue(Date.parse(timestamp) - 59 * 60000);
    expect(time.relativeTime(timestamp)).toBe(expected.format(59, 'minute'));
    now.mockReturnValue(Date.parse(timestamp) + 1439 * 60000);
    expect(time.relativeTime(timestamp)).toBe(expected.format(-24, 'hour'));
    now.mockReturnValue(Date.parse(timestamp) + 1440 * 60000);
    expect(time.relativeTime(timestamp)).toBe(expected.format(-1, 'day'));
    expect(time.absoluteTime(timestamp)).toBe(
      new Date(timestamp).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
    );
  }
});

it('picks up a change in the default time zone on the next render', () => {
  vi.stubEnv('TZ', 'UTC');
  const utc = createTimeFormatters('en').absoluteTime(timestamp);
  vi.stubEnv('TZ', 'Asia/Tokyo');
  const tokyo = createTimeFormatters('en').absoluteTime(timestamp);
  expect(tokyo).not.toBe(utc);
  expect(tokyo).toBe(absoluteTime(timestamp, 'en'));
});

it('leaves invalid timestamps unchanged before looking up the locale', () => {
  const time = createTimeFormatters('invalid_locale');
  for (const value of ['', 'not a date']) {
    expect(time.relativeTime(value)).toBe(value);
    expect(time.absoluteTime(value)).toBe(value);
    expect(relativeTime(value, 'invalid_locale')).toBe(value);
    expect(absoluteTime(value, 'invalid_locale')).toBe(value);
  }
});
