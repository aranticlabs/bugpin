import { resolveCorrespondenceLanguage } from '@shared/widget-profiles';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { reportersRepo } from '../database/repositories/reporters.repo.js';
import { normalizeLocale } from '../utils/locale.js';
import { withEffectiveBranding } from '../utils/effective-branding.js';
import nodemailer from 'nodemailer';
import { settingsCacheService } from './settings-cache.service.js';
import { logger } from '../utils/logger.js';
import { templateService } from './template.service.js';
import {
  defaultEmailTemplates,
  getSampleDataForTemplate,
  getSampleMarkupForTemplate,
  DEFAULT_BRAND_COLOR,
} from '../constants/email-templates.js';
import { renderEmailFrame } from './email-frame.service.js';
import {
  REPORTER_TEMPLATE_TYPES,
  emailAssetBaseUrl,
  emailUrl,
  fileRowsHtml,
  markHtml,
} from './email-assets.js';
import { isDocumentTemplate } from '@shared/email-content';
import { CONSOLE_BASE_PATH } from '@shared/console-base-path';
import { normalizeEmail } from '../utils/email-normalize.js';
import { reporterCopy } from '../i18n/reporter-copy.js';
import { getEEHooks } from '../utils/ee-hooks.js';
import { getStatusLabel, getPriorityLabel, formatReportDate } from '../i18n/labels.js';
import { workflowService } from './workflow.service.js';
import { prioritiesService } from './priorities.service.js';
import {
  DEFAULT_PRIORITY_SETTINGS,
  DEFAULT_WORKFLOW_SETTINGS,
  isClosedStatus,
  type Report,
  type Submission,
  type EmailTemplate,
  type EmailTemplateType,
  type LocaleCode,
  type CustomEmailTemplates,
  type PrioritySettings,
  type WorkflowSettings,
  type AppSettings,
} from '@shared/types';

// Types

export interface EmailRecipient {
  email: string;
  name?: string;
}

export interface SendEmailOptions {
  to: EmailRecipient[];
  subject: string;
  html: string;
  text?: string;
  headers?: Record<string, string>;
  loginToken?: { email: string; secret: string };
  sensitive?: boolean;
}

export interface ReporterEmailOptions {
  locale: LocaleCode;
  portalUrl: string;
  reportPortalUrl: string;
  loginUrl: string;
  unsubscribeUrl: string;
  loginToken?: { email: string; secret: string };
}

/** Labels in an email follow the report's project workflow; a failed lookup keeps the defaults */
async function reportWorkflow(report: Pick<Report, 'projectId'>): Promise<WorkflowSettings> {
  try {
    return await workflowService.getForProject(report.projectId);
  } catch (error) {
    logger.warn('Failed to load the project workflow for an email', {
      projectId: report.projectId,
      error: error instanceof Error ? error.message : String(error),
    });
    return DEFAULT_WORKFLOW_SETTINGS;
  }
}

/** Priority labels in an email follow the report's project priorities; a failed lookup keeps defaults */
async function reportPriorities(report: Pick<Report, 'projectId'>): Promise<PrioritySettings> {
  try {
    return await prioritiesService.getForProject(report.projectId);
  } catch (error) {
    logger.warn('Failed to load the project priorities for an email', {
      projectId: report.projectId,
      error: error instanceof Error ? error.message : String(error),
    });
    return DEFAULT_PRIORITY_SETTINGS;
  }
}

function reporterTemplateData(
  options: ReporterEmailOptions | undefined,
  locale: LocaleCode,
  action: string
) {
  const updateUrl = options?.loginUrl || options?.reportPortalUrl || '';
  return {
    portal: { url: options?.portalUrl ?? '' },
    reporter: {
      loginUrl: options?.loginUrl ?? '',
      unsubscribeUrl: options?.unsubscribeUrl ?? '',
      updateUrl,
      actionLabel: action,
      portalDisplay: updateUrl ? 'block' : 'none',
      unsubscribeLabel: reporterCopy[locale].unsubscribe,
      unsubscribeDisplay: options?.unsubscribeUrl ? 'block' : 'none',
    },
  };
}

function reporterSendOptions(
  options?: ReporterEmailOptions
): Pick<SendEmailOptions, 'headers' | 'loginToken' | 'sensitive'> {
  return {
    sensitive: true,
    loginToken: options?.loginToken,
    headers: options?.unsubscribeUrl
      ? {
          'List-Unsubscribe': `<${options.unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        }
      : undefined,
  };
}

export interface ReportEmailData {
  report: Report;
  projectName: string;
  reportUrl: string;
}

export interface ReporterMessageData {
  report: Submission;
  projectName: string;
  appName: string;
  appUrl: string;
  correspondence?: ReporterEmailOptions;
  senderName: string;
  message: string;
  files?: { filename: string }[];
}

export interface SMTPConfig {
  host: string;
  port: number;
  user?: string;
  password?: string;
  from: string;
}

export function resolveTemplate(
  type: EmailTemplateType,
  locale: LocaleCode,
  overrides?: CustomEmailTemplates
): EmailTemplate {
  const overriddenForType = overrides?.[type];
  const override = (code: LocaleCode) => {
    const entry = overriddenForType?.[code];
    return entry && !isDocumentTemplate(entry.html) ? entry : undefined;
  };
  const def = defaultEmailTemplates[type];
  return override(locale) ?? def[locale] ?? override('en') ?? def.en;
}

async function loadOverridesFromEE(): Promise<CustomEmailTemplates | undefined> {
  const overrides = await getEEHooks().getCustomEmailTemplates();
  return overrides ?? undefined;
}

export interface EmailFrameOptions {
  locale?: LocaleCode;
  unsubscribeUrl?: string;
  appName?: string;
}

const TEAM_NOTIFICATION_TYPES: ReadonlySet<EmailTemplateType> = new Set<EmailTemplateType>([
  'newFeedback',
  'reporterActivity',
  'newReport',
  'statusChange',
  'priorityChange',
  'assignment',
  'reportDeleted',
]);

/** The link that lets a recipient stop or tune an email; emails that cannot be switched off have none */
function notificationLink(
  type: EmailTemplateType,
  locale: LocaleCode,
  settings: AppSettings,
  unsubscribeUrl: string | undefined
): { label: string; url: string } | undefined {
  if (TEAM_NOTIFICATION_TYPES.has(type)) {
    const url = emailUrl(`${CONSOLE_BASE_PATH}/settings/account/notifications`, settings.appUrl);
    return url ? { label: 'Manage your notifications', url } : undefined;
  }
  if (REPORTER_TEMPLATE_TYPES.has(type) && type !== 'reporterLogin' && unsubscribeUrl) {
    return { label: reporterCopy[locale].unsubscribe, url: unsubscribeUrl };
  }
  return undefined;
}

const DEFAULT_LOGO = {
  light: '/branding/light/logo-light.png',
  dark: '/branding/dark/logo-dark.png',
  width: 125,
};

function emailLogo(type: EmailTemplateType, settings: AppSettings) {
  const { logoLightUrl, logoDarkUrl } = settings.branding ?? {};
  const uploaded = logoLightUrl || logoDarkUrl;
  const paths = uploaded
    ? { light: uploaded, dark: logoDarkUrl || uploaded, width: undefined }
    : DEFAULT_LOGO;
  const baseUrl = emailAssetBaseUrl(type, settings);
  const light = emailUrl(paths.light, baseUrl);
  const dark = emailUrl(paths.dark, baseUrl);
  return light && dark ? { light, dark, width: paths.width } : null;
}

/** The legal footer for the plain text part, which the HTML frame does not cover */
function withLegalFooter(text: string, settings: AppSettings): string {
  const legal = settings.emailLegalFooter?.trim();
  return legal ? `${text}\n\n${legal}` : text;
}

/** Team emails name the project under the headline, unless the logo above already says it */
function teamProject(projectName: string, appName: string) {
  return { name: projectName, contextDisplay: projectName === appName ? 'none' : 'block' };
}

function statusMark(
  workflow: WorkflowSettings,
  status: string,
  locale: LocaleCode,
  baseUrl: string
): string {
  const item = workflow.statuses.find((entry) => entry.id === status);
  return markHtml('status', item, getStatusLabel(status, locale, workflow), baseUrl);
}

function priorityMark(
  priorities: PrioritySettings,
  priority: string,
  locale: LocaleCode,
  baseUrl: string
): string {
  const item = priorities.priorities.find((entry) => entry.id === priority);
  return markHtml('priority', item, getPriorityLabel(priority, locale, priorities), baseUrl);
}

async function reporterEmailLocale(
  report: Submission,
  settings: AppSettings,
  correspondence?: ReporterEmailOptions
): Promise<LocaleCode> {
  const prepared = normalizeLocale(correspondence?.locale);
  if (prepared) return prepared;
  const reporter = report.reporterId ? reportersRepo.findById(report.reporterId) : null;
  const submission = normalizeLocale(report.reporterLocale);
  const project = submission ? null : await projectsRepo.findById(report.projectId);
  return resolveCorrespondenceLanguage({
    reporter: normalizeLocale(reporter?.locale),
    submission,
    project: project?.settings.correspondenceLanguage,
    global: settings.correspondenceLanguage,
  });
}

async function reporterMessageVariables(data: ReporterMessageData) {
  const settings = withEffectiveBranding(await settingsCacheService.getAll());
  const { report, projectName, appName, appUrl, senderName, message, files = [] } = data;
  const workflow = await reportWorkflow(report);
  const locale = await reporterEmailLocale(report, settings, data.correspondence);
  const copy = reporterCopy[locale];
  const baseUrl = emailAssetBaseUrl('reporterMessage', settings);

  const templateData = {
    ...reporterTemplateData(
      data.correspondence,
      locale,
      report.status !== null && isClosedStatus(workflow, report.status) ? copy.view : copy.reply
    ),
    app: {
      name: appName,
      url: appUrl,
    },
    project: {
      name: projectName,
    },
    report: {
      portalUrl: data.correspondence?.reportPortalUrl ?? '',
      title: report.title,
      description: report.description || '',
      status: report.status ?? 'received',
      statusFormatted:
        report.status === null ? copy.received : getStatusLabel(report.status, locale, workflow),
    },
    sender: {
      name: senderName,
    },
    message: message || (files.length ? copy.fileOnly : ''),
    messageFilesDisplay: files.length ? 'block' : 'none',
    messageFilesHint: !files.length
      ? ''
      : data.correspondence?.portalUrl
        ? copy.fileHint
        : copy.fileUnavailable,
  };

  return {
    templateData,
    options: {
      locale,
      unsubscribeUrl: data.correspondence?.unsubscribeUrl,
      markup: {
        'report.statusMark':
          report.status === null ? '' : statusMark(workflow, report.status, locale, baseUrl),
        messageFiles: fileRowsHtml(
          files.map((file) => file.filename),
          baseUrl
        ),
      },
    },
  };
}

// Service

export const emailService = {
  /** Wrap compiled template content in the frame that every email shares */
  async frameEmail(
    content: string,
    type: EmailTemplateType,
    options: EmailFrameOptions = {}
  ): Promise<string> {
    const whiteLabel = await getEEHooks().getWhiteLabelService()?.getConfig();
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const locale = options.locale ?? 'en';
    return renderEmailFrame({
      content,
      locale,
      appName: options.appName || settings.appName || 'BugPin',
      brandColor: settings.branding?.primaryColor || DEFAULT_BRAND_COLOR,
      logo: emailLogo(type, settings),
      whiteLabel,
      legalFooter: settings.emailLegalFooter,
      notificationLink: notificationLink(type, locale, settings, options.unsubscribeUrl),
    });
  },

  /** Compile the template for a type and locale and put it in the frame */
  async renderTemplate(
    type: EmailTemplateType,
    data: Record<string, unknown>,
    options: EmailFrameOptions & { markup?: Record<string, string> } = {}
  ): Promise<{ subject: string; html: string }> {
    const template = await this.getTemplate(type, options.locale ?? 'en');
    return {
      subject: templateService.compileSubject(template.subject, data),
      html: await this.frameEmail(
        templateService.compileTemplate(template.html, data, options.markup),
        type,
        options
      ),
    };
  },

  /** Render an edited template with sample data, the way a real send would */
  async renderSample(
    type: EmailTemplateType,
    template: EmailTemplate,
    locale: LocaleCode = 'en'
  ): Promise<{ subject: string; html: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const baseUrl = emailAssetBaseUrl(type, settings);
    const data = {
      ...getSampleDataForTemplate(type, settings.appName, baseUrl || undefined, locale),
      // A real send names the Application URL, also where its links use the portal host
      app: { name: settings.appName, url: settings.appUrl },
    };
    const markup = getSampleMarkupForTemplate(type, baseUrl, locale);
    return {
      subject: templateService.compileSubject(template.subject, data),
      html: await this.frameEmail(
        templateService.compileTemplate(template.html, data, markup),
        type,
        { locale, unsubscribeUrl: data.reporter.unsubscribeUrl }
      ),
    };
  },

  createTransporter(config: {
    host: string;
    port: number;
    secure: boolean;
    auth?: { user: string; pass: string };
  }) {
    return nodemailer.createTransport({
      ...config,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  },

  /**
   * Send an email using configured SMTP settings
   */
  async sendEmail(options: SendEmailOptions): Promise<{ success: boolean; error?: string }> {
    const sensitive = Boolean(options.sensitive || options.loginToken);
    if (
      options.loginToken &&
      (options.to.length !== 1 || normalizeEmail(options.to[0].email) !== options.loginToken.email)
    ) {
      logger.error('Reporter login token recipient mismatch');
      return { success: false, error: 'Reporter login token recipient mismatch' };
    }
    try {
      // Load SMTP settings
      const settings = withEffectiveBranding(await settingsCacheService.getAll());

      logger.debug('sendEmail called', {
        recipientCount: options.to.length,
        recipients: options.to.map((r) => r.email),
        subject: sensitive ? undefined : options.subject,
        smtpEnabled: settings.smtpEnabled,
        smtpHost: settings.smtpConfig.host || '(not set)',
        smtpFrom: settings.smtpConfig.from || '(not set)',
      });

      if (!settings.smtpEnabled) {
        logger.info('SMTP disabled, skipping email send');
        return { success: false, error: 'SMTP is disabled' };
      }

      if (!settings.smtpConfig.host || !settings.smtpConfig.from) {
        logger.warn('SMTP not configured properly');
        return {
          success: false,
          error: 'SMTP not configured properly. Please configure host and from address.',
        };
      }

      const transporter = this.createTransporter({
        host: sanitizeSmtpHost(settings.smtpConfig.host),
        port: settings.smtpConfig.port || 587,
        secure: settings.smtpConfig.port === 465,
        auth: settings.smtpConfig.user
          ? {
              user: settings.smtpConfig.user,
              pass: settings.smtpConfig.password || '',
            }
          : undefined,
      });

      // Send individual emails per recipient in batches to avoid overwhelming the SMTP server
      const fromAddress = `"${settings.appName || 'BugPin'}" <${settings.smtpConfig.from}>`;
      const batchSize = 10;
      let failures = 0;

      for (let i = 0; i < options.to.length; i += batchSize) {
        const batch = options.to.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          batch.map((recipient) =>
            transporter.sendMail({
              from: fromAddress,
              to: recipient.name ? `"${recipient.name}" <${recipient.email}>` : recipient.email,
              subject: options.subject,
              html: options.html,
              text: options.text,
              headers: options.headers,
            })
          )
        );

        for (let j = 0; j < results.length; j++) {
          if (results[j].status === 'rejected') {
            failures++;
            logger.warn('Failed to send email to recipient', {
              email: batch[j].email,
              error: sensitive
                ? 'Email delivery failed'
                : (results[j] as PromiseRejectedResult).reason,
            });
          }
        }
      }

      if (failures || !options.to.length) {
        return {
          success: false,
          error: `${failures} of ${options.to.length} recipients failed; ${options.to.length - failures} sent`,
        };
      }

      logger.info('Email sent successfully', {
        to: options.to.map((r) => r.email),
        subject: sensitive ? undefined : options.subject,
      });

      return { success: true };
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === 'object' && error !== null && 'message' in error
            ? String((error as Record<string, unknown>).message)
            : String(error);
      if (sensitive) return { success: false, error: 'Email delivery failed' };
      logger.error('Failed to send email', undefined, { error: message });
      return { success: false, error: message };
    }
  },

  /**
   * Resolve a template for the requested locale, applying EE custom overrides if present.
   */
  async getTemplate(
    templateType: EmailTemplateType,
    locale: LocaleCode = 'en'
  ): Promise<EmailTemplate> {
    const overrides = await loadOverridesFromEE();
    return resolveTemplate(templateType, locale, overrides);
  },

  /**
   * Send notification email for new report
   */
  async sendNewReportNotification(
    recipients: EmailRecipient[],
    data: ReportEmailData
  ): Promise<{ success: boolean; error?: string }> {
    const teamLocale: LocaleCode = 'en';
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, reportUrl } = data;
    const [workflow, priorities] = await Promise.all([
      reportWorkflow(report),
      reportPriorities(report),
    ]);

    const templateData = {
      app: {
        name: settings.appName || 'BugPin',
        url: settings.appUrl || '',
      },
      project: teamProject(projectName, settings.appName || 'BugPin'),
      report: {
        title: report.title,
        description: report.description || '',
        status: report.status,
        statusFormatted: getStatusLabel(report.status, teamLocale, workflow),
        priority: report.priority,
        priorityFormatted: getPriorityLabel(report.priority, teamLocale, priorities),
        url: reportUrl,
        pageUrl: report.metadata?.url || '',
        createdAt: formatReportDate(report.createdAt, teamLocale),
      },
    };

    const baseUrl = emailAssetBaseUrl('newReport', settings);
    const { subject, html } = await this.renderTemplate('newReport', templateData, {
      locale: teamLocale,
      markup: {
        'report.statusMark': statusMark(workflow, report.status, teamLocale, baseUrl),
        'report.priorityMark': priorityMark(priorities, report.priority, teamLocale, baseUrl),
      },
    });

    return this.sendEmail({
      to: recipients,
      subject,
      html,
    });
  },

  /**
   * Send notification email for report status change
   */
  async sendStatusChangeNotification(
    recipients: EmailRecipient[],
    data: ReportEmailData & { oldStatus: string; newStatus: string }
  ): Promise<{ success: boolean; error?: string }> {
    const teamLocale: LocaleCode = 'en';
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, reportUrl, oldStatus, newStatus } = data;
    const workflow = await reportWorkflow(report);

    const templateData = {
      app: {
        name: settings.appName || 'BugPin',
        url: settings.appUrl || '',
      },
      project: teamProject(projectName, settings.appName || 'BugPin'),
      report: {
        title: report.title,
        description: report.description || '',
        url: reportUrl,
      },
      oldStatus,
      oldStatusFormatted: getStatusLabel(oldStatus, teamLocale, workflow),
      newStatus,
      newStatusFormatted: getStatusLabel(newStatus, teamLocale, workflow),
    };

    const baseUrl = emailAssetBaseUrl('statusChange', settings);
    const { subject, html } = await this.renderTemplate('statusChange', templateData, {
      locale: teamLocale,
      markup: {
        oldStatusMark: statusMark(workflow, oldStatus, teamLocale, baseUrl),
        newStatusMark: statusMark(workflow, newStatus, teamLocale, baseUrl),
      },
    });

    return this.sendEmail({
      to: recipients,
      subject,
      html,
    });
  },

  /**
   * Send notification email for report priority change
   */
  async sendPriorityChangeNotification(
    recipients: EmailRecipient[],
    data: ReportEmailData & { oldPriority: string; newPriority: string }
  ): Promise<{ success: boolean; error?: string }> {
    const teamLocale: LocaleCode = 'en';
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, reportUrl, oldPriority, newPriority } = data;
    const priorities = await reportPriorities(report);

    const templateData = {
      app: {
        name: settings.appName || 'BugPin',
        url: settings.appUrl || '',
      },
      project: teamProject(projectName, settings.appName || 'BugPin'),
      report: {
        title: report.title,
        description: report.description || '',
        url: reportUrl,
      },
      oldPriority,
      oldPriorityFormatted: getPriorityLabel(oldPriority, teamLocale, priorities),
      newPriority,
      newPriorityFormatted: getPriorityLabel(newPriority, teamLocale, priorities),
    };

    const baseUrl = emailAssetBaseUrl('priorityChange', settings);
    const { subject, html } = await this.renderTemplate('priorityChange', templateData, {
      locale: teamLocale,
      markup: {
        oldPriorityMark: priorityMark(priorities, oldPriority, teamLocale, baseUrl),
        newPriorityMark: priorityMark(priorities, newPriority, teamLocale, baseUrl),
      },
    });

    return this.sendEmail({
      to: recipients,
      subject,
      html,
    });
  },

  /**
   * Send notification email for report deletion
   */
  async sendReportDeletedNotification(
    recipients: EmailRecipient[],
    data: ReportEmailData
  ): Promise<{ success: boolean; error?: string }> {
    const teamLocale: LocaleCode = 'en';
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName } = data;
    const [workflow, priorities] = await Promise.all([
      reportWorkflow(report),
      reportPriorities(report),
    ]);

    const templateData = {
      app: {
        name: settings.appName || 'BugPin',
        url: settings.appUrl || '',
      },
      project: teamProject(projectName, settings.appName || 'BugPin'),
      report: {
        title: report.title,
        description: report.description || '',
        status: report.status,
        statusFormatted: getStatusLabel(report.status, teamLocale, workflow),
        priority: report.priority,
        priorityFormatted: getPriorityLabel(report.priority, teamLocale, priorities),
      },
    };

    const baseUrl = emailAssetBaseUrl('reportDeleted', settings);
    const { subject, html } = await this.renderTemplate('reportDeleted', templateData, {
      locale: teamLocale,
      markup: {
        'report.statusMark': statusMark(workflow, report.status, teamLocale, baseUrl),
        'report.priorityMark': priorityMark(priorities, report.priority, teamLocale, baseUrl),
      },
    });

    return this.sendEmail({
      to: recipients,
      subject,
      html,
    });
  },

  /**
   * Send notification email for report assignment
   */
  async sendAssignmentNotification(
    recipients: EmailRecipient[],
    data: ReportEmailData & { assignedToName: string; assignedToEmail?: string }
  ): Promise<{ success: boolean; error?: string }> {
    const teamLocale: LocaleCode = 'en';
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, reportUrl, assignedToName, assignedToEmail } = data;

    const templateData = {
      app: {
        name: settings.appName || 'BugPin',
        url: settings.appUrl || '',
      },
      project: teamProject(projectName, settings.appName || 'BugPin'),
      report: {
        title: report.title,
        description: report.description || '',
        url: reportUrl,
      },
      assignee: {
        name: assignedToName,
        email: assignedToEmail || '',
      },
    };

    const { subject, html } = await this.renderTemplate('assignment', templateData, {
      locale: teamLocale,
    });

    return this.sendEmail({
      to: recipients,
      subject,
      html,
    });
  },

  async sendReporterActivityEmail(
    recipients: EmailRecipient[],
    report: Submission,
    projectName: string,
    template: 'reporterActivity' | 'newFeedback' = 'reporterActivity'
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const variables = {
      app: { name: settings.appName },
      project: teamProject(projectName, settings.appName || 'BugPin'),
      report: {
        title: report.title,
        url: new URL(
          `${CONSOLE_BASE_PATH}/reports/${encodeURIComponent(report.id)}`,
          settings.appUrl || 'http://localhost:3000'
        ).href,
      },
    };
    const { subject, html } = await this.renderTemplate(template, variables);
    return this.sendEmail({ to: recipients, subject, html });
  },

  async sendReporterLoginEmail(
    recipient: string,
    data: { loginUrl: string; loginToken: { email: string; secret: string }; locale: LocaleCode }
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const variables = {
      app: { name: settings.appName, url: settings.appUrl },
      reporter: { loginUrl: data.loginUrl },
    };
    const { subject, html } = await this.renderTemplate('reporterLogin', variables, {
      locale: data.locale,
    });
    return this.sendEmail({
      to: [{ email: recipient }],
      subject,
      html,
      text: withLegalFooter(
        `${reporterCopy[data.locale].login}: ${data.loginUrl}\n${reporterCopy[data.locale].loginExpiry}`,
        settings
      ),
      loginToken: data.loginToken,
      sensitive: true,
    });
  },

  async sendReporterConfirmationEmail(
    recipient: string,
    data: {
      report: Report;
      projectName: string;
      appName: string;
      appUrl: string;
      correspondence?: ReporterEmailOptions;
    }
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, appName, appUrl } = data;
    const [workflow, priorities] = await Promise.all([
      reportWorkflow(report),
      reportPriorities(report),
    ]);
    const locale = await reporterEmailLocale(report, settings, data.correspondence);

    const templateData = {
      ...reporterTemplateData(data.correspondence, locale, reporterCopy[locale].track),
      app: {
        name: appName,
        url: appUrl,
      },
      project: {
        name: projectName,
      },
      report: {
        portalUrl: data.correspondence?.reportPortalUrl ?? '',
        title: report.title,
        description: report.description || '',
        status: report.status,
        statusFormatted: getStatusLabel(report.status, locale, workflow),
        priority: report.priority,
        priorityFormatted: getPriorityLabel(report.priority, locale, priorities),
        createdAt: formatReportDate(report.createdAt, locale),
      },
    };

    const baseUrl = emailAssetBaseUrl('reporterConfirmation', settings);
    const { subject, html } = await this.renderTemplate('reporterConfirmation', templateData, {
      locale,
      unsubscribeUrl: data.correspondence?.unsubscribeUrl,
      markup: {
        'report.statusMark': statusMark(workflow, report.status, locale, baseUrl),
        'report.priorityMark': priorityMark(priorities, report.priority, locale, baseUrl),
      },
    });

    return this.sendEmail({
      ...reporterSendOptions(data.correspondence),
      to: [{ email: recipient }],
      subject,
      html,
    });
  },

  /**
   * Send status change email to reporter
   */
  async sendReporterStatusChangeEmail(
    recipient: string,
    data: {
      report: Report;
      projectName: string;
      appName: string;
      appUrl: string;
      correspondence?: ReporterEmailOptions;
      oldStatus: string;
      newStatus: string;
    }
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, appName, appUrl, oldStatus, newStatus } = data;
    const workflow = await reportWorkflow(report);
    const locale = await reporterEmailLocale(report, settings, data.correspondence);

    const templateData = {
      ...reporterTemplateData(data.correspondence, locale, reporterCopy[locale].view),
      app: {
        name: appName,
        url: appUrl,
      },
      project: {
        name: projectName,
      },
      report: {
        portalUrl: data.correspondence?.reportPortalUrl ?? '',
        title: report.title,
        description: report.description || '',
        status: report.status,
        statusFormatted: getStatusLabel(report.status, locale, workflow),
      },
      oldStatus,
      oldStatusFormatted: getStatusLabel(oldStatus, locale, workflow),
      newStatus,
      newStatusFormatted: getStatusLabel(newStatus, locale, workflow),
    };

    const baseUrl = emailAssetBaseUrl('reporterStatusChange', settings);
    const { subject, html } = await this.renderTemplate('reporterStatusChange', templateData, {
      locale,
      unsubscribeUrl: data.correspondence?.unsubscribeUrl,
      markup: {
        'report.statusMark': statusMark(workflow, report.status, locale, baseUrl),
        oldStatusMark: statusMark(workflow, oldStatus, locale, baseUrl),
        newStatusMark: statusMark(workflow, newStatus, locale, baseUrl),
      },
    });

    return this.sendEmail({
      ...reporterSendOptions(data.correspondence),
      to: [{ email: recipient }],
      subject,
      html,
    });
  },

  /**
   * Send priority change email to reporter
   */
  async sendReporterPriorityChangeEmail(
    recipient: string,
    data: {
      report: Report;
      projectName: string;
      appName: string;
      appUrl: string;
      correspondence?: ReporterEmailOptions;
      oldPriority: string;
      newPriority: string;
    }
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, appName, appUrl, oldPriority, newPriority } = data;
    const priorities = await reportPriorities(report);
    const locale = await reporterEmailLocale(report, settings, data.correspondence);

    const templateData = {
      ...reporterTemplateData(data.correspondence, locale, reporterCopy[locale].view),
      app: {
        name: appName,
        url: appUrl,
      },
      project: {
        name: projectName,
      },
      report: {
        portalUrl: data.correspondence?.reportPortalUrl ?? '',
        title: report.title,
        description: report.description || '',
        priority: report.priority,
        priorityFormatted: getPriorityLabel(report.priority, locale, priorities),
      },
      oldPriority,
      oldPriorityFormatted: getPriorityLabel(oldPriority, locale, priorities),
      newPriority,
      newPriorityFormatted: getPriorityLabel(newPriority, locale, priorities),
    };

    const baseUrl = emailAssetBaseUrl('reporterPriorityChange', settings);
    const { subject, html } = await this.renderTemplate('reporterPriorityChange', templateData, {
      locale,
      unsubscribeUrl: data.correspondence?.unsubscribeUrl,
      markup: {
        'report.priorityMark': priorityMark(priorities, report.priority, locale, baseUrl),
        oldPriorityMark: priorityMark(priorities, oldPriority, locale, baseUrl),
        newPriorityMark: priorityMark(priorities, newPriority, locale, baseUrl),
      },
    });

    return this.sendEmail({
      ...reporterSendOptions(data.correspondence),
      to: [{ email: recipient }],
      subject,
      html,
    });
  },

  /**
   * Send assignment change email to reporter
   */
  async sendReporterAssignmentEmail(
    recipient: string,
    data: {
      report: Report;
      projectName: string;
      appName: string;
      appUrl: string;
      correspondence?: ReporterEmailOptions;
      assigneeName: string;
      previousAssigneeName?: string;
    }
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const { report, projectName, appName, appUrl, assigneeName, previousAssigneeName } = data;
    const workflow = await reportWorkflow(report);
    const locale = await reporterEmailLocale(report, settings, data.correspondence);

    const templateData = {
      ...reporterTemplateData(data.correspondence, locale, reporterCopy[locale].view),
      app: {
        name: appName,
        url: appUrl,
      },
      project: {
        name: projectName,
      },
      report: {
        portalUrl: data.correspondence?.reportPortalUrl ?? '',
        title: report.title,
        description: report.description || '',
        status: report.status,
        statusFormatted: getStatusLabel(report.status, locale, workflow),
        url: data.correspondence?.reportPortalUrl ?? '',
      },
      assignee: {
        name: assigneeName,
      },
      previousAssigneeName: previousAssigneeName ?? '',
      previousAssigneeDisplay: previousAssigneeName ? 'block' : 'none',
      noPreviousAssigneeDisplay: previousAssigneeName ? 'none' : 'block',
    };

    const baseUrl = emailAssetBaseUrl('reporterAssignment', settings);
    const { subject, html } = await this.renderTemplate('reporterAssignment', templateData, {
      locale,
      unsubscribeUrl: data.correspondence?.unsubscribeUrl,
      markup: {
        'report.statusMark': statusMark(workflow, report.status, locale, baseUrl),
      },
    });

    return this.sendEmail({
      ...reporterSendOptions(data.correspondence),
      to: [{ email: recipient }],
      subject,
      html,
    });
  },

  /**
   * Send a direct message email to the reporter
   */
  async sendReporterMessageEmail(
    recipient: string,
    data: ReporterMessageData
  ): Promise<{ success: boolean; error?: string }> {
    const { templateData, options } = await reporterMessageVariables(data);
    const { subject, html } = await this.renderTemplate('reporterMessage', templateData, options);

    return this.sendEmail({
      ...reporterSendOptions(data.correspondence),
      to: [{ email: recipient }],
      subject,
      html,
    });
  },

  /**
   * Send a CC copy of a reporter message to the sender
   */
  async sendReporterMessageCcEmail(
    recipient: string,
    data: ReporterMessageData
  ): Promise<{ success: boolean; error?: string }> {
    const copy: ReporterMessageData = {
      ...data,
      correspondence: data.correspondence
        ? {
            ...data.correspondence,
            loginToken: undefined,
            loginUrl: '',
            unsubscribeUrl: '',
          }
        : undefined,
    };
    const { templateData, options } = await reporterMessageVariables(copy);
    const { html } = await this.renderTemplate('reporterMessage', templateData, options);

    return this.sendEmail({
      ...reporterSendOptions(copy.correspondence),
      to: [{ email: recipient }],
      subject: `[CC] Message sent to reporter - ${copy.report.title}`,
      html,
    });
  },

  /**
   * Send invitation email to a new user
   */
  async sendInvitationEmail(
    recipient: EmailRecipient,
    data: { inviteUrl: string; inviterName: string; expiresInDays: number }
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const appName = settings.appName || 'BugPin';

    const templateData = {
      app: {
        name: appName,
      },
      inviter: {
        name: data.inviterName,
      },
      invite: {
        url: data.inviteUrl,
        expiresInDays: data.expiresInDays,
      },
    };

    const { subject, html } = await this.renderTemplate('invitation', templateData);

    return this.sendEmail({
      to: [recipient],
      subject,
      html,
    });
  },

  async sendPasswordResetEmail(
    recipient: EmailRecipient,
    data: { resetUrl: string; expiresInHours: number }
  ): Promise<{ success: boolean; error?: string }> {
    const settings = withEffectiveBranding(await settingsCacheService.getAll());
    const appName = settings.appName || 'BugPin';

    const templateData = {
      app: { name: appName },
      user: { name: recipient.name ?? recipient.email },
      reset: { url: data.resetUrl, expiresInHours: data.expiresInHours },
    };

    const { subject, html } = await this.renderTemplate('passwordReset', templateData);

    return this.sendEmail({ to: [recipient], subject, html });
  },

  /**
   * Send a test email to verify SMTP configuration
   */
  async sendTestEmail(
    config: SMTPConfig,
    recipientEmail: string,
    appName?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (!config.host || !config.from) {
        return { success: false, error: 'SMTP host and from address are required' };
      }

      const transporter = this.createTransporter({
        host: sanitizeSmtpHost(config.host),
        port: config.port || 587,
        secure: config.port === 465,
        auth: config.user
          ? {
              user: config.user,
              pass: config.password || '',
            }
          : undefined,
      });

      // Verify connection
      await transporter.verify();

      // Get template and compile
      const settings = withEffectiveBranding(await settingsCacheService.getAll());
      const resolvedAppName = appName || settings.appName || 'BugPin';
      const templateData = {
        app: {
          name: resolvedAppName,
        },
      };

      const { subject, html } = await this.renderTemplate('testEmail', templateData, {
        appName: resolvedAppName,
      });

      // Send test email
      await transporter.sendMail({
        from: `"${resolvedAppName}" <${config.from}>`,
        to: recipientEmail,
        subject,
        html,
        text: withLegalFooter(
          `This is a test email from ${resolvedAppName} to verify your SMTP configuration is working correctly.`,
          settings
        ),
      });

      logger.info('Test email sent successfully', { to: recipientEmail });
      return { success: true };
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === 'object' && error !== null && 'message' in error
            ? String((error as Record<string, unknown>).message)
            : String(error);
      logger.error('Failed to send test email', undefined, { error: message });
      return { success: false, error: message };
    }
  },
};

// Helper Functions

function sanitizeSmtpHost(host: string): string {
  return host.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}
