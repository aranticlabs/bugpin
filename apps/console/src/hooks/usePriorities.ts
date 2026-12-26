import { useCallback, useContext, useMemo } from 'react';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import {
  DEFAULT_PRIORITY_SETTINGS,
  getVisiblePriorities,
  mergePriorities,
  type PriorityItem,
  type PrioritySettings,
} from '@shared/priorities';
import { api } from '../api/client';

const fallbackQueryClient = new QueryClient();

export const prioritiesKeys = {
  all: ['settings', 'priorities'] as const,
  usage: (projectId?: string) =>
    ['settings', 'priorities', 'usage', projectId ?? 'global'] as const,
  project: (projectId: string) => ['project-priorities', projectId] as const,
};

export interface PrioritiesBundle {
  priorities: PrioritySettings;
  projectPriorities: Record<string, PrioritySettings>;
}

const DEFAULT_BUNDLE: PrioritiesBundle = {
  priorities: DEFAULT_PRIORITY_SETTINGS,
  projectPriorities: {},
};

export interface UsePrioritiesResult {
  /** The project's priority settings, or all configs combined when no single project is in scope */
  priorities: PrioritySettings;
  isLoading: boolean;
  priorityById: Map<string, PriorityItem>;
  visiblePriorities: PriorityItem[];
  /** The priority settings a specific report follows, for rows from several projects on one page */
  prioritiesForProject: (projectId: string | null | undefined) => PrioritySettings;
}

export function usePrioritiesBundle(): {
  bundle: PrioritiesBundle;
  isLoading: boolean;
  loadFailed: boolean;
  refetch: () => void;
} {
  const contextClient = useContext(QueryClientContext);
  const query = useQuery(
    {
      queryKey: prioritiesKeys.all,
      queryFn: async () => {
        const data = (await api.get('/settings/priorities')).data as Partial<PrioritiesBundle>;
        return {
          priorities: data.priorities ?? DEFAULT_PRIORITY_SETTINGS,
          projectPriorities: data.projectPriorities ?? {},
        } satisfies PrioritiesBundle;
      },
      enabled: Boolean(contextClient),
      staleTime: 60_000,
    },
    contextClient ?? fallbackQueryClient
  );
  return {
    bundle: query.data ?? DEFAULT_BUNDLE,
    isLoading: query.isLoading,
    loadFailed: query.isError && query.data === undefined,
    refetch: () => void query.refetch(),
  };
}

export function usePriorities(projectId?: string | null): UsePrioritiesResult {
  const { bundle, isLoading } = usePrioritiesBundle();

  const prioritiesForProject = useCallback(
    (id: string | null | undefined) =>
      (id ? bundle.projectPriorities[id] : undefined) ?? bundle.priorities,
    [bundle]
  );

  const priorities = useMemo(
    () =>
      projectId
        ? prioritiesForProject(projectId)
        : mergePriorities(bundle.priorities, Object.values(bundle.projectPriorities)),
    [bundle, projectId, prioritiesForProject]
  );

  return useMemo(() => {
    const priorityById = new Map(priorities.priorities.map((p) => [p.id, p]));
    return {
      priorities,
      isLoading,
      priorityById,
      visiblePriorities: getVisiblePriorities(priorities),
      prioritiesForProject,
    };
  }, [priorities, isLoading, prioritiesForProject]);
}
