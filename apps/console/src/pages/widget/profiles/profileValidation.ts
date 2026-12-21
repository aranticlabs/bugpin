import {
  widgetProfileIssues,
  WIDGET_PURPOSES,
  type WidgetProfile,
  type WidgetProfileSummary,
} from '@shared/widget-profiles';
import type { ProfileCatalogs } from '../../../hooks/useWidgetProfiles';
import { validDays } from '../../../components/widget/InvitationEditor';
import { issueMessage, purposeLabels } from '../../../lib/widgetProfileIssues';
import { dialogContentErrors } from '../../../components/WidgetDialogContentForm';

export function profileValidation(
  profile: WidgetProfile,
  summary: WidgetProfileSummary,
  { global, projects: overrides }: ProfileCatalogs
) {
  const { config } = profile;
  const issues = widgetProfileIssues(config, {
    projects: summary.usage.map((u) => ({ ...u, catalog: overrides[u.projectId] ?? global })),
    defaultCatalog: summary.isDefault ? global : undefined,
    availableCatalogs: [global, ...Object.values(overrides)],
  }).map((issue) =>
    issueMessage(issue, [
      issue.kind === 'unavailable' && issue.projectId ? overrides[issue.projectId] : undefined,
      global,
      ...Object.values(overrides),
    ])
  );
  if (!profile.name.trim()) issues.push('Enter a profile name.');
  for (const p of WIDGET_PURPOSES) {
    const settings = config[p];
    if (Object.keys(dialogContentErrors(settings.dialogContent)).length)
      issues.push(purposeLabels[p] + ' dialog texts need an English value.');
    if (settings.launcher.buttonText && !settings.launcher.buttonText.en.trim())
      issues.push(purposeLabels[p] + ' launcher text needs an English value.');
  }
  if (config.combinedLauncher.buttonText && !config.combinedLauncher.buttonText.en.trim())
    issues.push('Combined launcher text needs an English value.');
  if (!validDays(config.feedback.invitations.timing))
    issues.push('Check the number of days in Invitations.');
  return issues;
}
