import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../api/client';
import { apiErrorMessage } from '../lib/apiError';
import { browserTimeZone } from '../lib/dashboard';
import { ASSIGNED_TO_ME_FILTER } from '@shared/types';
import type {
  DashboardOverview,
  DashboardPersonal,
  DashboardRange,
  GamificationTeam,
  Report,
  TeamPeriod,
  ReportStatus,
} from '@shared/types';

const REFRESH_MS = 30_000;

type ReportListKind = 'mine' | 'recent';

export const dashboardKeys = {
  all: ['dashboard'] as const,
  overview: (projectId: string | undefined, range: DashboardRange) =>
    [...dashboardKeys.all, 'overview', projectId ?? null, range] as const,
  /** Keyed by user so one account never renders another account's numbers from the cache */
  personal: (userId: string | undefined) =>
    [...dashboardKeys.all, 'personal', userId ?? null] as const,
  team: (period: TeamPeriod) => [...dashboardKeys.all, 'team', period] as const,
  reports: (
    projectId: string | undefined,
    kind: ReportListKind,
    filters: ReportFilterParams = {}
  ) => [...dashboardKeys.all, 'reports', projectId ?? null, kind, filters] as const,
};

export interface DashboardSelection {
  projectId?: string;
  range: DashboardRange;
  start?: string;
  end?: string;
}

export interface ReportFilterParams {
  categoryId?: string;
  source?: string;
}
export function useDashboardOverview(
  selection: DashboardSelection & ReportFilterParams,
  enabled: boolean
) {
  const { projectId, range } = selection;
  const timeZone = browserTimeZone();
  return useQuery({
    queryKey: [
      ...dashboardKeys.overview(projectId, range),
      selection.start,
      selection.end,
      timeZone,
      selection.categoryId ?? null,
      selection.source ?? null,
    ],
    enabled,
    queryFn: async () => {
      const response = await api.get('/dashboard/overview', {
        params: { ...selection, timeZone },
      });
      return response.data.overview as DashboardOverview;
    },
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });
}

export function useDashboardPersonal(userId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: dashboardKeys.personal(userId),
    queryFn: async () => {
      const response = await api.get('/dashboard/me', {
        params: { timeZone: browserTimeZone() },
      });
      return response.data.personal as DashboardPersonal;
    },
    enabled: enabled && userId !== undefined,
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });
}

export function useDashboardTeam(period: TeamPeriod) {
  return useQuery({
    queryKey: dashboardKeys.team(period),
    queryFn: async () => {
      const response = await api.get('/dashboard/team', { params: { period } });
      return response.data.team as GamificationTeam;
    },
    placeholderData: keepPreviousData,
  });
}

export interface DashboardReportList {
  reports: Report[];
  /** Every matching report; the list holds only the first page */
  total: number;
}

interface ReportListOptions extends ReportFilterParams {
  projectId?: string;
  assignedToMe?: boolean;
  enabled?: boolean;
}

export function useDashboardReports({
  projectId,
  assignedToMe,
  categoryId,
  source,
  enabled = true,
}: ReportListOptions) {
  return useQuery({
    queryKey: dashboardKeys.reports(projectId, assignedToMe ? 'mine' : 'recent', {
      categoryId,
      source,
    }),
    queryFn: async () => {
      const params: Record<string, string> = assignedToMe
        ? {
            assignedTo: ASSIGNED_TO_ME_FILTER,
            statusCategory: 'open',
            sortBy: 'priority',
            sortOrder: 'desc',
            limit: '10',
          }
        : { sortBy: 'createdAt', sortOrder: 'desc', limit: '6' };
      params.dashboard = 'true';
      if (projectId) params.projectId = projectId;
      if (categoryId) params.categoryId = categoryId;
      if (source) params.source = source;
      const response = await api.get('/reports', { params });
      return {
        reports: response.data.data as Report[],
        total: response.data.total as number,
      } satisfies DashboardReportList;
    },
    enabled,
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });
}

interface ReportChange {
  id: string;
  status?: ReportStatus;
  reason?: string;
  assignedTo?: string;
}

function changeMessage(change: ReportChange): string {
  if (change.status === undefined) return 'Report assigned';
  return change.status === 'resolved' ? 'Report resolved' : 'Report status updated';
}

/** `handleError` returns true when it dealt with the error, so no message is shown */
export function useUpdateDashboardReport(
  handleError?: (error: unknown, change: ReportChange) => boolean
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...changes }: ReportChange) => {
      await api.patch(`/reports/${id}`, changes);
    },
    onSuccess: (_, change) => {
      queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['report', change.id] });
      toast.success(changeMessage(change));
    },
    onError: (error, change) => {
      if (handleError?.(error, change)) return;
      toast.error(apiErrorMessage(error, 'Failed to update the report'));
    },
  });
}
