import { expect, it } from 'bun:test';
import {
  defaultCategorySettings,
  localizeCategory,
  publicCategories,
  SUPPORTED_LOCALES,
} from '../src/types';

it('ships the five starting forms, destinations and localized public copy', () => {
  const settings = defaultCategorySettings();
  expect(publicCategories(settings).map((item) => item.id)).toEqual(['bug-report']);
  expect(
    settings.categories.map((item) => [item.id, item.preset, item.destination, item.diagnostics])
  ).toEqual([
    ['bug-report', 'bug-report', 'reports', true],
    ['feature-request', 'feature-request', 'reports', false],
    ['feedback', 'feedback', 'feedback', false],
    ['rating', 'rating', 'feedback', false],
    ['question', 'custom', 'reports', false],
  ]);
  for (const item of settings.categories) {
    expect(item.archived).toBeFalsy();
    expect(Object.values(item.fields).filter((rule) => rule === 'required')).toHaveLength(1);
    for (const locale of SUPPORTED_LOCALES) {
      const localized = localizeCategory(item, locale);
      expect(localized.label).toBeTruthy();
      expect(localized.description).toBeTruthy();
      if (locale !== 'en') expect(localized.description).not.toBe(item.description);
      expect(localized.fields).toEqual(item.fields);
      expect(localized.id).toBe(item.id);
    }
  }
});

it('falls back per field, including renamed built-ins and custom translations', () => {
  const item = defaultCategorySettings().categories[0]!;
  item.label = 'Problem';
  item.translations = { de: { label: 'Störung' }, fr: { description: 'Précisions' } };
  expect(localizeCategory(item, 'de')).toMatchObject({
    label: 'Störung',
    description: 'Beschreibe, was schiefgelaufen ist.',
  });
  expect(localizeCategory(item, 'fr')).toMatchObject({
    label: 'Problem',
    description: 'Précisions',
  });
  expect(localizeCategory({ ...item, id: 'custom-id' }, 'nl')).toMatchObject({
    label: 'Problem',
    description: item.description,
  });
});
