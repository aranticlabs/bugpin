import { useCallback, useContext, useMemo } from 'react';
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  EMPTY_WORKFLOW_LAYOUT,
  getOpenStatusIds,
  getBoardStatuses,
  getVisibleChannels,
  getVisiblePriorities,
  getVisibleStatuses,
  mergeWorkflows,
  type WorkflowChannel,
  type WorkflowLayout,
  type WorkflowPriority,
  type WorkflowSettings,
  type WorkflowStatus,
} from '@shared/workflow';
import { api } from '../api/client';
import { apiErrorMessage } from '../lib/apiError';

const fallbackQueryClient = new QueryClient();

export const workflowKeys = {
  all: ['settings', 'workflow'] as const,
  usage: (projectId?: string) => ['settings', 'workflow', 'usage', projectId ?? 'global'] as const,
  project: (projectId: string) => ['project-workflow', projectId] as const,
};

export interface WorkflowBundle {
  workflow: WorkflowSettings;
  layout: WorkflowLayout;
  projectWorkflows: Record<string, WorkflowSettings>;
}

const DEFAULT_BUNDLE: WorkflowBundle = {
  workflow: DEFAULT_WORKFLOW_SETTINGS,
  layout: EMPTY_WORKFLOW_LAYOUT,
  projectWorkflows: {},
};

export interface UseWorkflowResult {
  /** The project's workflow, or every workflow combined when no single project is in scope */
  workflow: WorkflowSettings;
  isLoading: boolean;
  statusById: Map<string, WorkflowStatus>;
  priorityById: Map<string, WorkflowPriority>;
  channelById: Map<string, WorkflowChannel>;
  visibleStatuses: WorkflowStatus[];
  visiblePriorities: WorkflowPriority[];
  visibleChannels: WorkflowChannel[];
  /** Statuses with a column on the Kanban board, in board order */
  boardStatuses: WorkflowStatus[];
  /** Statuses that count as Open in any workflow in scope, the ones that can still need work */
  openStatusIds: string[];
  /** The workflow a specific report follows, for rows from several projects on one page */
  workflowForProject: (projectId: string | null | undefined) => WorkflowSettings;
}

export function useWorkflowBundle(): {
  bundle: WorkflowBundle;
  isLoading: boolean;
  /** The request failed and no earlier data is cached, so `bundle` holds the defaults */
  loadFailed: boolean;
  refetch: () => void;
} {
  const contextClient = useContext(QueryClientContext);
  const query = useQuery(
    {
      queryKey: workflowKeys.all,
      queryFn: async () => {
        const data = (await api.get('/settings/workflow')).data as Partial<WorkflowBundle>;
        return {
          workflow: data.workflow ?? DEFAULT_WORKFLOW_SETTINGS,
          layout: data.layout ?? EMPTY_WORKFLOW_LAYOUT,
          projectWorkflows: data.projectWorkflows ?? {},
        } satisfies WorkflowBundle;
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

export function useWorkflow(projectId?: string | null): UseWorkflowResult {
  const { bundle, isLoading } = useWorkflowBundle();

  const merged = useMemo(
    () => mergeWorkflows(bundle.workflow, Object.values(bundle.projectWorkflows)),
    [bundle]
  );

  const workflowForProject = useCallback(
    (id: string | null | undefined) =>
      (id ? bundle.projectWorkflows[id] : undefined) ?? bundle.workflow,
    [bundle]
  );

  const workflow = projectId ? workflowForProject(projectId) : merged;

  return useMemo(() => {
    const statusById = new Map(workflow.statuses.map((s) => [s.id, s]));
    const priorityById = new Map(workflow.priorities.map((p) => [p.id, p]));
    const channelById = new Map(workflow.channels.map((c) => [c.id, c]));
    // A status can count as Open in one project and not in another.
    const inScope = projectId
      ? [workflow]
      : [bundle.workflow, ...Object.values(bundle.projectWorkflows)];
    const openIds = new Set(inScope.flatMap(getOpenStatusIds));
    return {
      workflow,
      isLoading,
      statusById,
      priorityById,
      channelById,
      visibleStatuses: getVisibleStatuses(workflow),
      visiblePriorities: getVisiblePriorities(workflow),
      visibleChannels: getVisibleChannels(workflow),
      boardStatuses: getBoardStatuses(workflow),
      openStatusIds: workflow.statuses.map((s) => s.id).filter((id) => openIds.has(id)),
      workflowForProject,
    };
  }, [workflow, isLoading, workflowForProject, projectId, bundle]);
}

/** Statuses in the given order, followed by the ones the order does not list */
export function orderStatuses(
  statuses: readonly WorkflowStatus[],
  statusIds: readonly string[]
): WorkflowStatus[] {
  const byId = new Map(statuses.map((status) => [status.id, status]));
  const ordered = statusIds.flatMap((id) => byId.get(id) ?? []);
  const listed = new Set(statusIds);
  return [...ordered, ...statuses.filter((status) => !listed.has(status.id))];
}

/** Saves a new status order, which is also the board column order, to the workflow it belongs to */
export function useSaveStatusOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      projectId,
      statusIds,
    }: {
      /** A project with a custom workflow, or null for the global workflow */
      projectId: string | null;
      /** The new status order; statuses missing from it keep their place after the listed ones */
      statusIds: readonly string[];
    }): Promise<WorkflowSettings> => {
      // Reorders the workflow as it is saved now, so an edit saved since the drag is kept.
      const current = (
        await api.get(projectId ? `/projects/${projectId}/workflow` : '/settings/workflow')
      ).data.workflow as WorkflowSettings;
      const workflow = { ...current, statuses: orderStatuses(current.statuses, statusIds) };
      if (projectId) await api.put(`/projects/${projectId}/workflow`, workflow);
      else await api.put('/settings', { workflow });
      return workflow;
    },
    // The board shows the pending order until this succeeds, so the cache only takes the order once
    // it is saved; writing it earlier would end the unsaved state while the request can still fail.
    onSuccess: (workflow, { projectId }) => {
      queryClient.setQueryData<WorkflowBundle>(workflowKeys.all, (current) =>
        current
          ? projectId
            ? {
                ...current,
                projectWorkflows: { ...current.projectWorkflows, [projectId]: workflow },
              }
            : { ...current, workflow }
          : current
      );
    },
    onError: (error) => {
      toast.error(apiErrorMessage(error, 'Failed to save the column order'));
    },
    onSettled: (_data, _error, { projectId }) => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      if (projectId)
        void queryClient.invalidateQueries({ queryKey: workflowKeys.project(projectId) });
    },
  });
}
