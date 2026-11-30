import { securePortalBaseUrl } from '../utils/portal-url.js';
import { escapeHtml } from './template.service.js';
import type { AppSettings, EmailTemplateType, PriorityItem, WorkflowStatus } from '@shared/types';

export const REPORTER_TEMPLATE_TYPES: ReadonlySet<EmailTemplateType> = new Set<EmailTemplateType>([
  'reporterLogin',
  'reporterConfirmation',
  'reporterStatusChange',
  'reporterPriorityChange',
  'reporterAssignment',
  'reporterMessage',
]);

/** Reporters reach the instance on the portal host, which may differ from the Application URL */
export function emailAssetBaseUrl(
  type: EmailTemplateType,
  settings: Pick<AppSettings, 'appUrl' | 'portalBaseUrl'>
): string {
  return REPORTER_TEMPLATE_TYPES.has(type)
    ? securePortalBaseUrl(settings) || settings.appUrl
    : settings.appUrl;
}

/** Absolute http(s) URL of a path on the instance, or null without a usable base URL */
export function emailUrl(path: string, baseUrl: string | null | undefined): string | null {
  if (!baseUrl) return null;
  try {
    const url = new URL(path, baseUrl);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function iconHtml(name: string, baseUrl: string | null | undefined): string {
  const url = emailUrl(`/branding/email/${name}.png`, baseUrl);
  return url ? `<img src="${escapeHtml(url)}" width="16" height="16" alt="">` : '';
}

/** A status or priority as its workflow icon plus label; the label alone without an icon URL */
export function markHtml(
  kind: 'status' | 'priority',
  item: Pick<WorkflowStatus | PriorityItem, 'icon' | 'color'> | undefined,
  label: string,
  baseUrl: string | null | undefined
): string {
  const icon = item ? iconHtml(`${kind}-${item.icon}-${item.color}`, baseUrl) : '';
  return `<span class="mark">${icon}${escapeHtml(label)}</span>`;
}

export function fileRowsHtml(
  filenames: readonly string[],
  baseUrl: string | null | undefined
): string {
  const icon = iconHtml('file', baseUrl);
  return filenames.map((name) => `<p class="file">${icon}${escapeHtml(name)}</p>`).join('');
}
