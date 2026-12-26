import { expect, it } from 'vitest';
import { toCategoryCatalog, type CatalogCategory } from '@shared/categories';
import { categoryOptions } from '../../src/hooks/useReportCategories';

const base = toCategoryCatalog().categories[0];

function catalog(...categories: CatalogCategory[]) {
  return { categories, defaultCategoryId: categories[0].id };
}

const projects = [
  { id: 'a', name: 'Alpha', isActive: true },
  { id: 'b', name: 'Beta', isActive: true },
  { id: 'c', name: 'Gamma', isActive: true },
];

it('disambiguates distinct IDs only when their complete grouped labels match', () => {
  const bundle = {
    categories: catalog(base),
    projectCategories: {
      b: catalog({ ...base, label: 'Issue' }, { ...base, id: 'local' }),
      c: catalog(base, { ...base, id: 'combined', label: 'Bug Report / Issue' }),
    },
  };

  expect(categoryOptions(bundle, '', projects)).toEqual([
    { id: base.id, label: 'Bug Report / Issue (Alpha, Beta, Gamma)' },
    { id: 'local', label: 'Bug Report' },
    { id: 'combined', label: 'Bug Report / Issue (Gamma)' },
  ]);
  expect(categoryOptions(bundle, 'b', projects)).toEqual([
    { id: base.id, label: 'Issue' },
    { id: 'local', label: 'Bug Report' },
  ]);
});

it('keeps inherited IDs together and distinguishes archived labels from active ones', () => {
  const archived = { ...base, archived: true, portalVisible: false };
  const bundle = {
    categories: catalog(base),
    projectCategories: {
      b: catalog(base, { ...archived, id: 'old-b' }),
      c: catalog(base, { ...archived, id: 'old-c' }),
    },
  };

  expect(categoryOptions(bundle, '', projects)).toEqual([
    { id: base.id, label: 'Bug Report' },
    { id: 'old-b', label: 'Bug Report (archived) (Beta)' },
    { id: 'old-c', label: 'Bug Report (archived) (Gamma)' },
  ]);
});

it('falls back to the category and project IDs when no project list is available', () => {
  const bundle = {
    categories: catalog(base),
    projectCategories: { b: catalog({ ...base, id: 'local' }) },
  };

  expect(categoryOptions(bundle, '')).toEqual([
    { id: base.id, label: 'Bug Report (bug-report)' },
    { id: 'local', label: 'Bug Report (b)' },
  ]);
});
