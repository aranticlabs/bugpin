import type { CategoryItem } from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { fieldRule } from '@shared/category-submission';
import { withoutPageContext } from '@shared/page-marks';
import { ratingError, type Rating } from '@shared/ratings';
import type { SubmitReportInput } from '../api/submit';
import type { FormData } from '../components/WidgetDialog';
import type { CapturedMedia } from '../components/ScreenshotManager';
import type { WidgetConfig } from '../config';
import {
  captureContext,
  clearUserActivity,
  startErrorCapture,
  startUserActivityCapture,
  stopUserActivityCapture,
} from '../capture/context.js';
import { getLocale, t } from '../i18n';

export interface InvitationAttribution {
  invitationId?: string;
  invitationQuestion: string;
}

export interface Entry {
  category?: string;
  invitation?: InvitationAttribution;
  rating?: Rating;
  accepted?: boolean;
  invalid?: boolean;
}

export function openInvitation(
  category: string,
  invitation: InvitationAttribution,
  rating?: Rating
): boolean {
  const detail: Entry = { category, invitation, rating };
  document.dispatchEvent(new CustomEvent('bugpin:open', { detail }));
  return !!detail.accepted;
}

export function completed(
  category: CategoryItem,
  rating: Rating | undefined,
  invitation: InvitationAttribution | undefined,
  queued: boolean
) {
  document.dispatchEvent(
    new CustomEvent('bugpin:submitted', {
      detail: {
        categoryId: category.id,
        preset: category.preset,
        rating,
        invitationId: invitation?.invitationId,
        queued,
      },
    })
  );
}

export function publicForms(config: WidgetConfig, mediaOnly = false) {
  return config.categories?.filter(
    (c) => c.public && !c.archived && (!mediaOnly || c.fields.media !== 'hidden')
  );
}

export function configureDiagnostics(config: WidgetConfig) {
  const diagnostics = publicForms(config)?.some((c) => c.diagnostics) ?? !config.configUnavailable;
  startErrorCapture({
    consoleCapture: diagnostics && config.enableConsoleCapture,
    networkCapture: diagnostics && config.enableNetworkCapture,
  });
  if (diagnostics && config.userActivityCapture === 'automatic') {
    startUserActivityCapture();
  } else {
    stopUserActivityCapture();
    clearUserActivity();
  }
}

export function validateFields(
  category: CategoryItem | undefined,
  form: Partial<FormData>,
  hasMedia: boolean
) {
  const text = categoryFormText[getLocale()];
  const errors: Partial<Record<keyof FormData | 'media', string>> = {};
  const title = form.title?.trim();
  if (fieldRule(category, 'title') === 'required' && !title)
    errors.title = t('validation.title.required');
  else if (fieldRule(category, 'title') !== 'hidden' && title && title.length < 4)
    errors.title = t('validation.title.minLength');
  if (fieldRule(category, 'description') === 'required' && !form.description?.trim())
    errors.description = text.required;
  if (fieldRule(category, 'name') === 'required' && !form.reporterName?.trim())
    errors.reporterName = text.required;
  if (fieldRule(category, 'email') === 'required' && !form.reporterEmail?.trim())
    errors.reporterEmail = text.required;
  else if (
    fieldRule(category, 'email') !== 'hidden' &&
    form.reporterEmail &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.reporterEmail)
  )
    errors.reporterEmail = t('validation.email.invalid');
  if (fieldRule(category, 'priority') === 'required' && !form.priority)
    errors.priority = text.required;
  if (
    fieldRule(category, 'rating') !== 'hidden' &&
    ratingError(form.rating, fieldRule(category, 'rating'))
  )
    errors.rating = text.required;
  if (fieldRule(category, 'media') === 'required' && !hasMedia) errors.media = text.mediaRequired;
  return errors;
}

export function privateMedia(items: CapturedMedia[]): CapturedMedia[] {
  return items.map(({ imagePixelRatio: _ratio, ...item }) =>
    item.pageMarks ? { ...item, pageMarks: withoutPageContext(item.pageMarks) } : item
  );
}

export function categoryInput(
  config: WidgetConfig,
  category: CategoryItem | undefined,
  form: Partial<FormData>,
  invitation?: InvitationAttribution,
  capture: typeof captureContext | null = captureContext
): SubmitReportInput {
  return {
    apiKey: config.apiKey,
    ownerEmail: config.reporterEmail?.trim().toLowerCase() || undefined,
    serverUrl: config.serverUrl,
    categoryId: category?.id,
    expectedDestination: category?.destination,
    locale: getLocale(),
    invitationId: invitation?.invitationId,
    invitationQuestion: invitation?.invitationQuestion,
    title: fieldRule(category, 'title') !== 'hidden' ? form.title?.trim() || undefined : undefined,
    description: fieldRule(category, 'description') !== 'hidden' ? form.description : undefined,
    reporterName:
      fieldRule(category, 'name') !== 'hidden' ? form.reporterName || undefined : undefined,
    reporterEmail:
      fieldRule(category, 'email') !== 'hidden' ? form.reporterEmail || undefined : undefined,
    priority:
      fieldRule(category, 'priority') !== 'hidden' &&
      (config.dialogShowPriority || fieldRule(category, 'priority') === 'required')
        ? form.priority
        : undefined,
    rating: fieldRule(category, 'rating') !== 'hidden' ? form.rating : undefined,
    metadata:
      capture && (category ? category.diagnostics : !config.categories && !config.configUnavailable)
        ? capture({
            consoleCapture: config.enableConsoleCapture,
            networkCapture: config.enableNetworkCapture,
            storageKeysCapture: config.enableStorageKeysCapture,
            userActivityCapture: config.userActivityCapture === 'automatic',
          })
        : undefined,
  };
}

export function submissionSuccess(preset?: CategoryItem['preset']) {
  const text = categoryFormText[getLocale()];
  switch (preset) {
    case 'feature-request':
      return text.requestSent;
    case 'custom':
      return text.messageSent;
    case 'rating':
      return text.rated;
    case 'feedback':
      return text.done;
    default:
      return t('toast.success.submit');
  }
}
