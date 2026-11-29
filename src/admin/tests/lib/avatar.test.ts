import { describe, expect, it } from 'vitest';
import { AVATAR_PALETTE, getAvatarColor, getAvatarInitials } from '@shared-ui/lib/avatar';

describe('getAvatarInitials', () => {
  it('uses first and last name initials for multi-word names', () => {
    expect(getAvatarInitials('John Doe')).toBe('JD');
    expect(getAvatarInitials('Anna Maria Weber')).toBe('AW');
    expect(getAvatarInitials('  priya   shah  ')).toBe('PS');
  });

  it('uses the first letter for single-word names', () => {
    expect(getAvatarInitials('Admin')).toBe('A');
    expect(getAvatarInitials('alice')).toBe('A');
  });

  it('falls back to email initial or question mark', () => {
    expect(getAvatarInitials('', 'admin@example.com')).toBe('A');
    expect(getAvatarInitials(undefined, '  bob@example.com')).toBe('B');
    expect(getAvatarInitials('', '')).toBe('?');
    expect(getAvatarInitials(null, null)).toBe('?');
  });
});

describe('getAvatarColor', () => {
  it('returns an empty string when seed is missing', () => {
    expect(getAvatarColor()).toBe('');
    expect(getAvatarColor('')).toBe('');
    expect(getAvatarColor('   ')).toBe('');
  });

  it('deterministically maps a seed to a palette entry', () => {
    const first = getAvatarColor('user-123');
    const second = getAvatarColor('user-123');
    expect(first).toBe(second);
    expect(AVATAR_PALETTE).toContain(first);
  });

  it('distributes distinct user IDs across multiple colors', () => {
    const colors = new Set(
      Array.from({ length: 30 }, (_, index) => getAvatarColor(`usr_${index}`))
    );
    expect(colors.size).toBeGreaterThanOrEqual(4);
  });
});
