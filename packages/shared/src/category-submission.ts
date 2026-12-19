import { ratingError } from './ratings';
import type { CategoryField, CategoryItem } from './categories';
import type { LocaleCode, ReportMetadata, SubmittedReportAnnotations } from './types';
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

export function normalizeCategorySubmission(
  category: CategoryItem | undefined,
  data: IntakeFields,
  hasMedia: boolean
) {
  if (
    data.expectedDestination &&
    data.expectedDestination !== (category?.destination ?? 'reports')
  ) {
    return {
      success: false,
      code: 'CATEGORY_CHANGED',
      error: 'The category destination changed.',
    } as const;
  }
  if (ratingError(data.rating, fieldRule(category, 'rating'))) {
    return { success: false, code: 'INVALID_RATING', error: 'Select a valid rating' } as const;
  }
  const fields: Record<CategoryField, boolean> = {
    title: !!data.title?.trim(),
    description: !!data.description?.trim(),
    email: !!data.reporterEmail?.trim(),
    name: !!data.reporterName?.trim(),
    priority: !!data.priority,
    media: hasMedia,
    rating: data.rating !== undefined,
  };
  for (const field of Object.keys(fields) as CategoryField[]) {
    const rule = fieldRule(category, field);
    if ((rule === 'required' && !fields[field]) || (rule === 'hidden' && fields[field])) {
      return {
        success: false,
        code: 'INVALID_CATEGORY_FIELD',
        error: field + ' is ' + rule,
      } as const;
    }
  }
  if (data.title !== undefined && (data.title.trim().length < 4 || data.title.length > 200)) {
    return {
      success: false,
      code: 'INVALID_TITLE',
      error: 'Title must be between 4 and 200 characters',
    } as const;
  }
  const diagnostics = category?.diagnostics === true;
  const title = submissionTitle(category?.preset ?? 'bug-report', data);
  const annotations = data.annotations;
  return {
    success: true,
    value: {
      title,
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
