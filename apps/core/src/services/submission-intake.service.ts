import { CATEGORY_FIELDS, type CategoryItem, type CategoryField } from '@shared/categories';
import { fieldRule } from '@shared/category-submission';
import { submissionTitle } from '@shared/submission-title';
import { isRating, ratingError } from '@shared/ratings';
import {
  getDefaultPriorityId,
  getDefaultStatusId,
  type LocaleCode,
  type ReportSource,
  type PrioritySettings,
  type WorkflowSettings,
} from '@shared/types';
import { Result } from '../utils/result.js';
import { categoriesService, submissionCategory } from './categories.service.js';

export function intakeWorkflow(
  source: ReportSource,
  destination: 'reports' | 'feedback',
  workflow: WorkflowSettings,
  priorities: PrioritySettings,
  submitted?: string
): Result<{ status?: string; priority?: string }> {
  const available = (id: string) =>
    priorities.priorities.some((item) => item.id === id && !item.archived);
  const explicit = submitted && available(submitted) ? submitted : undefined;
  if (submitted !== undefined && !explicit && source !== 'widget')
    return Result.fail(`Invalid priority: "${submitted}"`, 'INVALID_PRIORITY');
  if (destination === 'feedback') return Result.ok({ priority: explicit });
  const status = getDefaultStatusId(workflow);
  if (!workflow.statuses.some((item) => item.id === status && !item.archived))
    return Result.fail('No active workflow status', 'INVALID_STATUS');
  const priority = explicit ?? getDefaultPriorityId(priorities);
  if (!available(priority)) return Result.fail('No active priority', 'INVALID_PRIORITY');
  return Result.ok({ status, priority });
}

export interface SubmissionInput {
  title?: string;
  priority?: string;
  reporterName?: string;
  reporterEmail?: string;
  expectedDestination?: 'reports' | 'feedback';
  categoryId?: string;
  rating?: number;
  submissionId?: string;
  description?: string;
}

interface SubmissionFiles {
  hasFiles: boolean;
  hasMedia: boolean;
}

export async function resolveIntake(
  projectId: string,
  source: ReportSource,
  input: SubmissionInput,
  locale: LocaleCode = 'en',
  files: SubmissionFiles = { hasFiles: false, hasMedia: false }
) {
  const selected = await categoriesService.select(projectId, input.categoryId, source);
  if (!selected.success) return selected;
  return selectedIntake(selected.value, input, locale, source, files);
}

export function selectedIntake(
  category: CategoryItem | undefined,
  input: SubmissionInput,
  locale: LocaleCode = 'en',
  source: ReportSource,
  files: SubmissionFiles
) {
  const originalDestination = category?.destination ?? 'reports';
  if (input.expectedDestination !== undefined && input.expectedDestination !== originalDestination)
    return Result.fail<never>('Category destination changed', 'INVALID_DESTINATION');
  const preset = category?.preset;
  const rule = fieldRule(category, 'rating');
  const error = ratingError(input.rating, rule);
  if (error)
    return Result.fail<never>(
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
    return Result.fail<never>('Message required', 'INVALID_DESCRIPTION');
  const title = submissionTitle(preset ?? 'bug-report', { ...input, reporterLocale: locale });
  if (!title || (input.title !== undefined && input.title.trim().length < 4))
    return Result.fail<never>('Title must be at least 4 characters', 'INVALID_TITLE');
  if (category && source !== 'widget') {
    const present: Record<CategoryField, boolean> = {
      title: !!input.title?.trim(),
      description: !!description,
      priority: !!input.priority,
      name: !!input.reporterName?.trim(),
      email: !!input.reporterEmail?.trim(),
      media: fieldRule(category, 'media') === 'required' ? files.hasMedia : files.hasFiles,
      rating: rating !== undefined,
    };
    for (const field of CATEGORY_FIELDS) {
      // Portal identity always comes from the signed-in account.
      if (source === 'portal' && (field === 'name' || field === 'email')) continue;
      const rule = fieldRule(category, field);
      if ((rule === 'hidden' && present[field]) || (rule === 'required' && !present[field]))
        return Result.fail<never>(field + ' is ' + rule, 'INVALID_CATEGORY_FIELD');
    }
  }
  return Result.ok({
    title,
    rating,
    ...submissionCategory(category),
    originalDestination,
    reviewedAt:
      originalDestination === 'feedback' && preset === 'rating' && !description
        ? new Date().toISOString()
        : undefined,
    submissionId: input.submissionId,
  });
}
