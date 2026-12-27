import { StarRating } from '@shared-ui/components/StarRating';
import type { CategoryFieldRule } from '@shared/categories';
import type { Rating } from '@shared/ratings';
import { ReportCategoryBadge } from '../../components/report/ReportCategoryBadge';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { cn } from '../../lib/utils';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams, useNavigate } from 'react-router-dom';
import { reportOriginState } from '../../lib/reportOrigin';
import { toast } from 'sonner';
import { api, getApiErrorMessage } from '../../api/client';
import { useAuth } from '../../contexts/AuthContext';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { Checkbox } from '../../components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { Label } from '../../components/ui/label';
import { Textarea } from '../../components/ui/textarea';
import { RefreshCw } from 'lucide-react';
import { Spinner } from '../../components/ui/spinner';
import type { ReportShareHandler } from '../../lib/reportsShareExport';
import {
  REPORT_SORT_KEYS,
  REPORT_VIEWS,
  type ReportSortKey,
  type TablePageSize,
} from '@shared/types';
import { usePreference } from '../../hooks/useUserPreferences';
import { DEFAULT_TABLE_PAGE_SIZE, TablePagination } from '../../components/TablePagination';
import { SortableTableHead, type SortDirection } from '../../components/SortableTableHead';
import { FileDropzone } from '../../components/FileDropzone';
import {
  AssigneeDisplay,
  GitHubSyncIcon,
  formatRelativeDate,
} from '../../components/report/ReportFields';
import {
  ReportPriorityLabel,
  ReportStatusLabel,
} from '../../components/report/ReportStatusPriority';
import { useReportCategories, withCategoryLabel } from '../../hooks/useReportCategories';
import { useChannels } from '../../hooks/useChannels';
import { usePriorities } from '../../hooks/usePriorities';
import { useWorkflow } from '../../hooks/useWorkflow';
import { isOpenStatusesFilter, OPEN_STATUSES_OPTION } from '../../lib/openStatusFilter';
import { getDefaultPriorityId, getVisiblePriorities } from '@shared/priorities';
import { getVisibleChannels } from '@shared/channels';
import { ReporterActivityIndicator } from '../../components/report/ReporterActivityIndicator';
import { ReportsToolbar, type ReportsFilterKey } from '../../components/report/ReportsToolbar';
import { useStatusChange } from '../../components/report/useStatusChange';
import { ReportsBulkActionBar } from '../../components/report/ReportsBulkActionBar';
import { ReportsBoard } from './ReportsBoard';
import type {
  ManualReportChannel,
  ProjectSummary,
  Report,
  Submission,
  ReportStatus,
  ReportView,
  User,
} from '@shared/types';

const PROJECT_DEFAULT_ASSIGNEE = '__project_default__';
const UNASSIGNED_ASSIGNEE = '__unassigned__';
const NO_CHANNEL = '__none__';

interface CreateReportFormState {
  categoryId?: string;
  rating?: Rating;
  submissionId: string;
  projectId: string;
  description: string;
  priority: string;
  assignedTo: string;
  reporterName: string;
  reporterEmail: string;
  url: string;
  channel: string;
  files: File[];
}

function buildCreateReportForm(
  defaultProjectId?: string,
  defaultPriority = 'medium'
): CreateReportFormState {
  return {
    projectId: defaultProjectId ?? '',
    submissionId: crypto.randomUUID(),
    description: '',
    priority: defaultPriority,
    assignedTo: PROJECT_DEFAULT_ASSIGNEE,
    reporterName: '',
    reporterEmail: '',
    url: '',
    channel: NO_CHANNEL,
    files: [],
  };
}

function normalizeManualReportUrl(value: string): string {
  const trimmed = value.trim();

  if (!trimmed) {
    return '';
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }

  return `https://${trimmed}`;
}

interface CreateReportFormErrors {
  title?: string;
  reporterEmail?: string;
}

function validateReportTitle(value: string, rule: CategoryFieldRule = 'required') {
  const title = value.trim();
  if (rule === 'hidden') return undefined;
  if (!title && rule === 'required') return 'Title is required';
  if (title && title.length < 4) return 'Title must be at least 4 characters';
  return undefined;
}

// Keep typing local to the field, including the draft when a category hides it.
function CreateReportTitle({
  rule,
  error,
  onErrorChange,
}: {
  rule?: CategoryFieldRule;
  error?: string;
  onErrorChange: (error?: string) => void;
}) {
  const [title, setTitle] = useState('');
  if (rule === 'hidden') return null;

  return (
    <div className="space-y-2">
      <Label htmlFor="create-report-title">Title</Label>
      <Input
        id="create-report-title"
        name="title"
        value={title}
        onChange={(e) => {
          const value = e.target.value;
          setTitle(value);
          if (error) {
            const nextError = validateReportTitle(value, rule);
            if (nextError !== error) onErrorChange(nextError);
          }
        }}
        placeholder="What needs attention?"
        required={rule !== 'optional'}
        maxLength={200}
        aria-invalid={!!error}
        aria-describedby={error ? 'create-report-title-error' : undefined}
      />
      {error && (
        <p id="create-report-title-error" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

const reporterEmailSchema = z.string().email('Please enter a valid email address');

function validateReporterEmail(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  return reporterEmailSchema.safeParse(trimmed).success
    ? undefined
    : 'Please enter a valid email address';
}

const REPORT_LABEL = { singular: 'report', plural: 'reports' };

const DEFAULT_REPORT_SORT: { key: ReportSortKey; direction: SortDirection } = {
  key: 'createdAt',
  direction: 'desc',
};

// Text columns start A to Z; dates and priority start with the newest or most urgent.
const ASCENDING_FIRST: ReportSortKey[] = ['title', 'project', 'status', 'assignee'];

function parseReportSort(params: URLSearchParams): {
  key: ReportSortKey;
  direction: SortDirection;
} {
  const key = REPORT_SORT_KEYS.find((candidate) => candidate === params.get('sort'));
  if (!key) return DEFAULT_REPORT_SORT;
  return { key, direction: params.get('dir') === 'asc' ? 'asc' : 'desc' };
}

const MANUAL_SORT: { key: ReportSortKey; direction: SortDirection } = {
  key: 'position',
  direction: 'asc',
};

function parseStatusFilter(value: string, allStatuses: readonly ReportStatus[]): ReportStatus[] {
  const statuses = allStatuses.filter((status) => value.split(',').includes(status));
  return statuses.length > 0 ? statuses : [...allStatuses];
}

// Rows also open on click for pointer users; the title link is the keyboard and screen reader path.
function ReportTitleLink({
  reportId,
  title,
  active,
  state,
}: {
  reportId: string;
  title: string;
  active?: boolean;
  state: ReturnType<typeof reportOriginState>;
}) {
  return (
    <Link
      to={`/reports/${reportId}`}
      state={state}
      onClick={(event) => event.stopPropagation()}
      className="min-w-0 rounded-sm font-medium wrap-anywhere hover:underline focus-visible:focus-ring"
    >
      <ReporterActivityIndicator active={active} />
      {title}
    </Link>
  );
}

export function Reports({
  projectId: fixedProjectId,
  headerStart,
}: { projectId?: string; headerStart?: ReactNode } = {}) {
  const { user } = useAuth();
  const canManageReports = user?.role === 'admin' || user?.role === 'editor';
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [createDialogKey, setCreateDialogKey] = useState(0);
  const [createForm, setCreateForm] = useState<CreateReportFormState>(() =>
    buildCreateReportForm(fixedProjectId ?? (searchParams.get('projectId') || undefined))
  );
  const [createFormErrors, setCreateFormErrors] = useState<CreateReportFormErrors>({});
  const createScopeProjectId = createForm.projectId || fixedProjectId || null;
  const { visiblePriorities } = usePriorities(createScopeProjectId);
  const { visibleChannels } = useChannels(createScopeProjectId);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const page = parseInt(searchParams.get('page') || '1');
  const [pageSize, setPageSize] = usePreference('reportsPageSize', DEFAULT_TABLE_PAGE_SIZE);
  const [preferredView, setPreferredView] = usePreference('reportsView', 'list', {
    cache: true,
  });
  // A view in the URL wins, so shared links open the view they were copied from.
  const viewParam = REPORT_VIEWS.find((candidate) => candidate === searchParams.get('view'));
  const view = viewParam ?? preferredView;
  // The preference follows a view switch only once the URL changed, since unsaved changes on the
  // board can stop the switch.
  const requestedView = useRef<ReportView | null>(null);
  useEffect(() => {
    if (requestedView.current && viewParam === requestedView.current) {
      setPreferredView(requestedView.current);
      requestedView.current = null;
    }
  }, [viewParam, setPreferredView]);
  const status = searchParams.get('status') || '';
  const priority = searchParams.get('priority') || '';
  const projectId = fixedProjectId ?? (searchParams.get('projectId') || '');
  // A single project in scope gets its own settings; All Projects gets every config combined.
  const { workflow, openStatusIds } = useWorkflow(projectId || null);
  const { changeStatus, retryWithReason, reasonDialog } = useStatusChange();
  // "All open" is judged per project by the server, since a status can be open in only some.
  const openOnly = isOpenStatusesFilter(searchParams, openStatusIds);
  const statusParams: { status?: string; statusCategory?: 'open' } = openOnly
    ? { statusCategory: 'open' }
    : status
      ? { status }
      : {};
  const { priorities: prioritySettings, prioritiesForProject } = usePriorities(projectId || null);
  const categoryBundle = useReportCategories();
  const intakeSettings =
    categoryBundle?.projectCategories[createForm.projectId] ?? categoryBundle?.categories;
  const intakeCategories = intakeSettings?.categories.filter((item) => !item.archived) ?? [];
  const intakeCategory = intakeCategories.find(
    (item) => item.id === (createForm.categoryId ?? intakeSettings?.defaultCategoryId)
  );
  const fields = intakeCategory?.fields;
  const sendsFeedback = intakeCategory?.destination === 'feedback';
  const { channelsForProject } = useChannels(projectId || null);
  const assignedTo = searchParams.get('assignedTo') || '';
  const categoryId = searchParams.get('categoryId') || '';
  const channel = searchParams.get('channel') || '';
  const reporterId = searchParams.get('reporterId') || '';
  const reporterActivity = searchParams.get('reporterActivity') === 'new' ? 'new' : '';
  const requestedSort = parseReportSort(searchParams);
  // Manual order exists only on the board; the list falls back to its default sort.
  const sort = requestedSort.key === 'position' ? DEFAULT_REPORT_SORT : requestedSort;
  const boardSort = searchParams.has('sort') ? requestedSort : MANUAL_SORT;

  const { data: projectsData } = useQuery({
    queryKey: ['project-summaries'],
    queryFn: async () => {
      const response = await api.get('/projects/summaries');
      return response.data.projects as ProjectSummary[];
    },
  });

  const fixedProjectName = fixedProjectId
    ? projectsData?.find((project) => project.id === fixedProjectId)?.name
    : undefined;
  const reportOrigin = reportOriginState({
    path: location.pathname + location.search,
    label: fixedProjectId ? (fixedProjectName ?? 'Project') : 'Reports',
  });
  const openReport = (reportId: string) =>
    navigate(`/reports/${reportId}`, { state: reportOrigin });

  const { data: assignableUsers = [] } = useQuery({
    queryKey: ['assignable-users'],
    queryFn: async () => {
      const response = await api.get('/users/assignable');
      return response.data.users as User[];
    },
    enabled: canManageReports,
  });

  const { data, isLoading } = useQuery({
    queryKey: [
      'reports',
      {
        page,
        pageSize,
        ...statusParams,
        priority,
        projectId,
        assignedTo,
        reporterId,
        reporterActivity,
        categoryId,
        channel,
        sort,
        search: searchParams.get('search'),
      },
    ],
    queryFn: async () => {
      const params: Record<string, string> = { page: String(page), limit: String(pageSize) };
      Object.assign(params, statusParams);
      if (priority) params.priority = priority;
      if (projectId) params.projectId = projectId;
      if (assignedTo) params.assignedTo = assignedTo;
      if (reporterId) params.reporterId = reporterId;
      if (categoryId) params.categoryId = categoryId;
      if (channel) params.channel = channel;
      if (reporterActivity) params.reporterActivity = reporterActivity;
      params.sortBy = sort.key;
      params.sortOrder = sort.direction;
      if (searchParams.get('search')) params.search = searchParams.get('search')!;

      const response = await api.get('/reports', { params });
      return response.data;
    },
    enabled: view === 'list',
  });

  const [boardReports, setBoardReports] = useState<Report[]>([]);
  const shownReports: Report[] = view === 'board' ? boardReports : (data?.data ?? []);
  const selectedReadOnly = shownReports.some(
    (report) => report.licenseLocked && selectedIds.has(report.id)
  );

  const lastAttempt = useRef<{
    submissionId: string;
    data: string;
    files?: File[];
    edited: boolean;
  } | null>(null);
  const createReportMutation = useMutation({
    mutationFn: async (form: CreateReportFormState & { title: string }) => {
      const formData = new FormData();
      const payload = {
        projectId: form.projectId,
        categoryId: intakeCategory?.id,
        rating: fields?.rating !== 'hidden' ? form.rating : undefined,
        submissionId: form.submissionId,
        title: fields?.title !== 'hidden' ? form.title.trim() || undefined : undefined,
        description:
          fields?.description !== 'hidden' ? form.description.trim() || undefined : undefined,
        priority: fields?.priority === 'hidden' ? undefined : form.priority,
        assignedTo: sendsFeedback
          ? undefined
          : form.assignedTo === PROJECT_DEFAULT_ASSIGNEE
            ? undefined
            : form.assignedTo === UNASSIGNED_ASSIGNEE
              ? null
              : form.assignedTo,
        reporterName: fields?.name !== 'hidden' ? form.reporterName.trim() || undefined : undefined,
        reporterEmail:
          fields?.email !== 'hidden' ? form.reporterEmail.trim() || undefined : undefined,
        url: normalizeManualReportUrl(form.url) || undefined,
        channel: form.channel === NO_CHANNEL ? undefined : (form.channel as ManualReportChannel),
      };

      const data = JSON.stringify(payload);
      const files = fields?.media === 'hidden' ? undefined : form.files;
      const previous = lastAttempt.current;
      // After multiple lost responses, any earlier attempt may be the one that was saved.
      const edited =
        previous?.submissionId === form.submissionId &&
        (previous.edited || previous.data !== data || previous.files !== files);
      lastAttempt.current = { submissionId: form.submissionId, data, files, edited };
      formData.append('data', data);
      for (const file of files ?? []) formData.append('files', file);

      const response = await api.post<{ report: Submission; replayed?: boolean }>(
        '/reports',
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
        }
      );
      return { report: response.data.report, keepDraft: response.data.replayed && edited };
    },
    onSuccess: ({ report, keepDraft }) => {
      lastAttempt.current = null;
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      void queryClient.invalidateQueries({ queryKey: ['feedback'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (keepDraft) return;
      setShowCreateDialog(false);
      setCreateForm(buildCreateReportForm(report.projectId));
      setCreateFormErrors({});
      toast.success(report.status === null ? 'Feedback recorded' : 'Report created successfully');
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error, 'Failed to create report'));
    },
  });

  const savedReport = createReportMutation.data?.keepDraft
    ? createReportMutation.data.report
    : null;

  const bulkUpdateMutation = useMutation({
    mutationFn: async ({
      ids,
      updates,
    }: {
      ids: string[];
      updates: {
        status?: string;
        priority?: string;
        assignedTo?: string | null;
        reason?: string;
      };
    }) => {
      const response = await api.post('/reports/bulk-update', { ids, updates });
      const count: number = response.data.updated;
      return { count, skipped: ids.length - count, updates };
    },
    onSuccess: ({ count, skipped, updates }) => {
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      setSelectedIds(new Set());

      // The server skips reports that changed, or whose workflow changed, while it was saving.
      if (skipped > 0) {
        toast.error(
          `${skipped} ${skipped === 1 ? 'report was' : 'reports were'} not updated. Check ${skipped === 1 ? 'it' : 'them'} and try again.`
        );
      }
      if (count === 0) return;

      const reportText = count === 1 ? 'report' : 'reports';
      if (updates.status) {
        const statusLabel =
          workflow.statuses.find((item) => item.id === updates.status)?.label ?? updates.status;
        toast.success(`Updated status to "${statusLabel}" for ${count} ${reportText}`);
      } else if (updates.priority) {
        const priorityLabel =
          prioritySettings.priorities.find((item) => item.id === updates.priority)?.label ??
          updates.priority;
        toast.success(`Updated priority to "${priorityLabel}" for ${count} ${reportText}`);
      } else if (updates.assignedTo !== undefined) {
        const assigneeName =
          updates.assignedTo === null
            ? 'unassigned'
            : assignableUsers.find((assignee) => assignee.id === updates.assignedTo)?.name ||
              'updated assignee';
        toast.success(
          updates.assignedTo === null
            ? `Unassigned ${count} ${reportText}`
            : `Assigned ${count} ${reportText} to ${assigneeName}`
        );
      }
    },
    onError: () => {
      toast.error('Failed to update reports');
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map((id) => api.delete(`/reports/${id}`)));
      return ids.filter((_, index) => results[index]?.status === 'rejected');
    },
    onSuccess: (failed, ids) => {
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['viewed-reports'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      setSelectedIds(new Set(failed));
      setShowDeleteConfirm(false);

      if (failed.length) {
        toast.error(`Failed to delete ${failed.length} of ${ids.length} selected reports`);
        return;
      }
      const reportText = ids.length === 1 ? 'report' : 'reports';
      toast.success(`Deleted ${ids.length} ${reportText}`);
    },
  });

  const handleSelectAll = (checked: boolean) => {
    if (checked && data?.data) {
      setSelectedIds(new Set(data.data.map((r: Report) => r.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const handleSelectOne = (id: string, checked: boolean) => {
    const newSet = new Set(selectedIds);
    if (checked) {
      newSet.add(id);
    } else {
      newSet.delete(id);
    }
    setSelectedIds(newSet);
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const openCreateDialog = () => {
    lastAttempt.current = null;
    createReportMutation.reset();
    const available = projectsData?.filter(
      (project) => !project.licenseLocked && project.isActive !== false
    );
    const createProjectId =
      available?.find((project) => project.id === projectId)?.id || available?.[0]?.id;
    setCreateForm(
      buildCreateReportForm(
        createProjectId,
        getDefaultPriorityId(prioritiesForProject(createProjectId))
      )
    );
    setCreateFormErrors({});
    // Reset the title even during the exit animation. Unlike submissionId, this key survives category changes.
    setCreateDialogKey((key) => key + 1);
    setShowCreateDialog(true);
  };

  const updateCreateForm = <K extends keyof CreateReportFormState>(
    key: K,
    value: CreateReportFormState[K]
  ) => {
    setCreateForm((current) => {
      const next = { ...current, [key]: value };
      if (key === 'projectId' || key === 'categoryId') {
        next.rating = undefined;
        next.files = [];
        next.submissionId = crypto.randomUUID();
        if (key === 'projectId') next.categoryId = undefined;
      }
      if (key === 'projectId') {
        const projectPriorities = prioritiesForProject(next.projectId);
        const priorityValid = getVisiblePriorities(projectPriorities).some(
          (item) => item.id === next.priority
        );
        if (!priorityValid) next.priority = getDefaultPriorityId(projectPriorities);
        const projectChannels = channelsForProject(next.projectId);
        const channelValid = getVisibleChannels(projectChannels).some(
          (item) => item.id === next.channel
        );
        if (!channelValid) next.channel = NO_CHANNEL;
      }
      return next;
    });
    if (key === 'reporterEmail' && createFormErrors.reporterEmail) {
      setCreateFormErrors((current) => ({
        ...current,
        reporterEmail: validateReporterEmail(String(value)),
      }));
    }
  };

  const handleBulkStatusUpdate = (newStatus: string) => {
    const ids = Array.from(selectedIds);
    const selected = shownReports.filter((report) => selectedIds.has(report.id));
    const send = (reason: string | undefined) =>
      bulkUpdateMutation.mutate(
        { ids, updates: { status: newStatus, reason } },
        { onError: (error) => void retryWithReason(error, selected, newStatus, send) }
      );
    changeStatus(selected, newStatus, send);
  };

  const handleBulkPriorityUpdate = (newPriority: string) => {
    bulkUpdateMutation.mutate({
      ids: Array.from(selectedIds),
      updates: { priority: newPriority },
    });
  };

  const handleBulkAssigneeUpdate = (assigneeId: string | null) => {
    bulkUpdateMutation.mutate({
      ids: Array.from(selectedIds),
      updates: { assignedTo: assigneeId },
    });
  };

  const handleBulkDelete = () => {
    bulkDeleteMutation.mutate(Array.from(selectedIds));
  };

  const handleBulkShare: ReportShareHandler = (label, download) => {
    const selectedReports = shownReports.filter((report) => selectedIds.has(report.id));

    if (selectedReports.length === 0) {
      toast.error('No reports selected to share');
      return;
    }

    try {
      download(selectedReports.map((report) => withCategoryLabel(categoryBundle, report)));
      toast.success(`Shared ${selectedReports.length} reports as ${label}`);
    } catch {
      toast.error('Failed to share reports');
    }
  };

  const handleSearch = (search: string) => {
    const params = new URLSearchParams(searchParams);
    if (search) {
      params.set('search', search);
    } else {
      params.delete('search');
    }
    params.set('page', '1');
    setSearchParams(params);
  };

  const handleFilterChange = (key: ReportsFilterKey, value: string) => {
    const params = new URLSearchParams(searchParams);
    // The status picker covers two parameters, so each choice replaces both.
    if (key === 'status') params.delete('statusCategory');
    if (key === 'status' && value === OPEN_STATUSES_OPTION) {
      params.delete('status');
      params.set('statusCategory', 'open');
    } else if (value && value !== 'all') {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    params.set('page', '1');
    setSearchParams(params);
  };

  const handlePageChange = (nextPage: number) => {
    const params = new URLSearchParams(searchParams);
    params.set('page', String(nextPage));
    setSearchParams(params);
  };

  const handleSort = (key: ReportSortKey) => {
    const direction: SortDirection =
      sort.key === key
        ? sort.direction === 'asc'
          ? 'desc'
          : 'asc'
        : ASCENDING_FIRST.includes(key)
          ? 'asc'
          : 'desc';
    const params = new URLSearchParams(searchParams);
    if (key === DEFAULT_REPORT_SORT.key && direction === DEFAULT_REPORT_SORT.direction) {
      params.delete('sort');
      params.delete('dir');
    } else {
      params.set('sort', key);
      params.set('dir', direction);
    }
    params.set('page', '1');
    setSearchParams(params);
  };

  const handleBoardSort = (key: ReportSortKey) => {
    const direction: SortDirection = ASCENDING_FIRST.includes(key) ? 'asc' : 'desc';
    // Reads the latest params, since a drop can switch to Manual after other changes.
    setSearchParams((current) => {
      const params = new URLSearchParams(current);
      if (key === MANUAL_SORT.key) {
        params.delete('sort');
        params.delete('dir');
      } else {
        params.set('sort', key);
        params.set('dir', direction);
      }
      return params;
    });
  };

  const handleViewChange = (nextView: ReportView) => {
    setSelectedIds(new Set());
    requestedView.current = nextView;
    setSearchParams((current) => {
      const params = new URLSearchParams(current);
      params.set('view', nextView);
      params.delete('page');
      return params;
    });
  };

  const handlePageSizeChange = (nextPageSize: TablePageSize) => {
    setPageSize(nextPageSize);
    handlePageChange(1);
  };

  const handleCreateReport = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (createReportMutation.isPending || savedReport) return;
    const title = String(new FormData(e.currentTarget).get('title') ?? '');
    const nextErrors: CreateReportFormErrors = {
      title: validateReportTitle(title, fields?.title),
    };

    const reporterEmailError = validateReporterEmail(createForm.reporterEmail);
    if (fields?.email !== 'hidden' && reporterEmailError) {
      nextErrors.reporterEmail = reporterEmailError;
    }

    if (nextErrors.title || nextErrors.reporterEmail) {
      setCreateFormErrors(nextErrors);
      return;
    }

    setCreateFormErrors({});
    if (
      fields?.media === 'required' &&
      !createForm.files.some((file) => /^(image|video)\//.test(file.type))
    ) {
      toast.error('Attach an image or video');
      return;
    }
    createReportMutation.mutate({ ...createForm, title });
  };

  return (
    <div className="space-y-6">
      {(!fixedProjectId || headerStart) && (
        <div>
          {fixedProjectId ? (
            headerStart
          ) : (
            <div className="space-y-1">
              <h1 className="text-2xl font-bold">Reports</h1>
              <p className="text-muted-foreground">
                Track and triage bug reports from all projects. Open a report to see its captures,
                logs, and activity.
              </p>
            </div>
          )}
        </div>
      )}

      <ReportsToolbar
        initialSearch={searchParams.get('search') || ''}
        onSearchSubmit={handleSearch}
        filters={{
          status: openOnly ? OPEN_STATUSES_OPTION : status,
          priority,
          projectId,
          assignedTo,
          reporterActivity,
          categoryId,
          channel,
        }}
        onFilterChange={handleFilterChange}
        projects={projectsData}
        showProjectFilter={!fixedProjectId}
        assignableUsers={assignableUsers}
        showAssigneeFilter={canManageReports}
        view={view}
        onViewChange={handleViewChange}
        boardSort={boardSort.key}
        onBoardSortChange={handleBoardSort}
        canCreate={canManageReports}
        onCreate={openCreateDialog}
      />

      {reporterId && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Filtered by reporter</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.delete('reporterId');
              next.delete('page');
              setSearchParams(next);
            }}
          >
            Clear reporter filter
          </Button>
        </div>
      )}

      {selectedIds.size > 0 && (
        <ReportsBulkActionBar
          selectedCount={selectedIds.size}
          selectedReports={shownReports.filter((report) => selectedIds.has(report.id))}
          onClear={clearSelection}
          updating={bulkUpdateMutation.isPending}
          deleting={bulkDeleteMutation.isPending}
          readOnly={selectedReadOnly}
          canAssign={canManageReports}
          assignableUsers={assignableUsers}
          onStatusChange={handleBulkStatusUpdate}
          onPriorityChange={handleBulkPriorityUpdate}
          onAssigneeChange={handleBulkAssigneeUpdate}
          onShare={handleBulkShare}
          onDelete={() => setShowDeleteConfirm(true)}
        />
      )}

      {reasonDialog}

      <Dialog
        open={showCreateDialog}
        onOpenChange={(open) => {
          if (!createReportMutation.isPending) setShowCreateDialog(open);
        }}
      >
        <DialogContent
          showCloseButton={!createReportMutation.isPending}
          className="max-h-[calc(100dvh-2rem)] max-w-2xl"
        >
          <DialogHeader>
            <DialogTitle>Create Report</DialogTitle>
            <DialogDescription>
              Create a manual report for issues that did not come from the widget.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={handleCreateReport}
            noValidate
            className="flex min-h-0 flex-1 flex-col gap-4"
          >
            <fieldset disabled={createReportMutation.isPending} className="contents">
              <DialogBody className="flex-1" contentClassName="space-y-4 py-1">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="create-report-project">Project</Label>
                    <Select
                      value={createForm.projectId}
                      onValueChange={(value) => updateCreateForm('projectId', value)}
                    >
                      <SelectTrigger id="create-report-project">
                        <SelectValue placeholder="Select project" />
                      </SelectTrigger>
                      <SelectContent>
                        {projectsData?.map((project) => (
                          <SelectItem
                            key={project.id}
                            value={project.id}
                            disabled={project.licenseLocked || project.isActive === false}
                          >
                            {project.name}
                            {project.licenseLocked ? ' (read-only)' : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="create-report-category">Category</Label>
                    <Select
                      value={intakeCategory?.id ?? ''}
                      onValueChange={(id) => updateCreateForm('categoryId', id)}
                    >
                      <SelectTrigger id="create-report-category">
                        <SelectValue placeholder="Choose a category" />
                      </SelectTrigger>
                      <SelectContent>
                        {intakeCategories.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-sm text-muted-foreground">
                      {intakeCategory
                        ? sendsFeedback
                          ? 'Sends to Feedback'
                          : 'Sends to Reports'
                        : 'Choose an available category to continue'}
                    </p>
                  </div>
                  {fields?.priority !== 'hidden' && (
                    <div className="space-y-2">
                      <Label htmlFor="create-report-priority">Priority</Label>
                      <Select
                        value={createForm.priority}
                        onValueChange={(value) => updateCreateForm('priority', value)}
                      >
                        <SelectTrigger id="create-report-priority">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {visiblePriorities.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>

                {fields && fields.rating !== 'hidden' && (
                  <StarRating
                    label="Rating"
                    clearLabel="Clear rating"
                    value={createForm.rating}
                    required={fields.rating === 'required'}
                    onChange={(rating) => updateCreateForm('rating', rating)}
                    starLabel={(score) => `${score} out of 5 stars`}
                  />
                )}
                <CreateReportTitle
                  key={createDialogKey}
                  rule={fields?.title}
                  error={createFormErrors.title}
                  onErrorChange={(title) =>
                    setCreateFormErrors((current) => ({ ...current, title }))
                  }
                />

                {fields?.description !== 'hidden' && (
                  <div className="space-y-2">
                    <Label htmlFor="create-report-description">Description</Label>
                    <Textarea
                      id="create-report-description"
                      required={fields?.description === 'required'}
                      value={createForm.description}
                      onChange={(e) => updateCreateForm('description', e.target.value)}
                      placeholder="Add context, reproduction notes, or customer details"
                      rows={4}
                    />
                  </div>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  {!sendsFeedback && (
                    <div className="space-y-2">
                      <Label htmlFor="create-report-assignee">Assignee</Label>
                      <Select
                        value={createForm.assignedTo}
                        onValueChange={(value) => updateCreateForm('assignedTo', value)}
                      >
                        <SelectTrigger id="create-report-assignee">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={PROJECT_DEFAULT_ASSIGNEE}>
                            Use project default
                          </SelectItem>
                          <SelectItem value={UNASSIGNED_ASSIGNEE}>Unassigned</SelectItem>
                          {assignableUsers.map((assignee) => (
                            <SelectItem key={assignee.id} value={assignee.id}>
                              {assignee.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="create-report-channel">Channel</Label>
                    <Select
                      value={createForm.channel}
                      onValueChange={(value) => updateCreateForm('channel', value)}
                    >
                      <SelectTrigger id="create-report-channel">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_CHANNEL}>No channel</SelectItem>
                        {visibleChannels.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  {fields?.name !== 'hidden' && (
                    <div className="space-y-2">
                      <Label htmlFor="create-report-reporter-name">Reporter Name</Label>
                      <Input
                        id="create-report-reporter-name"
                        required={fields?.name === 'required'}
                        value={createForm.reporterName}
                        onChange={(e) => updateCreateForm('reporterName', e.target.value)}
                      />
                    </div>
                  )}

                  {fields?.email !== 'hidden' && (
                    <div className="space-y-2">
                      <Label htmlFor="create-report-reporter-email">Reporter Email</Label>
                      <Input
                        id="create-report-reporter-email"
                        required={fields?.email === 'required'}
                        type="email"
                        value={createForm.reporterEmail}
                        onChange={(e) => updateCreateForm('reporterEmail', e.target.value)}
                        onBlur={(e) =>
                          setCreateFormErrors((current) => ({
                            ...current,
                            reporterEmail: validateReporterEmail(e.target.value),
                          }))
                        }
                        aria-invalid={!!createFormErrors.reporterEmail}
                        aria-describedby={
                          createFormErrors.reporterEmail
                            ? 'create-report-reporter-email-error'
                            : undefined
                        }
                      />
                      {createFormErrors.reporterEmail && (
                        <p
                          id="create-report-reporter-email-error"
                          className="text-xs text-destructive"
                        >
                          {createFormErrors.reporterEmail}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="create-report-url">URL</Label>
                  <Input
                    id="create-report-url"
                    type="text"
                    inputMode="url"
                    value={createForm.url}
                    onChange={(e) => updateCreateForm('url', e.target.value)}
                    onBlur={(e) =>
                      updateCreateForm('url', normalizeManualReportUrl(e.target.value))
                    }
                    placeholder="https://example.com/page"
                  />
                </div>

                {fields?.media !== 'hidden' && (
                  <div className="space-y-2">
                    <Label htmlFor="create-report-files">
                      Files{fields?.media === 'required' && ' (image or video required)'}
                    </Label>
                    <FileDropzone
                      id="create-report-files"
                      files={createForm.files}
                      onChange={(files) => updateCreateForm('files', files)}
                      accept="image/*,video/*,application/pdf,text/plain,application/json,.json,.txt,.pdf"
                      helperText="Supported: images, videos, PDF, text, and JSON files"
                      disabled={createReportMutation.isPending}
                    />
                  </div>
                )}
              </DialogBody>
            </fieldset>

            {savedReport && (
              <p role="alert" className="text-sm">
                Your earlier submission was saved. Later edits may be missing. Copy any edits you
                want to keep before closing.{' '}
                <Link
                  className="underline"
                  to={`/reports/${savedReport.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open saved submission
                </Link>
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCreateDialog(false)}
                disabled={createReportMutation.isPending}
              >
                {savedReport ? 'Done' : 'Cancel'}
              </Button>
              <Button
                type="submit"
                disabled={
                  !!savedReport ||
                  createReportMutation.isPending ||
                  !createForm.projectId ||
                  !intakeCategory ||
                  (fields?.rating === 'required' && !createForm.rating) ||
                  (fields?.description === 'required' && !createForm.description.trim()) ||
                  (fields?.email === 'required' && !createForm.reporterEmail.trim()) ||
                  (fields?.name === 'required' && !createForm.reporterName.trim()) ||
                  Boolean(
                    projectsData?.find((project) => project.id === createForm.projectId)
                      ?.licenseLocked
                  )
                }
              >
                {createReportMutation.isPending ? (
                  <>
                    <Spinner size="sm" className="mr-2" />
                    Creating...
                  </>
                ) : sendsFeedback ? (
                  'Record feedback'
                ) : (
                  'Create Report'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selectedIds.size} reports?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. The selected reports and all their associated files will
              be permanently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleteMutation.isPending || selectedReadOnly}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="outline-destructive"
              onClick={handleBulkDelete}
              disabled={bulkDeleteMutation.isPending || selectedReadOnly}
            >
              {bulkDeleteMutation.isPending ? (
                <>
                  <Spinner size="sm" className="mr-2" />
                  Deleting...
                </>
              ) : (
                'Delete'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {view === 'board' ? (
        <ReportsBoard
          filters={{
            priority,
            projectId,
            assignedTo,
            reporterId,
            reporterActivity,
            categoryId,
            channel,
            statusCategory: statusParams.statusCategory,
            search: searchParams.get('search') || '',
            sortBy: boardSort.key,
            sortOrder: boardSort.direction,
          }}
          visibleStatuses={parseStatusFilter(
            openOnly ? openStatusIds.join(',') : status,
            workflow.statuses.map((item) => item.id)
          )}
          canManageReports={canManageReports}
          canEditWorkflow={user?.role === 'admin'}
          showProject={!fixedProjectId}
          onOpenReport={openReport}
          onManualOrder={() => handleBoardSort(MANUAL_SORT.key)}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          onReportsChange={setBoardReports}
        />
      ) : (
        <>
          {/* Reports: mobile card list */}
          <div className="md:hidden space-y-3">
            {isLoading ? (
              <div className="flex justify-center py-12">
                <Spinner className="text-primary" />
              </div>
            ) : data?.data?.length === 0 ? (
              <Card>
                <CardContent className="p-12 text-center text-muted-foreground">
                  No reports found
                </CardContent>
              </Card>
            ) : (
              data?.data?.map((report: Report) => (
                <Card
                  key={report.id}
                  className={cn(
                    'cursor-pointer hover:bg-primary-tint',
                    selectedIds.has(report.id) ? 'bg-muted/30' : ''
                  )}
                  onClick={() => openReport(report.id)}
                >
                  <CardContent className="p-4">
                    <div className="flex items-start gap-3">
                      <div onClick={(e) => e.stopPropagation()} className="mt-0.5">
                        <Checkbox
                          checked={selectedIds.has(report.id)}
                          onCheckedChange={(checked) =>
                            handleSelectOne(report.id, checked as boolean)
                          }
                          aria-label={`Select ${report.title}`}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <ReportTitleLink
                            reportId={report.id}
                            title={report.title}
                            active={report.hasNewReporterActivity}
                            state={reportOrigin}
                          />
                          <ReportCategoryBadge {...report} />
                        </div>
                        {report.licenseLocked && (
                          <p className="text-xs text-muted-foreground">Read-only · License limit</p>
                        )}
                        <p className="text-sm text-muted-foreground truncate">
                          {report.metadata?.url || 'No URL'}
                        </p>
                        {report.reporterEmail && (
                          <p className="text-xs text-muted-foreground">
                            {report.reporterName || report.reporterEmail}
                          </p>
                        )}
                        <div className="mt-2">
                          <AssigneeDisplay user={report.assignee} compact />
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          <ReportStatusLabel status={report.status} projectId={report.projectId} />
                          <ReportPriorityLabel
                            priority={report.priority}
                            projectId={report.projectId}
                          />
                          <span className="text-xs text-muted-foreground">
                            {report.projectName || 'Unknown'}
                          </span>
                          <GitHubSyncIcon report={report} />
                          <span className="text-xs text-muted-foreground ml-auto">
                            {formatRelativeDate(report.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
            {data && data.total > 0 && (
              <TablePagination
                total={data.total}
                page={page}
                pageSize={pageSize}
                onPageChange={handlePageChange}
                onPageSizeChange={handlePageSizeChange}
                itemLabel={REPORT_LABEL}
              />
            )}
          </div>

          {/* Reports table */}
          <Card className="@container hidden md:block">
            <Table stickyHeader>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12.5">
                    <Checkbox
                      checked={
                        data?.data?.length > 0 &&
                        data.data.every((r: Report) => selectedIds.has(r.id))
                      }
                      onCheckedChange={handleSelectAll}
                      aria-label="Select all"
                    />
                  </TableHead>
                  <SortableTableHead
                    label="Report"
                    sortKey="title"
                    activeKey={sort.key}
                    direction={sort.direction}
                    onSort={handleSort}
                  />
                  <SortableTableHead
                    label="Project"
                    sortKey="project"
                    activeKey={sort.key}
                    direction={sort.direction}
                    onSort={handleSort}
                  />
                  <SortableTableHead
                    label="Status"
                    sortKey="status"
                    activeKey={sort.key}
                    direction={sort.direction}
                    onSort={handleSort}
                  />
                  <SortableTableHead
                    label="Priority"
                    sortKey="priority"
                    activeKey={sort.key}
                    direction={sort.direction}
                    onSort={handleSort}
                  />
                  <SortableTableHead
                    label="Assignee"
                    sortKey="assignee"
                    activeKey={sort.key}
                    direction={sort.direction}
                    onSort={handleSort}
                  />
                  <TableHead className="w-12.5">
                    <RefreshCw className="h-4 w-4" />
                  </TableHead>
                  <SortableTableHead
                    label="Created"
                    sortKey="createdAt"
                    activeKey={sort.key}
                    direction={sort.direction}
                    onSort={handleSort}
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-12">
                      <Spinner className="mx-auto text-primary" />
                    </TableCell>
                  </TableRow>
                ) : data?.data?.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-12 text-muted-foreground">
                      No reports found
                    </TableCell>
                  </TableRow>
                ) : (
                  data?.data?.map((report: Report) => (
                    <TableRow
                      key={report.id}
                      className={cn(
                        'cursor-pointer hover:bg-primary-tint',
                        selectedIds.has(report.id) ? 'bg-muted/30' : ''
                      )}
                      onClick={() => openReport(report.id)}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selectedIds.has(report.id)}
                          onCheckedChange={(checked) =>
                            handleSelectOne(report.id, checked as boolean)
                          }
                          aria-label={`Select ${report.title}`}
                        />
                      </TableCell>
                      <TableCell className="w-[45%] min-w-48 max-w-0">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <ReportTitleLink
                            reportId={report.id}
                            title={report.title}
                            active={report.hasNewReporterActivity}
                            state={reportOrigin}
                          />
                          <ReportCategoryBadge {...report} />
                        </div>
                        {report.licenseLocked && (
                          <p className="text-xs text-muted-foreground">Read-only · License limit</p>
                        )}
                        <p className="truncate text-sm text-muted-foreground">
                          {report.metadata?.url || 'No URL'}
                        </p>
                        {report.reporterEmail && (
                          <p className="text-xs text-muted-foreground">
                            {report.reporterName || report.reporterEmail}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="@6xl:whitespace-nowrap">
                        <span className="text-sm text-muted-foreground @6xl:block @6xl:max-w-60 @6xl:truncate">
                          {report.projectName || 'Unknown'}
                        </span>
                      </TableCell>
                      <TableCell className="@6xl:whitespace-nowrap">
                        <ReportStatusLabel status={report.status} projectId={report.projectId} />
                      </TableCell>
                      <TableCell className="@6xl:whitespace-nowrap">
                        <ReportPriorityLabel
                          priority={report.priority}
                          projectId={report.projectId}
                        />
                      </TableCell>
                      <TableCell className="@6xl:whitespace-nowrap">
                        <AssigneeDisplay user={report.assignee} compact />
                      </TableCell>
                      <TableCell>
                        <GitHubSyncIcon report={report} />
                      </TableCell>
                      <TableCell className="text-muted-foreground @6xl:whitespace-nowrap">
                        {formatRelativeDate(report.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>

            {data && (
              <TablePagination
                className="border-t px-4 py-3"
                total={data.total}
                page={page}
                pageSize={pageSize}
                onPageChange={handlePageChange}
                onPageSizeChange={handlePageSizeChange}
                itemLabel={REPORT_LABEL}
              />
            )}
          </Card>
        </>
      )}
      {/* Room at the end of the list, so the floating selection bar never hides the last rows. */}
      {view === 'list' && selectedIds.size > 0 && <div aria-hidden="true" className="h-16" />}
    </div>
  );
}
