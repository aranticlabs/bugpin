import {
  DEFAULT_UPLOAD_LIMITS,
  materializeProfileTexts,
  normalizeWidgetProfileConfig,
  resolveUploadLimits,
  type UploadLimits,
  type WidgetProfileConfig,
  type WidgetPurpose,
} from '@shared/widget-profiles';
import {
  SUPPORTED_LOCALES,
  type DiagnosticSettings,
  type GlobalScreenshotSettings,
  type ProjectLanguageSettings,
  type WidgetDialogContentSettings,
  type WidgetDialogSettings,
  type WidgetLauncherButtonSettings,
} from '@shared/types';
import { RECORDING_QUALITIES } from '@shared/recording-quality';
import { portalCategories, type CategoryCatalog } from '@shared/categories';
import type { InvitationSettings } from '@shared/widget-invitations';
import {
  wrapLegacyLocalizedString,
  wrapLegacyTooltipText,
} from '../utils/wrap-legacy-localized-string.js';

interface Overrides {
  invitations: InvitationSettings['invitations'];
  timing?: Partial<InvitationSettings['timing']>;
  order?: string[];
}

interface Controls {
  widgetLauncherButton?: WidgetLauncherButtonSettings;
  widgetDialogContent?: WidgetDialogContentSettings;
  widgetDialog?: WidgetDialogSettings;
  screenshot?: Partial<GlobalScreenshotSettings>;
  language?: Partial<ProjectLanguageSettings> | null;
}

export interface GlobalControls extends Controls {
  diagnostics?: Partial<DiagnosticSettings>;
  widgetInvitations?: InvitationSettings;
}

export interface ProjectControls extends Controls, Partial<DiagnosticSettings> {
  invitationOverrides?: Overrides;
}

export const GLOBAL_KEYS = {
  widget_launcher_button: 'widgetLauncherButton',
  widget_dialog_content: 'widgetDialogContent',
  widget_dialog: 'widgetDialog',
  screenshot: 'screenshot',
  language: 'language',
  diagnostics: 'diagnostics',
  widget_invitations: 'widgetInvitations',
} as const satisfies Record<string, keyof GlobalControls>;

export const PROJECT_KEYS = [
  'widgetLauncherButton',
  'widgetDialogContent',
  'widgetDialog',
  'screenshot',
  'language',
  'activityCapture',
  'consoleCapture',
  'networkCapture',
  'storageKeysCapture',
  'invitationOverrides',
] as const satisfies readonly (keyof ProjectControls)[];

export const UPLOAD_LIMIT_KEYS = Object.keys(DEFAULT_UPLOAD_LIMITS) as (keyof UploadLimits)[];

export function uploadOverrides({ screenshot }: Controls): Partial<UploadLimits> {
  const limits: Partial<UploadLimits> = {};
  for (const key of UPLOAD_LIMIT_KEYS) {
    const value = screenshot?.[key];
    if (value == null) continue;
    if (!Number.isInteger(value) || value < (key === 'maxVideoUploadMbPerDay' ? 0 : 1))
      throw new Error(`Invalid upload limit: ${key}`);
    limits[key] = value;
  }
  if (limits.maxVideoUploadSizeMb !== undefined) {
    limits.maxVideoUploadSizeMb = Math.min(100, limits.maxVideoUploadSizeMb);
  }
  return limits;
}

export function globalLimits(global: GlobalControls): UploadLimits {
  return resolveUploadLimits(undefined, uploadOverrides(global));
}

function nonNull<T extends object>(value?: T | null): Partial<T> {
  return Object.fromEntries(
    Object.entries(value ?? {}).filter(([, field]) => field != null)
  ) as Partial<T>;
}

function invitations(global: InvitationSettings, project?: Overrides): InvitationSettings {
  for (const layer of [global, project]) {
    if (!layer) continue;
    if (
      !Array.isArray(layer.invitations) ||
      layer.invitations.some((item) => typeof item.id !== 'string' || !item.id) ||
      new Set(layer.invitations.map((item) => item.id)).size !== layer.invitations.length
    ) {
      throw new Error('Invalid or duplicate widget invitation IDs');
    }
  }
  const items = new Map(global.invitations.map((item) => [item.id, item]));
  for (const item of project?.invitations ?? []) items.set(item.id, item);
  const order = new Set([...(project?.order ?? []), ...items.keys()]);
  return {
    timing: { ...global.timing, ...project?.timing },
    invitations: Array.from(order, (id) => items.get(id)).filter((item) => item !== undefined),
  };
}

function dialogTexts(content?: WidgetDialogContentSettings) {
  return {
    title: wrapLegacyLocalizedString(content?.title),
    titlePlaceholder: wrapLegacyLocalizedString(content?.titlePlaceholder),
    descriptionPlaceholder: wrapLegacyLocalizedString(content?.descriptionPlaceholder),
    submitButtonText: wrapLegacyLocalizedString(content?.submitButtonText),
  };
}

export function legacyProfile(
  global: GlobalControls,
  catalog: CategoryCatalog,
  project: ProjectControls = {}
): WidgetProfileConfig {
  for (const key of [
    'widgetLauncherButton',
    'widgetDialog',
    'widgetDialogContent',
    'screenshot',
    'language',
    'invitationOverrides',
  ] as const) {
    const value = project[key];
    if (value != null && (typeof value !== 'object' || Array.isArray(value))) {
      throw new Error(`Invalid widget setting: ${key}`);
    }
  }
  const base = normalizeWidgetProfileConfig();
  const button = global.widgetLauncherButton;
  const localButton = project.widgetLauncherButton;
  const launcher = {
    ...nonNull(button),
    ...nonNull(localButton),
    buttonIcon: localButton?.buttonIcon !== undefined ? localButton.buttonIcon : button?.buttonIcon,
    ...materializeProfileTexts(
      {
        buttonText: wrapLegacyLocalizedString(button?.buttonText) ?? null,
        tooltipText: wrapLegacyTooltipText(button?.tooltipText, true) ?? null,
      },
      {
        buttonText: wrapLegacyLocalizedString(localButton?.buttonText),
        tooltipText: wrapLegacyTooltipText(localButton?.tooltipText, false),
      }
    ),
  };
  const globalText = dialogTexts(global.widgetDialogContent);
  const dialogContent = {
    showPriority:
      project.widgetDialogContent?.showPriority ?? global.widgetDialogContent?.showPriority,
    ...materializeProfileTexts(
      {
        title: globalText.title ?? null,
        titlePlaceholder: globalText.titlePlaceholder ?? null,
        descriptionPlaceholder: globalText.descriptionPlaceholder ?? null,
        submitButtonText: globalText.submitButtonText ?? null,
      },
      dialogTexts(project.widgetDialogContent)
    ),
  };
  const dialogColors = { ...nonNull(global.widgetDialog), ...nonNull(project.widgetDialog) };
  const attributes = project.screenshot?.liveAnnotationSelectorAttributes;
  const capture = {
    ...nonNull(global.screenshot),
    ...nonNull(project.screenshot),
    liveAnnotationSelectorAttributes: attributes?.length
      ? attributes
      : global.screenshot?.liveAnnotationSelectorAttributes,
  };
  const language = { ...base.language, ...nonNull(global.language), ...nonNull(project.language) };
  if (
    !SUPPORTED_LOCALES.includes(language.defaultLanguage) ||
    !['auto', 'manual'].includes(language.mode)
  ) {
    throw new Error('Invalid widget language settings');
  }
  const diagnostics = { ...base.reports.diagnostics, ...global.diagnostics };
  for (const key of Object.keys(base.reports.diagnostics) as (keyof DiagnosticSettings)[]) {
    diagnostics[key] = project[key] ?? diagnostics[key];
    if (typeof diagnostics[key] !== 'boolean')
      throw new Error(`Invalid diagnostic setting: ${key}`);
  }

  function purpose(destination: WidgetPurpose) {
    const categoryIds = portalCategories(catalog)
      .filter((item) => item.destination === destination)
      .map((item) => item.id);
    return {
      enabled: categoryIds.length > 0,
      forms: {
        categoryIds,
        defaultCategoryId: categoryIds[0] ?? null,
      },
      launcher,
      // Legacy dialog text overrides applied only to bug reports.
      dialogContent:
        destination === 'reports' ? dialogContent : { showPriority: dialogContent.showPriority },
      dialogColors,
      capture,
    };
  }
  const config = normalizeWidgetProfileConfig({
    language,
    launcherMode: 'combined',
    combinedLauncher: launcher,
    reports: { ...purpose('reports'), diagnostics },
    feedback: {
      ...purpose('feedback'),
      invitations: invitations(
        global.widgetInvitations ?? base.feedback.invitations,
        project.invitationOverrides
      ),
    },
  });
  const { capture: media, launcher: buttonSettings } = config.reports;
  if (
    !RECORDING_QUALITIES.includes(media.recordingQuality) ||
    !Array.isArray(media.liveAnnotationSelectorAttributes) ||
    media.liveAnnotationSelectorAttributes.some((attribute) => typeof attribute !== 'string') ||
    [
      media.useScreenCaptureAPI,
      media.enableScreenRecording,
      media.enableLiveAnnotation,
      media.allowRecordingMicrophone,
      buttonSettings.showCaptureItems,
      buttonSettings.enableHoverScaleEffect,
      buttonSettings.tooltipEnabled,
      config.reports.dialogContent.showPriority,
    ].some((value) => typeof value !== 'boolean')
  ) {
    throw new Error('Invalid widget capture, launcher or dialog controls');
  }
  return config;
}
