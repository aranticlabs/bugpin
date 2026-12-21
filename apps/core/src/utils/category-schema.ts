import { z } from 'zod';
import {
  CATEGORY_ICONS,
  CATEGORY_PRESETS,
  CATEGORY_FIELDS,
  categoryForm,
  matchesPresetDestination,
} from '@shared/categories';
import { SUPPORTED_LOCALES, WORKFLOW_COLORS, WORKFLOW_ID_PATTERN } from '@shared/types';

const id = z
  .string()
  .regex(WORKFLOW_ID_PATTERN)
  .refine((value) => value !== 'uncategorized', 'Reserved category ID');
const label = z.string().trim().max(60);
const description = z.string().trim().max(200);
const translation = z.strictObject({
  label: label.min(1, 'Enter a translated label or omit it to use the fallback.').optional(),
  description: description
    .min(1, 'Enter a translated description or omit it to use the fallback.')
    .optional(),
});
const locales = SUPPORTED_LOCALES.filter((locale) => locale !== 'en');
const category = z
  .strictObject({
    id,
    label: label.min(1, 'Enter an English category label.'),
    description,
    portalVisible: z.boolean(),
    archived: z.boolean().optional(),
    preset: z.enum(CATEGORY_PRESETS),
    color: z.enum(WORKFLOW_COLORS),
    icon: z.enum(CATEGORY_ICONS),
    destination: z.enum(['reports', 'feedback']),
    diagnostics: z.boolean(),
    fields: z.record(z.enum(CATEGORY_FIELDS), z.enum(['hidden', 'optional', 'required'])),
    translations: z.partialRecord(z.enum(locales), translation).optional(),
  })
  .refine(matchesPresetDestination, 'Choose a destination that matches the category preset.')
  .refine((item) => {
    const minimum = categoryForm(item.preset).fields;
    return CATEGORY_FIELDS.every(
      (field) => minimum[field] !== 'required' || item.fields[field] === 'required'
    );
  }, 'Keep the required fields for this preset.');

export const categorySettingsSchema = z
  .strictObject({
    defaultCategoryId: id,
    categories: z
      .array(category)
      .min(1)
      .refine(
        (items) => items.filter((item) => !item.archived).length <= 50,
        'Keep at most 50 active categories.'
      ),
  })
  .refine(
    (settings) =>
      new Set(settings.categories.map((item) => item.id)).size === settings.categories.length,
    'Category IDs must be unique.'
  )
  .refine(
    (settings) =>
      settings.categories.some(
        (item) => item.id === settings.defaultCategoryId && item.portalVisible && !item.archived
      ),
    'Choose an active category visible in the Reporter Portal as the default.'
  );
