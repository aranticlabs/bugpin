import type { LauncherTextBundle, LocalizedString, ThemeColors } from '@shared/types';
import type {
  PublicWidgetDialog,
  PublicWidgetLauncher,
  PublicWidgetProfile,
  PublicWidgetPurpose,
} from '@shared/widget-profile-config';
import type {
  EffectiveForms,
  ProfileLauncher,
  PurposeSettings,
  WidgetProfileConfig,
  WidgetPurpose,
} from '@shared/widget-profiles';
import { mobileLauncher } from '@shared/widget-profiles';
import { tooltipLauncherDefaults } from '../i18n/tooltip-defaults.js';

function textBundle(
  value: LocalizedString | null,
  absent: boolean | undefined,
  builtin: LauncherTextBundle['builtin'] = null
): LauncherTextBundle {
  return { project: absent ? null : undefined, global: value, builtin };
}

function publicLauncher(
  launcher: ProfileLauncher,
  forms: EffectiveForms['categories']
): PublicWidgetLauncher {
  const { absentTexts, buttonText, tooltipText, menuIcons, ...controls } = launcher;
  return {
    ...controls,
    menuIcons:
      menuIcons &&
      Object.fromEntries(
        Object.entries(menuIcons).filter(
          ([id]) => id.startsWith('@') || forms.some((form) => form.id === id)
        )
      ),
    buttonText: textBundle(buttonText, absentTexts?.includes('buttonText')),
    tooltipText: textBundle(
      tooltipText,
      absentTexts?.includes('tooltipText'),
      tooltipLauncherDefaults
    ),
  };
}

function publicDialog({ dialogColors, dialogContent }: PurposeSettings): PublicWidgetDialog {
  // Normalized profiles supply every color, including optional theme overrides.
  const colors = Object.fromEntries(
    Object.entries(dialogColors).map(([key, value]) => [
      `dialog${key[0].toUpperCase()}${key.slice(1)}`,
      value,
    ])
  ) as Pick<PublicWidgetDialog, `dialog${Capitalize<keyof ThemeColors>}`>;
  const text = (key: Exclude<keyof typeof dialogContent, 'absentTexts' | 'showPriority'>) =>
    textBundle(dialogContent[key], dialogContent.absentTexts?.includes(key));
  return {
    ...colors,
    dialogTitle: text('title'),
    dialogTitlePlaceholder: text('titlePlaceholder'),
    dialogDescriptionPlaceholder: text('descriptionPlaceholder'),
    dialogSubmitButtonText: text('submitButtonText'),
    dialogShowPriority: dialogContent.showPriority,
  };
}

function publicPurpose(settings: PurposeSettings, forms: EffectiveForms): PublicWidgetPurpose {
  if (!forms.defaultCategoryId) throw new Error('Enabled widget purpose has no available form');
  const { capture } = settings;
  return {
    categories: forms.categories,
    defaultCategoryId: forms.defaultCategoryId,
    dialog: publicDialog(settings),
    capture: {
      features: {
        screenshot: true,
        annotation: true,
        screenRecording: capture.enableScreenRecording,
        recordingMicrophone: capture.enableScreenRecording && capture.allowRecordingMicrophone,
        liveAnnotation: capture.enableLiveAnnotation,
      },
      liveAnnotationSelectorAttributes: capture.liveAnnotationSelectorAttributes,
      useScreenCaptureAPI: capture.useScreenCaptureAPI,
      captureMethod: 'visible',
      maxScreenshotSizeMb: capture.maxScreenshotSize,
      maxRecordingDurationSeconds: capture.maxRecordingDurationSeconds,
      recordingQuality: capture.recordingQuality,
    },
  };
}

export function publicWidgetProfile(
  config: WidgetProfileConfig,
  forms: Record<WidgetPurpose, EffectiveForms>
): PublicWidgetProfile {
  const { launcherMode, reports, feedback } = config;
  const individual = (purpose: WidgetPurpose) => ({
    ...publicPurpose(config[purpose], forms[purpose]),
    launcher: publicLauncher(config[purpose].launcher, forms[purpose].categories),
  });
  if (!reports.enabled && !feedback.enabled) throw new Error('No enabled widget purpose');
  if (!reports.enabled) return { launcherMode, feedback: individual('feedback') };
  if (!feedback.enabled) return { launcherMode, reports: individual('reports') };
  const allForms = [...forms.reports.categories, ...forms.feedback.categories];
  if (launcherMode === 'separate') {
    const mobile = mobileLauncher(config);
    return {
      launcherMode,
      reports: individual('reports'),
      feedback: individual('feedback'),
      ...(mobile && { mobileLauncher: publicLauncher(mobile, allForms) }),
    };
  }
  return {
    launcherMode,
    combinedLauncher: publicLauncher(config.combinedLauncher, allForms),
    reports: publicPurpose(reports, forms.reports),
    feedback: publicPurpose(feedback, forms.feedback),
  };
}
