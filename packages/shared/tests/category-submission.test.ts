import { expect, it } from 'bun:test';
import { defaultCategorySettings } from '../src/categories';
import { normalizeCategorySubmission } from '../src/category-submission';

const [bug, feature, feedback, rating] = defaultCategorySettings().categories;
const metadata = {
  timestamp: 'client',
  url: 'private',
  title: 'private',
  timezone: 'private',
  storageKeys: { cookies: ['private'], localStorage: [], sessionStorage: [] },
};
it('rejects stale routing, hidden fields, invalid scores and absent required media', () => {
  expect(
    normalizeCategorySubmission(
      rating,
      { metadata, rating: 5, expectedDestination: 'reports' },
      false
    )
  ).toMatchObject({ success: false, code: 'INVALID_DESTINATION' });
  for (const data of [
    { expectedDestination: 'reports', rating: 5 },
    { rating: 1, reporterName: 'private' },
    { rating: 0 },
    { rating: 1.5 },
    {},
  ]) {
    expect(normalizeCategorySubmission(rating, { metadata, ...data }, false).success).toBe(false);
  }
  expect(
    normalizeCategorySubmission(
      { ...feature, fields: { ...feature.fields, media: 'required' } },
      { metadata, title: 'Valid' },
      false
    ).success
  ).toBe(false);
  expect(normalizeCategorySubmission(bug, { metadata, title: ' abc ' }, true).success).toBe(false);
  expect(normalizeCategorySubmission(feedback, { metadata, description: ' ' }, true).success).toBe(
    false
  );
});
it('strips supplied technical context independently of destination', () => {
  const rect = { x: 0, y: 0, width: 1, height: 1 };
  const result = normalizeCategorySubmission(
    { ...feedback, destination: 'reports' },
    {
      metadata,
      description: 'OK',
      rating: 2,
      annotations: {
        version: 1,
        pageMarks: [
          {
            filename: 'image.png',
            page: {
              url: 'private',
              scrollX: 0,
              scrollY: 1,
              viewportWidth: 640,
              viewportHeight: 480,
              devicePixelRatio: 2,
            },
            marks: [{ rect, number: 1, note: 'Here', element: { selector: 'private', tag: 'p' } }],
          },
        ],
      },
    },
    true
  );
  if (!result.success) throw new Error(result.error);
  expect(result.value.title).toBe('OK');
  expect(result.value.annotations?.pageMarks).toEqual([
    { filename: 'image.png', marks: [{ rect, number: 1, note: 'Here' }] },
  ]);
  expect(JSON.stringify(result.value)).not.toContain('private');
  expect(Object.keys(result.value.metadata)).toEqual(['timestamp']);
});
it('keeps enabled diagnostics and accepts legacy reports without a category', () => {
  const data = { metadata, title: 'Legacy title' };
  expect(normalizeCategorySubmission(bug, data, false)).toMatchObject({
    success: true,
    value: { metadata },
  });
  expect(normalizeCategorySubmission(undefined, data, false)).toMatchObject({
    success: true,
    value: { title: data.title, metadata },
  });
});

it('strips technical context from custom Feedback even with diagnostics enabled', () => {
  const category = { ...bug, preset: 'custom' as const, destination: 'feedback' as const };
  const result = normalizeCategorySubmission(category, { title: 'Feedback', metadata }, false);
  if (!result.success) throw new Error(result.error);
  expect(result.value.originalDestination).toBe('feedback');
  expect(Object.keys(result.value.metadata)).toEqual(['timestamp']);
});
