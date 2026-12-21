import { UPLOAD_LIMIT_FIELDS } from '../../../lib/uploadLimits';
import type { UploadLimits } from '@shared/widget-profiles';
import type {
  LocaleCode,
  NotificationDefaultSettings,
  ProjectNotificationDefaults,
  ProjectSettings,
  ProjectSettingsUpdate,
  ReporterNotificationSettings,
  ReporterPortalProjectSettings,
} from '@shared/types';

export interface ProjectSettingsForm extends Partial<UploadLimits> {
  correspondenceLanguage: LocaleCode | null;
  useCustomReporterPortal: boolean;
  reporterPortal: ReporterPortalProjectSettings;
  useCustomNotifications: boolean;
  notificationSettings: Partial<NotificationDefaultSettings>;
  reporterSettings: Partial<ReporterNotificationSettings>;
  defaultAssigneeUserId: string | null;
  whitelistSettings: string[];
}

export type UpdateProjectSettingsForm = (changes: Partial<ProjectSettingsForm>) => void;

const hasKeys = (settings: object) => Object.keys(settings).length > 0;

function normalizeReporterPortal(
  settings: ProjectSettings['reporterPortal']
): ReporterPortalProjectSettings {
  return {
    enabled: settings?.enabled ?? false,
    allowNewReports: settings?.allowNewReports ?? false,
  };
}

export function projectSettingsToForm(
  settings: ProjectSettings | undefined,
  notificationDefaults: ProjectNotificationDefaults | null | undefined
): ProjectSettingsForm {
  return {
    correspondenceLanguage: settings?.correspondenceLanguage ?? null,
    maxImageUploadSizeMb: settings?.uploadLimits?.maxImageUploadSizeMb,
    maxVideoUploadSizeMb: settings?.uploadLimits?.maxVideoUploadSizeMb,
    maxVideoUploadMbPerDay: settings?.uploadLimits?.maxVideoUploadMbPerDay,
    useCustomReporterPortal: !!settings?.reporterPortal,
    reporterPortal: normalizeReporterPortal(settings?.reporterPortal),
    useCustomNotifications: !!notificationDefaults,
    notificationSettings: notificationDefaults
      ? {
          emailEnabled: notificationDefaults.defaultEmailEnabled,
          notifyOnNewReport: notificationDefaults.defaultNotifyOnNewReport,
          notifyOnStatusChange: notificationDefaults.defaultNotifyOnStatusChange,
          notifyOnPriorityChange: notificationDefaults.defaultNotifyOnPriorityChange,
          notifyOnAssignment: notificationDefaults.defaultNotifyOnAssignment,
          notifyOnDeletion: notificationDefaults.defaultNotifyOnDeletion,
          notifyOnNewFeedback: notificationDefaults.defaultNotifyOnNewFeedback,
          notifyOnReporterReply: notificationDefaults.defaultNotifyOnReporterReply,
        }
      : {},
    reporterSettings: settings?.reporterNotifications ?? {},
    defaultAssigneeUserId: settings?.defaultAssigneeUserId ?? null,
    whitelistSettings: settings?.security?.allowedOrigins ?? [],
  };
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const sameForm = (a: ProjectSettingsForm, b: ProjectSettingsForm) => sameValue(a, b);

/**
 * Applies freshly loaded values to the fields the user has not edited since the last load or
 * save, and keeps every edited field as it is.
 */
export function mergeLoadedForm(
  form: ProjectSettingsForm,
  baseline: ProjectSettingsForm,
  loaded: ProjectSettingsForm
): ProjectSettingsForm {
  const merged = { ...form };
  for (const key of Object.keys(loaded) as (keyof ProjectSettingsForm)[]) {
    if (sameValue(form[key], baseline[key])) {
      Object.assign(merged, { [key]: loaded[key] });
    }
  }
  return merged;
}

export function buildProjectDefaultsUpdate(
  saved: ProjectSettings | undefined,
  form: ProjectSettingsForm
): ProjectSettingsUpdate {
  const update: ProjectSettingsUpdate = {};
  if ((saved?.correspondenceLanguage ?? null) !== form.correspondenceLanguage)
    update.correspondenceLanguage = form.correspondenceLanguage;

  // The server replaces the entire override object. Omitted limits inherit independently.
  if (UPLOAD_LIMIT_FIELDS.some(({ key }) => saved?.uploadLimits?.[key] !== form[key])) {
    const limits: Partial<UploadLimits> = {};
    for (const { key } of UPLOAD_LIMIT_FIELDS) {
      if (form[key] !== undefined) limits[key] = form[key];
    }
    update.uploadLimits = hasKeys(limits) ? limits : null;
  }

  return update;
}

type OverrideKey = 'security' | 'reporterNotifications';

/**
 * Builds the PATCH body for the project settings. The server merges the body into the stored
 * settings and removes keys sent as null, so every override that is turned off is sent as null.
 * This does not depend on whether the loaded project still stores the override.
 */
export function buildProjectSettingsUpdate(
  saved: ProjectSettings | undefined,
  form: ProjectSettingsForm
): ProjectSettingsUpdate {
  const savedPortal = saved?.reporterPortal;
  const update = buildProjectDefaultsUpdate(saved, form);
  const setOverride = <K extends OverrideKey>(key: K, value: ProjectSettings[K] | undefined) => {
    update[key] = value === undefined ? null : value;
  };

  setOverride(
    'security',
    form.whitelistSettings.length > 0 ? { allowedOrigins: form.whitelistSettings } : undefined
  );

  setOverride(
    'reporterNotifications',
    form.useCustomNotifications && hasKeys(form.reporterSettings)
      ? form.reporterSettings
      : undefined
  );

  update.defaultAssigneeUserId = form.defaultAssigneeUserId;
  // Sent only when it changed, so unrelated saves never re-check the portal prerequisites.
  const reporterPortal = form.useCustomReporterPortal
    ? normalizeReporterPortal(form.reporterPortal)
    : null;
  if (!sameValue(savedPortal ? normalizeReporterPortal(savedPortal) : null, reporterPortal))
    update.reporterPortal = reporterPortal;

  return update;
}

export function formToNotificationDefaults(
  form: ProjectSettingsForm
): Partial<ProjectNotificationDefaults> {
  const { notificationSettings } = form;
  return {
    defaultEmailEnabled: notificationSettings.emailEnabled,
    defaultNotifyOnNewReport: notificationSettings.notifyOnNewReport,
    defaultNotifyOnStatusChange: notificationSettings.notifyOnStatusChange,
    defaultNotifyOnPriorityChange: notificationSettings.notifyOnPriorityChange,
    defaultNotifyOnAssignment: notificationSettings.notifyOnAssignment,
    defaultNotifyOnDeletion: notificationSettings.notifyOnDeletion,
    defaultNotifyOnNewFeedback: notificationSettings.notifyOnNewFeedback,
    defaultNotifyOnReporterReply: notificationSettings.notifyOnReporterReply,
  };
}
