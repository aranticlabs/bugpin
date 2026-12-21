import { expect, it } from 'bun:test';
import {
  categoryDestinationConflicts,
  matchesPresetDestination,
  toCategoryCatalog,
  defaultCategorySettings,
  localizeCategory,
  publicCategories,
  SUPPORTED_LOCALES,
} from '../src/types';

it('ships the four starting forms, destinations and localized public copy', () => {
  const settings = defaultCategorySettings();
  expect(publicCategories(settings).map((item) => item.id)).toEqual(['bug-report']);
  expect(
    settings.categories.map((item) => [item.id, item.preset, item.destination, item.diagnostics])
  ).toEqual([
    ['bug-report', 'bug-report', 'reports', true],
    ['feature-request', 'feature-request', 'reports', false],
    ['feedback', 'feedback', 'feedback', false],
    ['rating', 'rating', 'feedback', false],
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

it('binds each built-in preset independently of the category ID', () => {
  for (const item of defaultCategorySettings().categories) {
    expect(matchesPresetDestination(item)).toBe(true);
    const changed = {
      ...item,
      id: 'copy',
      destination: item.destination === 'feedback' ? ('reports' as const) : ('feedback' as const),
    };
    expect(matchesPresetDestination(changed)).toBe(false);
    expect(categoryDestinationConflicts([changed], [])).toEqual([
      {
        id: 'copy',
        preset: item.preset,
        destination: changed.destination,
        expected: item.destination,
        reason: 'preset',
      },
    ]);
  }
});

it('locks custom destinations across catalogs, archives, resets and ID reuse, allowing new IDs', () => {
  const item = {
    ...defaultCategorySettings().categories[0],
    id: 'support',
    preset: 'custom' as const,
  };
  const moved = { ...item, destination: 'feedback' as const };
  const archived = { ...item, archived: true };
  const conflict = {
    id: item.id,
    preset: item.preset,
    destination: 'feedback',
    expected: 'reports',
    reason: 'locked',
  } as const;
  expect(categoryDestinationConflicts([archived, moved], [])).toEqual([conflict]);
  expect(categoryDestinationConflicts([moved], [archived])).toEqual([conflict]);
  expect(categoryDestinationConflicts([], [item])).toEqual([]);
  expect(
    categoryDestinationConflicts([moved], [{ id: item.id, destination: item.destination }])
  ).toEqual([conflict]);
  expect(categoryDestinationConflicts([{ ...moved, id: 'copy' }], [item])).toEqual([]);
  expect(categoryDestinationConflicts([{ ...item, preset: 'rating' }], [item])[0].reason).toBe(
    'preset'
  );
  expect(categoryDestinationConflicts([{ ...moved, preset: 'rating' }], [item])[0].reason).toBe(
    'locked'
  );
  expect(categoryDestinationConflicts([{ ...item, preset: 'feature-request' }], [item])).toEqual(
    []
  );
});

it('keeps historical Question records and custom translations without offering built-in copy', () => {
  const settings = defaultCategorySettings();
  const historical = {
    ...settings.categories[0],
    id: 'question',
    preset: 'custom' as const,
    label: 'Question',
    icon: 'question' as const,
    archived: true,
    translations: { de: { label: 'Anfrage' } },
  };
  settings.categories.push(historical);
  const catalog = toCategoryCatalog(settings);
  const saved = catalog.categories.at(-1)!;
  expect(saved).toMatchObject({
    archived: true,
    id: 'question',
    icon: 'question',
    portalVisible: true,
  });
  expect(saved).not.toHaveProperty('public');
  expect(localizeCategory(saved, 'de').label).toBe('Anfrage');
  expect(localizeCategory(saved, 'nl').label).toBe('Question');
  expect(historical).toHaveProperty('public', true);
});
