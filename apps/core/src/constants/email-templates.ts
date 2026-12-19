import { defaultEmailTemplates as defaultsByLocale } from '../i18n/email-defaults/index.js';
import { CONSOLE_BASE_PATH } from '@shared/console-base-path';
import { reporterCopy } from '../i18n/reporter-copy.js';
import { formatReportDate, getPriorityLabel, getStatusLabel } from '../i18n/labels.js';
import { fileRowsHtml, markHtml, REPORTER_TEMPLATE_TYPES } from '../services/email-assets.js';
import {
  DEFAULT_PRIORITIES,
  DEFAULT_WORKFLOW_STATUSES,
  type EmailTemplateType,
  type LocaleCode,
} from '@shared/types';

export { defaultsByLocale as defaultEmailTemplates };

export const DEFAULT_BRAND_COLOR = '#02658D';

function darkenColor(hex: string, percent: number = 15): string {
  const color = hex.replace('#', '');
  const num = parseInt(color, 16);
  const r = Math.max(0, (num >> 16) - Math.round(255 * (percent / 100)));
  const g = Math.max(0, ((num >> 8) & 0x00ff) - Math.round(255 * (percent / 100)));
  const b = Math.max(0, (num & 0x0000ff) - Math.round(255 * (percent / 100)));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export function applyBrandColor(html: string, primaryColor: string): string {
  const hoverColor = darkenColor(primaryColor);
  return html
    .replace(/__BRAND_COLOR__/g, primaryColor)
    .replace(/__BRAND_COLOR_HOVER__/g, hoverColor);
}

interface SampleData extends Record<string, unknown> {
  reporter: Record<string, string>;
  report?: { status?: string; priority?: string; [key: string]: unknown };
  oldStatus?: string;
  newStatus?: string;
  oldPriority?: string;
  newPriority?: string;
}

export function getSampleDataForTemplate(
  templateType: EmailTemplateType,
  appName: string = 'BugPin',
  appUrl: string = 'https://example.com',
  locale: LocaleCode = 'en'
): SampleData {
  // Team emails are English, whatever the locale
  const teamDate = formatReportDate(new Date().toISOString(), 'en');
  const date = formatReportDate(new Date().toISOString(), locale);
  const status = (id: string) => getStatusLabel(id, locale);
  const priority = (id: string) => getPriorityLabel(id, locale);
  const baseData = {
    portal: { url: `${appUrl}/reporter-portal` },
    reporter: {
      loginUrl: `${appUrl}/reporter-portal/login#sample-login-token`,
      updateUrl: `${appUrl}/reporter-portal/login#sample-login-token`,
      unsubscribeUrl: `${appUrl}/api/portal/unsubscribe?t=sample-unsubscribe-token`,
      // The confirmation and message emails name their own action, as a real send does
      actionLabel:
        reporterCopy[locale][
          templateType === 'reporterConfirmation'
            ? 'track'
            : templateType === 'reporterMessage'
              ? 'reply'
              : 'view'
        ],
      portalDisplay: 'block',
      unsubscribeLabel: reporterCopy[locale].unsubscribe,
      unsubscribeDisplay: 'block',
    },
    app: {
      name: appName,
      url: appUrl,
    },
  };

  switch (templateType) {
    case 'newFeedback':
    case 'reporterActivity':
    case 'newReport':
    case 'statusChange':
    case 'priorityChange':
    case 'assignment':
    case 'reportDeleted':
      return {
        ...baseData,
        project: {
          name: 'Sample Project',
          contextDisplay: 'block',
        },
        report: {
          title: 'Button not working on checkout page',
          description:
            'When clicking the "Complete Purchase" button, nothing happens. The page stays the same and no error is shown.',
          status: 'open',
          statusFormatted: 'Open',
          priority: 'high',
          priorityFormatted: 'High',
          url: `${appUrl}${CONSOLE_BASE_PATH}/reports/sample-123`,
          pageUrl: 'https://example.com/checkout',
          createdAt: teamDate,
        },
        ...(templateType === 'statusChange' && {
          oldStatus: 'open',
          oldStatusFormatted: 'Open',
          newStatus: 'in_progress',
          newStatusFormatted: 'In Progress',
        }),
        ...(templateType === 'priorityChange' && {
          oldPriority: 'medium',
          oldPriorityFormatted: 'Medium',
          newPriority: 'high',
          newPriorityFormatted: 'High',
        }),
        ...(templateType === 'assignment' && {
          assignee: {
            name: 'John Doe',
            email: 'john@example.com',
          },
        }),
      };

    case 'invitation':
      return {
        ...baseData,
        inviter: {
          name: 'Jane Smith',
        },
        invite: {
          url: `${appUrl}${CONSOLE_BASE_PATH}/accept-invitation?token=sample-token-123`,
          expiresInDays: 7,
        },
      };

    case 'passwordReset':
      return {
        ...baseData,
        user: {
          name: 'Jane Smith',
        },
        reset: {
          url: `${appUrl}${CONSOLE_BASE_PATH}/reset-password?token=sample-token-123`,
          expiresInHours: 24,
        },
      };

    case 'reporterConfirmation':
      return {
        ...baseData,
        project: {
          name: 'Sample Project',
        },
        report: {
          portalUrl: `${appUrl}/reporter-portal/reports/sample-123`,
          title: 'Button not working on checkout page',
          description:
            'When clicking the "Complete Purchase" button, nothing happens. The page stays the same and no error is shown.',
          status: 'open',
          statusFormatted: status('open'),
          priority: 'high',
          priorityFormatted: priority('high'),
          createdAt: date,
        },
      };

    case 'reporterStatusChange':
      return {
        ...baseData,
        project: {
          name: 'Sample Project',
        },
        report: {
          portalUrl: `${appUrl}/reporter-portal/reports/sample-123`,
          title: 'Button not working on checkout page',
          description:
            'When clicking the "Complete Purchase" button, nothing happens. The page stays the same and no error is shown.',
          status: 'in_progress',
          statusFormatted: status('in_progress'),
        },
        oldStatus: 'open',
        oldStatusFormatted: status('open'),
        newStatus: 'in_progress',
        newStatusFormatted: status('in_progress'),
      };

    case 'reporterPriorityChange':
      return {
        ...baseData,
        project: {
          name: 'Sample Project',
        },
        report: {
          portalUrl: `${appUrl}/reporter-portal/reports/sample-123`,
          title: 'Button not working on checkout page',
          description:
            'When clicking the "Complete Purchase" button, nothing happens. The page stays the same and no error is shown.',
          priority: 'high',
          priorityFormatted: priority('high'),
        },
        oldPriority: 'medium',
        oldPriorityFormatted: priority('medium'),
        newPriority: 'high',
        newPriorityFormatted: priority('high'),
      };

    case 'reporterAssignment':
      return {
        ...baseData,
        project: {
          name: 'Sample Project',
        },
        report: {
          portalUrl: `${appUrl}/reporter-portal/reports/sample-123`,
          title: 'Button not working on checkout page',
          description:
            'When clicking the "Complete Purchase" button, nothing happens. The page stays the same and no error is shown.',
          status: 'in_progress',
          statusFormatted: status('in_progress'),
          url: `${appUrl}/reporter-portal/reports/sample-123`,
        },
        assignee: {
          name: 'John Doe',
        },
        previousAssigneeName: 'Jane Smith',
        previousAssigneeDisplay: 'block',
        noPreviousAssigneeDisplay: 'none',
      };

    case 'reporterMessage':
      return {
        ...baseData,
        project: {
          name: 'Sample Project',
        },
        report: {
          portalUrl: `${appUrl}/reporter-portal/reports/sample-123`,
          title: 'Button not working on checkout page',
          status: 'in_progress',
          statusFormatted: status('in_progress'),
        },
        sender: {
          name: 'John Doe',
        },
        message: 'Thank you for reporting this issue. Please review the files in the portal.',
        messageFilesDisplay: 'block',
        messageFilesHint: reporterCopy[locale].fileHint,
      };

    case 'reporterLogin':
    case 'testEmail':
      return baseData;

    default:
      return baseData;
  }
}

const SAMPLE_FILES = ['screenshot.png', 'recording.webm'];

/** Sample values for the variables that a real send fills with markup */
export function getSampleMarkupForTemplate(
  templateType: EmailTemplateType,
  baseUrl: string,
  locale: LocaleCode = 'en'
): Record<string, string> {
  const data = getSampleDataForTemplate(templateType);
  const markup: Record<string, string> = {};
  // Team emails are English, whatever the locale
  const labelLocale = REPORTER_TEMPLATE_TYPES.has(templateType) ? locale : 'en';
  const status = (path: string, id: string | undefined) => {
    if (!id) return;
    const item = DEFAULT_WORKFLOW_STATUSES.find((entry) => entry.id === id);
    markup[path] = markHtml('status', item, getStatusLabel(id, labelLocale), baseUrl);
  };
  const priority = (path: string, id: string | undefined) => {
    if (!id) return;
    const item = DEFAULT_PRIORITIES.find((entry) => entry.id === id);
    markup[path] = markHtml('priority', item, getPriorityLabel(id, labelLocale), baseUrl);
  };

  status('report.statusMark', data.report?.status);
  status('oldStatusMark', data.oldStatus);
  status('newStatusMark', data.newStatus);
  priority('report.priorityMark', data.report?.priority);
  priority('oldPriorityMark', data.oldPriority);
  priority('newPriorityMark', data.newPriority);
  if (templateType === 'reporterMessage') {
    markup.messageFiles = fileRowsHtml(SAMPLE_FILES, baseUrl);
  }
  return markup;
}
