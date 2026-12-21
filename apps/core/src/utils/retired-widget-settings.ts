const retiredKeys = [
  'widget',
  'widgetLauncherButton',
  'widgetDialog',
  'widgetDialogContent',
  'widgetPrimaryColors',
  'screenshot',
  'language',
  'diagnostics',
  'activityCapture',
  'consoleCapture',
  'networkCapture',
  'storageKeysCapture',
  'widgetInvitations',
  'invitationOverrides',
  'widgetPrompts',
  'promptOverrides',
];
const retiredNames = new Set(
  retiredKeys.flatMap((key) => [key, key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)])
);

export function isRetiredWidgetSetting(key: string): boolean {
  return retiredNames.has(key);
}
