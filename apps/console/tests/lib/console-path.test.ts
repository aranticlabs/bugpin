import { describe, expect, it } from 'vitest';
import { consolePath } from '../../src/lib/consolePath';

describe('consolePath', () => {
  it('serves the Admin Console under /console', () => {
    expect(import.meta.env.BASE_URL).toBe('/console');
  });

  it.each([
    ['/', '/console/'],
    ['/login', '/console/login'],
    ['/settings/general', '/console/settings/general'],
    ['reports/abc', '/console/reports/abc'],
  ])('prefixes %s with the base path', (path, expected) => {
    expect(consolePath(path)).toBe(expected);
  });
});
