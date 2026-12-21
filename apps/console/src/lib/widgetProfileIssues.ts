import type { CategoryCatalog } from '@shared/categories';
import type { WidgetProfileIssue } from '@shared/widget-profiles';

export const purposeLabels = { reports: 'Reports', feedback: 'Feedback & Ratings' };

export function issueMessage(
  issue: WidgetProfileIssue,
  catalogs: (CategoryCatalog | undefined)[] = []
) {
  if (issue.kind === 'no-purpose') return 'Enable at least one purpose.';
  if (issue.kind === 'invalid-selection' && !issue.unavailableCategoryIds?.length)
    return `Select at least one distinct ${purposeLabels[issue.purpose]} form and keep the default in that selection.`;
  const where = issue.kind === 'unavailable' ? (issue.projectName ?? 'Global catalog') + ' · ' : '';
  const forms = issue.unavailableCategoryIds
    ?.map((id) => {
      for (const catalog of catalogs) {
        const item = catalog?.categories.find((category) => category.id === id);
        if (item) return item.label;
      }
      return id;
    })
    .join(', ');
  return (
    where +
    purposeLabels[issue.purpose] +
    ' needs an available form.' +
    (forms ? ' Unavailable forms include ' + forms + '.' : '')
  );
}
