export function feedbackSettingsPath(projectId?: string) {
  return projectId
    ? `/projects/${projectId}?tab=widget&profileTab=forms`
    : '/settings/widget/profiles';
}

export function categorySettingsPath(projectId?: string) {
  return projectId
    ? `/projects/${projectId}?tab=priorities-channels&section=categories`
    : '/settings/priorities-channels?tab=categories';
}
