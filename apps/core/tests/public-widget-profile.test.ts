import { expect, it } from 'bun:test';
import { toCategoryCatalog } from '@shared/categories';
import {
  defaultWidgetProfileConfig,
  effectiveForms,
  type WidgetProfileConfig,
} from '@shared/widget-profiles';
import { publicWidgetProfile } from '../src/utils/public-widget-profile';
import { resolveLauncherText } from '../src/utils/resolve-launcher-text';

function serialize(config: WidgetProfileConfig) {
  const catalog = toCategoryCatalog();
  return publicWidgetProfile(config, {
    reports: effectiveForms(config, catalog, 'reports'),
    feedback: effectiveForms(config, catalog, 'feedback'),
  });
}

it('exposes only the active combined launcher and available forms in profile order', () => {
  const config = defaultWidgetProfileConfig(['reports', 'feedback']);
  config.combinedLauncher.visible = false;
  config.feedback.forms = {
    categoryIds: ['missing', 'rating', 'feedback'],
    defaultCategoryId: 'missing',
  };
  const profile = serialize(config);
  expect(profile.combinedLauncher?.visible).toBe(false);
  expect(profile.reports).not.toHaveProperty('launcher');
  expect(profile.feedback).not.toHaveProperty('launcher');
  expect(profile.feedback?.categories.map((item) => item.id)).toEqual(['rating', 'feedback']);
  expect(profile.feedback?.defaultCategoryId).toBe('rating');
  for (const form of profile.feedback!.categories) {
    expect(form.public).toBe(true);
    expect(form.diagnostics).toBe(false);
    expect(form).not.toHaveProperty('portalVisible');
  }
  expect(profile.feedback).not.toHaveProperty('invitations');
  expect(profile.reports).not.toHaveProperty('diagnostics');
  expect(profile.feedback).not.toHaveProperty('unavailableCategoryIds');
});

it('keeps individual launcher, capture and dialog settings scoped to each purpose', () => {
  const config = defaultWidgetProfileConfig(['reports', 'feedback']);
  config.launcherMode = 'separate';
  config.reports.launcher.visible = false;
  config.reports.capture.allowRecordingMicrophone = true;
  config.feedback.capture.enableScreenRecording = true;
  config.feedback.capture.allowRecordingMicrophone = true;
  config.feedback.dialogColors.darkTextColor = '#fedcba';
  config.feedback.dialogContent.title = { en: 'Suggestions', de: 'Vorschläge' };
  const profile = serialize(config);
  expect(profile).not.toHaveProperty('combinedLauncher');
  expect(profile.reports?.launcher?.visible).toBe(false);
  expect(profile.reports?.capture.features.recordingMicrophone).toBe(false);
  expect(profile.feedback?.launcher?.visible).toBe(true);
  expect(profile.feedback?.capture.features).toMatchObject({
    liveAnnotation: true,
    screenRecording: true,
    recordingMicrophone: true,
  });
  expect(profile.feedback?.dialog.dialogDarkTextColor).toBe('#fedcba');
  expect(profile.feedback?.dialog.dialogTitle.global?.de).toBe('Vorschläge');
  expect(profile.reports?.dialog.dialogTitle.global).toBeNull();
});

it('omits disabled purposes and distinguishes absent text from built-in fallback', () => {
  const config = defaultWidgetProfileConfig(['feedback']);
  const profile = serialize(config);
  expect(profile).not.toHaveProperty('reports');
  expect(profile).not.toHaveProperty('combinedLauncher');
  const fallback = profile.feedback!.launcher!.tooltipText;
  expect(resolveLauncherText(fallback.project, fallback.global, 'en', fallback.builtin!.en!)).toBe(
    'Found a bug?'
  );
  config.feedback.launcher.absentTexts = ['tooltipText'];
  config.feedback.dialogContent.absentTexts = ['title'];
  const feedback = serialize(config).feedback!;
  expect(feedback.launcher).not.toHaveProperty('absentTexts');
  const hidden = feedback.launcher!.tooltipText;
  expect(resolveLauncherText(hidden.project, hidden.global, 'en', hidden.builtin!.en!)).toBeNull();
  expect(feedback.dialog.dialogTitle.project).toBeNull();
  expect(serialize(defaultWidgetProfileConfig())).not.toHaveProperty('feedback');
});

it('does not publish an invalid purpose or substitute an unselected form', () => {
  const config = defaultWidgetProfileConfig();
  config.reports.forms.categoryIds = ['missing'];
  expect(() => serialize(config)).toThrow('no available form');
  config.reports.enabled = false;
  expect(() => serialize(config)).toThrow('No enabled widget purpose');
});
