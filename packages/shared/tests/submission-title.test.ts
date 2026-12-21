import { expect, it } from 'bun:test';
import { submissionTitle } from '../src/submission-title';
import { SUPPORTED_LOCALES } from '../src/types';
import { categoryFormText } from '../src/category-form-text';

it('prefers explicit titles and distinguishes written feedback from a rating comment', () => {
  const fields = { description: '  A\n great idea ', rating: 2 };
  expect(submissionTitle('rating', { ...fields, title: ' My title ' })).toBe('My title');
  expect(submissionTitle('rating', fields)).toBe('2/5 — A great idea');
  expect(submissionTitle('feedback', fields)).toBe('A great idea');
  expect(submissionTitle('custom', fields)).toBe('');
  expect(submissionTitle('feedback', { description: '👍' })).toBe('👍');
});

it('bounds generated excerpts at a whole word or Unicode character', () => {
  const summary = (description: string) => submissionTitle('feedback', { description });
  expect(summary('word '.repeat(17))).toBe('word '.repeat(16).trim() + '…');
  expect(summary('😃'.repeat(80))).toBe('😃'.repeat(80));
  expect(summary('😃'.repeat(81))).toBe('😃'.repeat(79) + '…');
});

it.each(SUPPORTED_LOCALES)(
  'has localized rating summaries and form text for %s',
  (reporterLocale) => {
    expect(submissionTitle('rating', { rating: 4, reporterLocale })).toMatch(/^.+ — 4\/5$/);
    expect(Object.keys(categoryFormText[reporterLocale])).toEqual(Object.keys(categoryFormText.en));
    expect(categoryFormText[reporterLocale].stars).toContain('{count}');
  }
);
