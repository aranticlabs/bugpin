import { isRating, ratingError } from '@shared/ratings';
import {
  getDefaultPriorityId,
  getDefaultStatusId,
  type LocaleCode,
  type Report,
  type ReportSource,
  type PrioritySettings,
  type WorkflowSettings,
} from '@shared/types';
import { Result } from '../utils/result.js';

interface IntakeCategory {
  id: string;
  label: string;
  preset: NonNullable<Report['originalCategoryPreset']>;
  destination: 'reports' | 'feedback';
  fields: { rating: 'hidden' | 'optional' | 'required' };
}

export const intakeCategories = {
  async select(
    _projectId: string,
    categoryId: string | undefined,
    source: ReportSource
  ): Promise<Result<IntakeCategory | undefined>> {
    const id = categoryId ?? 'bug-report';
    if (id === 'bug-report')
      return Result.ok({
        id,
        label: 'Bug Report',
        preset: id,
        destination: 'reports',
        fields: { rating: 'hidden' },
      });
    if (source === 'manual') {
      if (id === 'rating')
        return Result.ok({
          id,
          label: 'Product Rating',
          preset: id,
          destination: 'feedback',
          fields: { rating: 'required' },
        });
      if (id === 'feedback')
        return Result.ok({
          id,
          label: 'General Feedback',
          preset: id,
          destination: 'feedback',
          fields: { rating: 'optional' },
        });
      if (id === 'feature-request' || id === 'question')
        return Result.ok({
          id,
          label: id === 'question' ? 'Question' : 'Feature Request',
          preset: id === 'question' ? 'custom' : id,
          destination: 'reports',
          fields: { rating: 'hidden' },
        });
    }
    return Result.fail('Category unavailable', 'INVALID_CATEGORY');
  },
};

const ratingTitles: Record<LocaleCode, string> = {
  en: 'Product rating',
  de: 'Produktbewertung',
  fr: 'Évaluation du produit',
  nl: 'Productbeoordeling',
  es: 'Valoración del producto',
  it: 'Valutazione del prodotto',
  ja: '製品評価',
  'pt-BR': 'Avaliação do produto',
  zh: '产品评分',
};

function excerpt(message: string): string {
  const chars = Array.from(message.replace(/\s+/gu, ' '));
  if (chars.length <= 80) return chars.join('');
  const prefix = chars.slice(0, 79).join('');
  return (chars[79] === ' ' ? prefix : prefix.replace(/ [^ ]*$/, '')).trimEnd() + '…';
}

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
  expectedDestination?: 'reports' | 'feedback';
  categoryId?: string;
  rating?: number;
  submissionId?: string;
  description?: string;
}

export async function resolveIntake(
  projectId: string,
  source: ReportSource,
  input: SubmissionInput,
  locale: LocaleCode = 'en'
) {
  const selected = await intakeCategories.select(projectId, input.categoryId, source);
  if (!selected.success) return selected;
  const category = selected.value;
  const originalDestination = category?.destination ?? 'reports';
  if (input.expectedDestination !== undefined && input.expectedDestination !== originalDestination)
    return Result.fail<never>('Category destination changed', 'INVALID_DESTINATION');
  const preset = category?.preset;
  const rule = preset === 'rating' ? 'required' : (category?.fields.rating ?? 'hidden');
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
  let title = input.title?.trim();
  if (input.title === undefined && preset === 'rating') {
    title = description
      ? `${rating}/5 — ${excerpt(description)}`
      : `${ratingTitles[locale]} — ${rating}/5`;
  } else if (input.title === undefined && preset === 'feedback' && description) {
    title = excerpt(description);
  } else if (!title || title.length < 4) {
    return Result.fail<never>('Title must be at least 4 characters', 'INVALID_TITLE');
  }
  return Result.ok({
    title,
    rating,
    categoryId: category?.id,
    originalCategoryId: category?.id,
    originalCategoryLabel: category?.label,
    originalCategoryPreset: preset,
    originalDestination,
    reviewedAt:
      originalDestination === 'feedback' && preset === 'rating' && !description
        ? new Date().toISOString()
        : undefined,
    submissionId: input.submissionId,
  });
}
