import { expect, it } from 'bun:test';
import { isRating, RATINGS, ratingError } from '../src/ratings';

it('distinguishes no rating from a single star and enforces the configured rule', () => {
  expect(ratingError(undefined, 'optional')).toBeUndefined();
  expect(ratingError(undefined, 'hidden')).toBeUndefined();
  expect(ratingError(undefined, 'required')).toBe('required');
  for (const score of RATINGS) {
    expect(isRating(score)).toBe(true);
    expect(ratingError(score, 'hidden')).toBe('hidden');
    expect(ratingError(score, 'required')).toBeUndefined();
    expect(ratingError(score, 'optional')).toBeUndefined();
  }
  for (const score of [null, true, '4', {}, [1], 0, 6, 2.5, Infinity, NaN]) {
    expect(ratingError(score, 'optional')).toBe('invalid');
  }
});
