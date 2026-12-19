import type { CategoryItem } from '@shared/categories';
import { validateSubmission } from '@shared/category-submission';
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
  return selectedIntake(selected.value, input, locale, { source, ...files });
}

export function selectedIntake(
  category: CategoryItem | undefined,
  input: SubmissionInput,
  locale: LocaleCode = 'en',
  context: SubmissionFiles & { source: ReportSource },
  validated = validateSubmission(category, { ...input, reporterLocale: locale }, context)
) {
  if (!validated.success) return validated;
  const { title, rating, originalDestination } = validated.value;
  return Result.ok({
    title,
    rating,
    ...submissionCategory(category),
    originalDestination,
    reviewedAt:
      originalDestination === 'feedback' &&
      category?.preset === 'rating' &&
      !input.description?.trim()
        ? new Date().toISOString()
        : undefined,
    submissionId: input.submissionId,
  });
}
