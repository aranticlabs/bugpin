import { useQuery } from '@tanstack/react-query';
import type { WorkflowColor } from '@shared/workflow';
import type { ProjectSummary, Report } from '@shared/types';
import { api } from '../api/client';

interface CategoryDisplay {
  id: string;
  label: string;
  color: WorkflowColor;
  icon: string;
  archived?: boolean;
}

interface CategoryBundle {
  categories: { categories: CategoryDisplay[] };
  projectCategories: Record<string, { categories: CategoryDisplay[] }>;
}

export function useReportCategories() {
  return useQuery({
    queryKey: ['settings', 'categories'],
    queryFn: async () => (await api.get<CategoryBundle>('/settings/categories')).data,
    staleTime: 60_000,
  }).data;
}

function projectCategories(bundle: CategoryBundle | undefined, projectId: string) {
  return (bundle?.projectCategories[projectId] ?? bundle?.categories)?.categories ?? [];
}

export function categoryOptions(
  bundle: CategoryBundle | undefined,
  projectId: string,
  projects: ProjectSummary[] = []
) {
  if (!bundle) return [];
  const sources = projectId
    ? [projectId]
    : projects.length
      ? projects.map((project) => project.id)
      : ['', ...Object.keys(bundle.projectCategories)];
  const grouped = new Map<string, { labels: Set<string>; projects: Set<string> }>();
  const names = new Map(projects.map((project) => [project.id, project.name]));
  for (const id of sources) {
    for (const item of projectCategories(bundle, id)) {
      const group = grouped.get(item.id) ?? {
        labels: new Set<string>(),
        projects: new Set<string>(),
      };
      group.labels.add(item.archived ? `${item.label} (archived)` : item.label);
      group.projects.add(names.get(id) ?? id);
      grouped.set(item.id, group);
    }
  }

  // Inherited IDs may be renamed locally. Distinct IDs can also share the same label.
  const options = Array.from(grouped, ([id, group]) => ({
    id,
    label: [...group.labels].join(' / '),
    projects: [...group.projects].join(', '),
  }));
  return options.map(({ id, label, projects }) => ({
    id,
    label: options.some((other) => other.id !== id && other.label === label)
      ? `${label} (${projects || id})`
      : label,
  }));
}

export interface CategoryReference {
  projectId: string;
  categoryId?: string;
  originalCategoryId?: string;
  originalCategoryLabel?: string;
}

export function displayCategory(bundle: CategoryBundle | undefined, report: CategoryReference) {
  const { projectId, categoryId, originalCategoryId, originalCategoryLabel } = report;
  const item = projectCategories(bundle, projectId).find(({ id }) => id === categoryId);
  const original =
    originalCategoryId && originalCategoryId !== categoryId ? undefined : originalCategoryLabel;
  return { item, label: categoryId ? (item?.label ?? original ?? categoryId) : 'Uncategorized' };
}

export function withCategoryLabel(bundle: CategoryBundle | undefined, report: Report) {
  return { ...report, categoryLabel: displayCategory(bundle, report).label };
}
