export function feedbackSettingsPath(projectId?: string) {
  return projectId
    ? `/projects/${projectId}?tab=feedback-ratings`
    : '/settings/widget-defaults/feedback-ratings';
}

export function categorySettingsPath(projectId?: string) {
  return projectId
    ? `/projects/${projectId}?tab=priorities-channels&section=categories`
    : '/settings/priorities-channels?tab=categories';
}
