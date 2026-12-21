import { isRating, ratingError } from './ratings';
import { CATEGORY_FIELDS, type CategoryField, type CategoryItem } from './categories';
import type { LocaleCode, ReportSource, ReportMetadata, SubmittedReportAnnotations } from './types';
import { withoutPageContext } from './page-marks';
import { submissionTitle } from './submission-title';

export function fieldRule(category: CategoryItem | undefined, field: CategoryField) {
  const preset = category?.preset ?? 'bug-report';
  if (
    (field === 'title' && preset !== 'feedback' && preset !== 'rating') ||
    (field === 'description' && preset === 'feedback') ||
    (field === 'rating' && preset === 'rating')
  )
    return 'required';
  return category?.fields[field] ?? (field === 'rating' ? 'hidden' : 'optional');
}

interface IntakeFields {
  title?: string;
  description?: string;
  priority?: string;
  reporterName?: string;
  reporterEmail?: string;
  reporterLocale?: LocaleCode;
  rating?: number;
  expectedDestination?: string;
  metadata: ReportMetadata;
  annotations?: SubmittedReportAnnotations;
}

export function validateSubmission(
  category: CategoryItem | undefined,
  input: Omit<IntakeFields, 'metadata'>,
  context: { source: ReportSource; hasFiles: boolean; hasMedia: boolean; legacyWidget?: boolean }
) {
  const { legacyWidget } = context;
  const invalid = (error: string, code: string) => ({ success: false, error, code }) as const;
  const originalDestination = category?.destination ?? 'reports';
  if (input.expectedDestination !== undefined && input.expectedDestination !== originalDestination)
    return invalid('Category destination changed', 'INVALID_DESTINATION');
  const preset = category?.preset;
  const rule = fieldRule(category, 'rating');
  const error = ratingError(input.rating, legacyWidget && rule === 'required' ? 'optional' : rule);
  if (error)
    return invalid(
      error === 'required'
        ? 'Rating required'
        : error === 'hidden'
          ? 'Rating disabled'
          : 'Expected one to five stars',
      'INVALID_RATING'
    );
  const rating = isRating(input.rating) ? input.rating : undefined;
  const description = input.description?.trim();
  if (preset === 'feedback' && !description)
    return invalid('Message required', 'INVALID_DESCRIPTION');
  const title = submissionTitle(preset ?? 'bug-report', input);
  if (!title || (input.title !== undefined && input.title.trim().length < 4))
    return invalid('Title must be at least 4 characters', 'INVALID_TITLE');
  const fields: Record<CategoryField, boolean> = {
    title: !!input.title?.trim(),
    description: !!input.description?.trim(),
    email: !!input.reporterEmail?.trim(),
    name: !!input.reporterName?.trim(),
    priority: !!input.priority,
    media: fieldRule(category, 'media') === 'required' ? context.hasMedia : context.hasFiles,
    rating: input.rating !== undefined,
  };
  for (const field of CATEGORY_FIELDS) {
    // Portal identity always comes from the signed-in account.
    if (context.source === 'portal' && (field === 'name' || field === 'email')) continue;
    const rule = fieldRule(category, field);
    if (
      (!legacyWidget && rule === 'required' && !fields[field]) ||
      (rule === 'hidden' && fields[field])
    ) {
      return invalid(field + ' is ' + rule, 'INVALID_CATEGORY_FIELD');
    }
  }
  return { success: true, value: { title, rating, originalDestination } } as const;
}

export function normalizeCategorySubmission(
  category: CategoryItem | undefined,
  data: IntakeFields,
  hasMedia: boolean,
  legacyWidget = false
) {
  const validated = validateSubmission(category, data, {
    source: 'widget',
    hasFiles: hasMedia,
    hasMedia,
    legacyWidget,
  });
  if (!validated.success) return validated;
  if (data.title && data.title.length > 200) {
    return {
      success: false,
      code: 'INVALID_TITLE',
      error: 'Title must be between 4 and 200 characters',
    } as const;
  }
  const diagnostics = category ? category.destination === 'reports' && category.diagnostics : true;
  const annotations = data.annotations;
  return {
    success: true,
    value: {
      ...validated.value,
      metadata: diagnostics ? data.metadata : { timestamp: new Date().toISOString() },
      annotations:
        !diagnostics && annotations?.pageMarks
          ? {
              ...annotations,
              pageMarks: annotations.pageMarks.map((group) => ({
                filename: group.filename,
                ...withoutPageContext(group),
              })),
            }
          : annotations,
    },
  } as const;
}
