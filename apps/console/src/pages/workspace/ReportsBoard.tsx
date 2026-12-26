import { ReportCategoryBadge } from '../../components/report/ReportCategoryBadge';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import {
  canTransitionStatus,
  getNextSteps,
  type NextStep,
  type WorkflowColor,
  type WorkflowStatusIcon,
} from '@shared/workflow';
import type {
  PaginatedResponse,
  Report,
  ReportBoardMove,
  ReportBoardScope,
  ReportStatus,
  ReportSortKey,
} from '@shared/types';
import { ReporterActivityIndicator } from '../../components/report/ReporterActivityIndicator';
import { api, getApiErrorMessage } from '../../api/client';
import { usePreference } from '../../hooks/useUserPreferences';
import { useFillScrollParentHeight } from '../../hooks/useFillScrollParentHeight';
import { usePriorities } from '../../hooks/usePriorities';
import {
  orderStatuses,
  useSaveStatusOrder,
  useWorkflow,
  useWorkflowBundle,
} from '../../hooks/useWorkflow';
import { Button } from '../../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu';
import {
  ReportBoard,
  type BoardSelection,
  type ReportBoardColumnData,
} from '@shared-ui/components/report-board/ReportBoard';
import {
  DraggableReportBoard,
  type BoardPlacement,
} from '../../components/report-board/DraggableReportBoard';
import {
  AssigneeDisplay,
  GitHubSyncIcon,
  formatRelativeDate,
} from '../../components/report/ReportFields';
import { NextStepLabel } from '../../components/report/NextStepLabel';
import { useStatusChange } from '../../components/report/useStatusChange';
import { ReportPriorityIcon } from '../../components/report/ReportStatusPriority';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';

const BOARD_MIN_HEIGHT = 320;
// A dragged column order belongs to the board, project and columns on screen.
// `tab` covers the project page, where leaving the Reports tab unmounts the board.
const BOARD_SCOPE_PARAMS = ['projectId', 'view', 'status', 'statusCategory', 'tab'] as const;
const BOARD_PAGE_SIZE = 20;
const NO_COLLAPSED_COLUMNS: ReportStatus[] = [];

export interface ReportsBoardFilters {
  categoryId?: string;
  channel?: string;
  reporterActivity?: 'new' | '';
  reporterId?: string;
  statusCategory?: 'open';
  priority: string;
  projectId: string;
  assignedTo: string;
  search: string;
  sortBy: ReportSortKey;
  sortOrder: 'asc' | 'desc';
}

type ReportPage = PaginatedResponse<Report>;
type ColumnData = InfiniteData<ReportPage, string | null>;

interface Neighbors {
  previousId: string | null;
  nextId: string | null;
}

function columnQueryKey(status: string, filters: ReportsBoardFilters): QueryKey {
  return ['reports', 'board', status, filters];
}

/** The reports the board shows, so a drop on a sorted board only reorders those */
function boardScope(
  filters: ReportsBoardFilters,
  statuses: readonly ReportStatus[],
  validPriorities: ReadonlySet<string>
): ReportBoardScope {
  const priority = filters.priority
    .split(',')
    .filter((value) => Boolean(value) && validPriorities.has(value));
  return {
    projectId: filters.projectId || undefined,
    reporterId: filters.reporterId || undefined,
    ...(filters.categoryId && { categoryId: filters.categoryId }),
    channel: filters.channel || undefined,
    reporterActivity: filters.reporterActivity || undefined,
    status: [...statuses],
    statusCategory: filters.statusCategory,
    priority: priority.length > 0 ? priority : undefined,
    assignedTo: filters.assignedTo || undefined,
    search: filters.search || undefined,
  };
}

// A report that moved while pages were loading can come back on a later page; keep the first.
function uniqueReports(reports: Report[]): Report[] {
  const seen = new Set<string>();
  return reports.filter((report) => {
    if (seen.has(report.id)) return false;
    seen.add(report.id);
    return true;
  });
}

interface BoardColumnSourceProps {
  status: string;
  filters: ReportsBoardFilters;
  onColumn: (status: string, column: ReportBoardColumnData<Report>) => void;
}

/** Loads one status column's reports and hands the column to the board */
function BoardColumnSource({ status, filters, onColumn }: BoardColumnSourceProps) {
  const query = useInfiniteQuery({
    queryKey: columnQueryKey(status, filters),
    queryFn: async ({ pageParam }) => {
      const params: Record<string, string> = {
        status,
        limit: String(BOARD_PAGE_SIZE),
        sortBy: filters.sortBy,
        sortOrder: filters.sortOrder,
      };
      if (pageParam) params.after = pageParam;
      if (filters.statusCategory) params.statusCategory = filters.statusCategory;
      if (filters.priority) params.priority = filters.priority;
      if (filters.projectId) params.projectId = filters.projectId;
      if (filters.assignedTo) params.assignedTo = filters.assignedTo;
      if (filters.reporterId) params.reporterId = filters.reporterId;
      if (filters.categoryId) params.categoryId = filters.categoryId;
      if (filters.channel) params.channel = filters.channel;
      if (filters.reporterActivity) params.reporterActivity = filters.reporterActivity;
      if (filters.search) params.search = filters.search;
      const response = await api.get<ReportPage>('/reports', { params });
      return response.data;
    },
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const { data, isPending, isFetchingNextPage, hasNextPage, isError, isFetchNextPageError } = query;
  const { fetchNextPage, refetch } = query;
  const column = useMemo<ReportBoardColumnData<Report>>(
    () => ({
      status,
      items: uniqueReports(data?.pages.flatMap((page) => page.data) ?? []),
      total: data?.pages[0]?.total ?? 0,
      loading: isPending,
      loadingMore: isFetchingNextPage,
      hasMore: hasNextPage,
      onLoadMore: () => void fetchNextPage(),
      error: isError,
      onRetry: () => void (isFetchNextPageError ? fetchNextPage() : refetch()),
    }),
    [
      status,
      data,
      isPending,
      isFetchingNextPage,
      hasNextPage,
      isError,
      isFetchNextPageError,
      fetchNextPage,
      refetch,
    ]
  );

  // A layout effect, so an optimistic move shows on the board in the same frame as the drop.
  useLayoutEffect(() => onColumn(status, column), [status, column, onColumn]);
  return null;
}

function loadingColumn(
  status: string,
  icon?: WorkflowStatusIcon,
  color?: WorkflowColor
): ReportBoardColumnData<Report> {
  return {
    status,
    icon,
    color,
    items: [],
    total: 0,
    loading: true,
    loadingMore: false,
    hasMore: false,
    onLoadMore: () => undefined,
  };
}

function neighborsIn(data: ColumnData | undefined, reportId: string): Neighbors | undefined {
  const ids = uniqueReports(data?.pages.flatMap((page) => page.data) ?? []).map(
    (report) => report.id
  );
  const index = ids.indexOf(reportId);
  if (index === -1) return undefined;
  return { previousId: ids[index - 1] ?? null, nextId: ids[index + 1] ?? null };
}

function removeFromColumn(data: ColumnData | undefined, reportId: string): ColumnData | undefined {
  if (!data) return data;
  const contains = data.pages.some((page) => page.data.some((report) => report.id === reportId));
  if (!contains) return data;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      data: page.data.filter((report) => report.id !== reportId),
      total: Math.max(0, page.total - 1),
    })),
  };
}

interface ColumnInsertion {
  reports: Report[];
  neighbors: Neighbors;
}

interface ColumnChange {
  key: QueryKey;
  removeIds: ReadonlySet<string>;
  preserveIds?: ReadonlySet<string>;
  insertions: ColumnInsertion[];
}

// Capture neighbors once, before removing any cards. As on the board, the first copy wins
// when a report appears on two pages. Only loaded cards have a place to restore.
function originsIn(data: ColumnData | undefined, reports: Report[]): ColumnInsertion[] {
  if (!data || !reports.length) return [];
  const items = uniqueReports(data.pages.flatMap((page) => page.data));
  const positions = new Map<string, number>();
  items.forEach((item, index) => positions.set(item.id, index));
  const origins: ColumnInsertion[] = [];
  for (const report of reports) {
    const index = positions.get(report.id);
    if (index === undefined) continue;
    origins.push({
      reports: [report],
      neighbors: {
        previousId: items[index - 1]?.id ?? null,
        nextId: items[index + 1]?.id ?? null,
      },
    });
  }
  return origins;
}

// Without neighbors the report goes to the top, where the server puts reports not placed by hand.
function insertionPoint(pages: ReportPage[], neighbors?: Neighbors) {
  const locate = (id: string | null) => {
    if (!id) return null;
    for (const [pageIndex, page] of pages.entries()) {
      const index = page.data.findIndex((candidate) => candidate.id === id);
      if (index !== -1) return { pageIndex, index };
    }
    return null;
  };
  const previous = locate(neighbors?.previousId ?? null);
  if (previous) return { pageIndex: previous.pageIndex, index: previous.index + 1 };
  const next = locate(neighbors?.nextId ?? null);
  if (next) return next;
  if (!neighbors?.previousId) return { pageIndex: 0, index: 0 };
  const lastPage = Math.max(0, pages.length - 1);
  return { pageIndex: lastPage, index: pages[lastPage]?.data.length ?? 0 };
}

function addToColumn(
  data: ColumnData | undefined,
  report: Report,
  neighbors?: Neighbors
): ColumnData | undefined {
  if (!data) return data;
  const at = insertionPoint(data.pages, neighbors);
  return {
    ...data,
    pages: data.pages.map((page, pageIndex) => {
      const pageData = [...page.data];
      if (pageIndex === at.pageIndex) pageData.splice(at.index, 0, report);
      return { ...page, data: pageData, total: page.total + 1 };
    }),
  };
}

// Edit private copies of the pages so each column is published just once, even when it
// is both a source and the destination. Count a removed ID only once across all pages.
function updateColumn(
  data: ColumnData | undefined,
  { removeIds, preserveIds, insertions }: ColumnChange
): ColumnData | undefined {
  if (!data) return data;
  const removed = new Set<string>();
  const restored = new Set<string>();
  const pages = data.pages.map((page) => ({
    ...page,
    data: page.data.filter(({ id }) => {
      // A refetch may have restored a source card while the move was pending. Keep
      // its first server copy on its current page, including any edits made since the drop.
      if (preserveIds?.has(id)) {
        if (restored.has(id)) return false;
        restored.add(id);
        return true;
      }
      if (!removeIds.has(id)) return true;
      removed.add(id);
      return false;
    }),
  }));
  if (!removed.size && !insertions.length) return data;

  // Restore in board order so each card can follow a neighbor from the same group.
  let added = 0;
  for (const { reports, neighbors } of insertions) {
    const missing = restored.size ? reports.filter(({ id }) => !restored.has(id)) : reports;
    if (!missing.length) continue;
    const { pageIndex, index } = insertionPoint(pages, neighbors);
    pages[pageIndex]?.data.splice(index, 0, ...missing);
    added += missing.length;
  }
  for (const page of pages) page.total = Math.max(0, page.total - removed.size) + added;
  return { ...data, pages };
}

function BoardCardContent({ report, showProject }: { report: Report; showProject: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2 pr-7">
        <ReportPriorityIcon priority={report.priority} projectId={report.projectId} />
        {showProject && (
          <span className="truncate text-xs text-muted-foreground">
            {report.projectName || 'Unknown'}
          </span>
        )}
      </div>
      <p className="line-clamp-2 text-sm font-medium leading-snug">
        <ReporterActivityIndicator active={report.hasNewReporterActivity} />
        {report.title}
      </p>
      <ReportCategoryBadge {...report} className="self-start" />
      {report.licenseLocked && (
        <p className="text-xs text-muted-foreground">Read-only · License limit</p>
      )}
      <p className="truncate text-xs text-muted-foreground">{report.metadata?.url || 'No URL'}</p>
      {report.reporterEmail && (
        <p className="truncate text-xs text-muted-foreground">
          {report.reporterName || report.reporterEmail}
        </p>
      )}
      <div className="mt-1 flex items-center gap-2 border-t pt-2">
        <div className="min-w-0 flex-1">
          <AssigneeDisplay user={report.assignee} compact />
        </div>
        <span className="pointer-events-auto flex">
          <GitHubSyncIcon report={report} />
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {formatRelativeDate(report.createdAt)}
        </span>
      </div>
    </div>
  );
}

function MoveToMenu({
  report,
  steps,
  onMove,
  onOpen,
  selected,
  onToggleSelected,
}: {
  report: Report;
  /** The steps the report's workflow offers, including ones to statuses off the board */
  steps: NextStep[];
  onMove: (targetStatus: ReportStatus) => void;
  onOpen: () => void;
  selected: boolean;
  onToggleSelected: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 bg-card"
          aria-label={`Actions for ${report.title}`}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Move to
        </DropdownMenuLabel>
        {steps.length === 0 ? (
          <DropdownMenuItem disabled>No allowed transitions</DropdownMenuItem>
        ) : (
          steps.map((step) => (
            <DropdownMenuItem key={step.transition.id} onClick={() => onMove(step.status.id)}>
              <NextStepLabel step={step} projectId={report.projectId} />
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onToggleSelected}>
          {selected ? 'Deselect' : 'Select'}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpen}>Open report</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Card selection on the board: modifier clicks, whole columns, and the drawn rectangle. Shift +
 * click selects from the last card picked with Cmd or Ctrl + click, within the same column.
 */
function useBoardSelection(
  columns: ReportBoardColumnData<Report>[],
  selectedIds: ReadonlySet<string>,
  onSelectionChange: (next: Set<string>) => void
): BoardSelection {
  const anchor = useRef<string | null>(null);
  return {
    selectedIds,
    onSelect: (id, mode) => {
      const next = new Set(selectedIds);
      const columnIds =
        columns
          .find((column) => column.items.some((item) => item.id === id))
          ?.items.map((item) => item.id) ?? [];
      const from = anchor.current ? columnIds.indexOf(anchor.current) : -1;
      if (mode === 'range' && from !== -1) {
        const to = columnIds.indexOf(id);
        for (const rangeId of columnIds.slice(Math.min(from, to), Math.max(from, to) + 1)) {
          next.add(rangeId);
        }
      } else {
        if (next.has(id)) next.delete(id);
        else next.add(id);
        anchor.current = id;
      }
      onSelectionChange(next);
    },
    onSelectColumn: (status) => {
      const ids = columns.find((column) => column.status === status)?.items.map((item) => item.id);
      if (!ids) return;
      const next = new Set(selectedIds);
      const allSelected = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      onSelectionChange(next);
    },
    onChange: onSelectionChange,
    onClear: () => {
      anchor.current = null;
      onSelectionChange(new Set());
    },
  };
}

interface GroupMove {
  report: Report;
  status: ReportStatus;
}

interface GroupMoveVariables {
  moves: GroupMove[];
  targetStatus: ReportStatus;
  placement: BoardPlacement;
  adoptSort?: ReportBoardMove['adoptSort'];
  reason?: string;
}

interface MoveVariables {
  report: Report;
  status: ReportStatus;
  neighbors?: Neighbors;
  adoptSort?: ReportBoardMove['adoptSort'];
  reason?: string;
  /** Where Undo puts the report back */
  undo?: { status: ReportStatus; neighbors?: Neighbors };
}

/** A dragged column order that is not saved yet, as the full status order of its workflow */
interface PendingOrder {
  projectId: string | null;
  statusIds: string[];
}

interface ReportsBoardProps {
  filters: ReportsBoardFilters;
  visibleStatuses: readonly ReportStatus[];
  canManageReports: boolean;
  /** Lets the user drag column headers to reorder the workflow's statuses */
  canEditWorkflow?: boolean;
  showProject: boolean;
  onOpenReport: (reportId: string) => void;
  /** Switches the board's sort to Manual after a drop saved the sorted order as hand-made */
  onManualOrder: () => void;
  selectedIds: ReadonlySet<string>;
  onSelectionChange: (next: Set<string>) => void;
  /** The reports currently on the board, for actions on the selected ones */
  onReportsChange: (reports: Report[]) => void;
}

const MANUAL_NOTE = 'The board is now in Manual order, so cards stay where you drop them.';

export function ReportsBoard({
  filters,
  visibleStatuses,
  canManageReports,
  canEditWorkflow = false,
  showProject,
  onOpenReport,
  onManualOrder,
  selectedIds,
  onSelectionChange,
  onReportsChange,
}: ReportsBoardProps) {
  const queryClient = useQueryClient();
  const scopeProjectId = filters.projectId || null;
  const { statusById, boardStatuses, workflowForProject } = useWorkflow(scopeProjectId);
  const { priorities: prioritySettings } = usePriorities(scopeProjectId);
  const { changeStatus, retryWithReason, needsReason, reasonDialog } = useStatusChange();
  const [collapsed, setCollapsed] = usePreference('reportsBoardCollapsed', NO_COLLAPSED_COLUMNS);

  // Column order is the order of one workflow's statuses, so dragging columns needs the board to
  // show a single workflow: a project's, or the global one while no project has its own.
  const { bundle } = useWorkflowBundle();
  const saveStatusOrder = useSaveStatusOrder();
  const orderTargetId: string | null | undefined = !canEditWorkflow
    ? undefined
    : scopeProjectId
      ? bundle.projectWorkflows[scopeProjectId]
        ? scopeProjectId
        : null
      : Object.keys(bundle.projectWorkflows).length === 0
        ? null
        : undefined;
  const workflowOf = (projectId: string | null) =>
    (projectId ? bundle.projectWorkflows[projectId] : undefined) ?? bundle.workflow;

  // A dragged column order waits for the save bar. It remembers its workflow, so switching the
  // project filter neither applies it to another workflow nor loses it.
  const [pendingOrder, setPendingOrder] = useState<PendingOrder | null>(null);
  const pendingStatuses = (pending: PendingOrder) =>
    orderStatuses(workflowOf(pending.projectId).statuses, pending.statusIds);
  const orderIsDirty =
    pendingOrder !== null &&
    pendingStatuses(pendingOrder)
      .map((status) => status.id)
      .join(',') !==
      workflowOf(pendingOrder.projectId)
        .statuses.map((status) => status.id)
        .join(',');
  // Read through pendingStatuses, so a status added since the drag sits at the end, as it will be saved.
  const shownPending =
    pendingOrder && orderTargetId !== undefined && pendingOrder.projectId === orderTargetId
      ? pendingStatuses(pendingOrder).map((status) => status.id)
      : null;

  const columnStatuses = boardStatuses
    .filter((status) => visibleStatuses.includes(status.id))
    .sort((a, b) => (shownPending ? shownPending.indexOf(a.id) - shownPending.indexOf(b.id) : 0));

  const reorderColumns = (fromIndex: number, toIndex: number) => {
    if (orderTargetId === undefined) return;
    const moved = columnStatuses.map((status) => status.id);
    const [id] = moved.splice(fromIndex, 1);
    if (id === undefined) return;
    moved.splice(toIndex, 0, id);
    // Statuses without a column keep their places; the shown ones fill their slots in the new order.
    const shown = new Set(moved);
    const queue = [...moved];
    const current = shownPending ?? workflowOf(orderTargetId).statuses.map((status) => status.id);
    setPendingOrder({
      projectId: orderTargetId,
      statusIds: current.map((statusId) =>
        shown.has(statusId) ? (queue.shift() ?? statusId) : statusId
      ),
    });
  };

  const saveColumnOrder = async () => {
    if (!pendingOrder) return true;
    await saveStatusOrder.mutateAsync({
      projectId: pendingOrder.projectId,
      statusIds: pendingOrder.statusIds,
    });
    // An order dragged while this one was saving stays pending.
    setPendingOrder((current) => (current === pendingOrder ? null : current));
    toast.success(
      pendingOrder.projectId
        ? 'Column order saved for everyone on this project'
        : 'Column order saved for every project that uses the global workflow'
    );
    return true;
  };

  const statusLabels: Record<string, string> = Object.fromEntries(
    columnStatuses.map((status) => [status.id, status.label])
  );
  const keyForStatus = (status: string) => columnQueryKey(status, filters);

  const statusLabelFor = (report: Report, statusId: string) =>
    workflowForProject(report.projectId).statuses.find((item) => item.id === statusId)?.label ??
    statusById.get(statusId)?.label ??
    statusId;

  /** Whether the report's own project workflow, which the server checks, allows the move */
  const canMoveTo = (report: Report, status: string): boolean => {
    const reportWorkflow = workflowForProject(report.projectId);
    if (!reportWorkflow.statuses.some((item) => item.id === status && !item.archived)) {
      return false;
    }
    return report.status === status || canTransitionStatus(reportWorkflow, report.status, status);
  };

  const [columnData, setColumnData] = useState<Record<string, ReportBoardColumnData<Report>>>({});
  const handleColumn = useCallback((status: string, column: ReportBoardColumnData<Report>) => {
    setColumnData((current) =>
      current[status] === column ? current : { ...current, [status]: column }
    );
  }, []);

  const columns: ReportBoardColumnData<Report>[] = columnStatuses.map((status) => {
    const column = columnData[status.id];
    return column
      ? { ...column, icon: status.icon, color: status.color }
      : loadingColumn(status.id, status.icon, status.color);
  });

  const selection = useBoardSelection(columns, selectedIds, onSelectionChange);

  // Cards that leave the board, through filters or another column being hidden, leave the
  // selection too, so bulk actions only touch cards the user can see.
  const boardReports = columns.flatMap((column) => column.items);
  const boardSignature = boardReports.map((report) => `${report.id}:${report.status}`).join(',');
  const latest = useRef({ boardReports, selectedIds, onSelectionChange, onReportsChange });
  latest.current = { boardReports, selectedIds, onSelectionChange, onReportsChange };
  useEffect(() => {
    const current = latest.current;
    current.onReportsChange(current.boardReports);
    const onBoard = new Set(current.boardReports.map((report) => report.id));
    if ([...current.selectedIds].some((id) => !onBoard.has(id))) {
      current.onSelectionChange(new Set([...current.selectedIds].filter((id) => onBoard.has(id))));
    }
  }, [boardSignature]);

  const applyColumnChange = (change: ColumnChange) => {
    if (!change.removeIds.size && !change.insertions.length) return;
    queryClient.setQueryData<ColumnData>(change.key, (data) => updateColumn(data, change));
  };

  // Return only the inverse edits. Applying them to the live cache preserves unrelated moves
  // made while this request was saving, including when a source is also the destination.
  const optimisticallyMoveGroup = async (
    moves: GroupMove[],
    targetStatus: ReportStatus,
    placement: Neighbors
  ): Promise<ColumnChange[]> => {
    await queryClient.cancelQueries({ queryKey: ['reports', 'board'] });
    const sources = new Map<ReportStatus, Report[]>([[targetStatus, []]]);
    for (const { report } of moves) {
      const reports = sources.get(report.status) ?? [];
      reports.push(report);
      sources.set(report.status, reports);
    }
    const block = moves.map(({ report, status }) => ({ ...report, status }));
    const movedIds = new Set(block.map((report) => report.id));
    const rollback: ColumnChange[] = [];
    for (const [status, reports] of sources) {
      const key = keyForStatus(status);
      const data = queryClient.getQueryData<ColumnData>(key);
      const removeIds = new Set(reports.map((report) => report.id));
      const isTarget = status === targetStatus;
      rollback.push({
        key,
        removeIds: isTarget ? movedIds : new Set(),
        preserveIds: isTarget ? undefined : removeIds,
        insertions: originsIn(data, reports),
      });

      let insertions: ColumnInsertion[] = [];
      if (isTarget) {
        // Stale pages can repeat an ID in the selection or already contain an incoming
        // card. Anchor each following card to the first copy, the one the board displays.
        const hasStaleCopy =
          movedIds.size !== block.length ||
          data?.pages.some((page) =>
            page.data.some(({ id }) => movedIds.has(id) && !removeIds.has(id))
          );
        insertions = hasStaleCopy
          ? block.map((report, index) => ({
              reports: [report],
              neighbors: {
                previousId: index === 0 ? placement.previousId : block[index - 1]!.id,
                nextId: placement.nextId,
              },
            }))
          : [{ reports: block, neighbors: placement }];
      }
      applyColumnChange({ key, removeIds, insertions });
    }
    return rollback;
  };

  const statusMutation = useMutation({
    mutationFn: async ({ report, status, neighbors, adoptSort, reason }: MoveVariables) => {
      if (neighbors) {
        const move: ReportBoardMove = { status, ...neighbors, adoptSort, reason };
        await api.patch(`/reports/${report.id}/board-position`, move);
      } else {
        await api.patch(`/reports/${report.id}`, { status, reason });
      }
    },
    onMutate: async ({ report, status, neighbors }) => {
      await queryClient.cancelQueries({ queryKey: ['reports', 'board'] });
      const sourceKey = keyForStatus(report.status);
      const targetKey = keyForStatus(status);
      const origin = neighborsIn(queryClient.getQueryData<ColumnData>(sourceKey), report.id);
      queryClient.setQueryData<ColumnData>(sourceKey, (data) => removeFromColumn(data, report.id));
      queryClient.setQueryData<ColumnData>(targetKey, (data) =>
        addToColumn(data, { ...report, status }, neighbors)
      );
      return { sourceKey, targetKey, origin };
    },
    onError: (error, variables, context) => {
      const { report, status } = variables;
      // Only this card goes back, so moves made while this one was saving keep their place.
      if (context) {
        queryClient.setQueryData<ColumnData>(context.targetKey, (data) =>
          removeFromColumn(data, report.id)
        );
        if (context.origin) {
          queryClient.setQueryData<ColumnData>(context.sourceKey, (data) =>
            addToColumn(data, report, context.origin)
          );
        }
      }
      const asked = retryWithReason(error, [report], status, (reason) =>
        statusMutation.mutate({ ...variables, reason })
      );
      if (!asked) toast.error(getApiErrorMessage(error, 'Failed to update the report status'));
    },
    onSuccess: (_data, { report, status, adoptSort, undo }) => {
      if (adoptSort) onManualOrder();
      const manualNote = adoptSort ? MANUAL_NOTE : undefined;
      if (report.status === status) {
        if (manualNote) toast.success('Switched the board to Manual order');
        return;
      }
      toast.success(`Moved "${report.title}" to ${statusLabelFor(report, status)}`, {
        description: manualNote,
        action:
          undo && canMoveTo({ ...report, status }, undo.status)
            ? {
                label: 'Undo',
                onClick: () =>
                  moveReport(
                    { ...report, status },
                    { status: undo.status, neighbors: undo.neighbors }
                  ),
              }
            : undefined,
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    },
  });

  const groupMutation = useMutation({
    mutationFn: async ({
      moves,
      targetStatus,
      placement,
      adoptSort,
      reason,
    }: GroupMoveVariables) => {
      await api.post('/reports/bulk-board-position', {
        ids: moves.map(({ report }) => report.id),
        status: targetStatus,
        previousId: placement.previousId,
        nextId: placement.nextId,
        adoptSort,
        reason,
      });
    },
    onMutate: ({ moves, targetStatus, placement }) =>
      optimisticallyMoveGroup(moves, targetStatus, placement),
    onError: (error, variables, rollback) => {
      const { moves, targetStatus } = variables;
      rollback?.forEach(applyColumnChange);
      const asked = retryWithReason(
        error,
        moves.map(({ report }) => report),
        targetStatus,
        (reason) => groupMutation.mutate({ ...variables, reason })
      );
      if (!asked) toast.error(getApiErrorMessage(error, 'Failed to move the reports'));
    },
    onSuccess: (_data, { moves, targetStatus, adoptSort }) => {
      if (adoptSort) onManualOrder();
      const manualNote = adoptSort ? MANUAL_NOTE : undefined;
      if (moves.every(({ report, status }) => report.status === status)) {
        if (manualNote) toast.success('Switched the board to Manual order');
        return;
      }
      const targetLabel = statusLabelFor(moves[0]!.report, targetStatus);
      toast.success(
        `Moved ${moves.length} ${moves.length === 1 ? 'report' : 'reports'} to ${targetLabel}`,
        {
          description: manualNote,
        }
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
    },
  });

  const moveReport = (report: Report, move: Omit<MoveVariables, 'report'>) => {
    if (report.status === move.status && !move.neighbors) return;
    changeStatus([report], move.status, (reason) =>
      statusMutation.mutate({ report, ...move, reason })
    );
  };

  /** Moves a card from its menu: to the top of the target column, with Undo back to its place */
  const moveToStatus = (report: Report, status: ReportStatus) => {
    if (!canMoveTo(report, status)) {
      toast.error(
        `Cannot move "${report.title}" to ${statusLabelFor(report, status)} under the current workflow`
      );
      return;
    }
    const origin = neighborsIn(
      queryClient.getQueryData<ColumnData>(keyForStatus(report.status)),
      report.id
    );
    moveReport(report, {
      status,
      undo: { status: report.status, neighbors: origin },
    });
  };

  const manualOrder = filters.sortBy === 'position';
  const validPriorities = new Set(prioritySettings.priorities.map((p) => p.id));
  const adoptSort = manualOrder
    ? undefined
    : {
        sortBy: filters.sortBy,
        sortOrder: filters.sortOrder,
        scope: boardScope(
          filters,
          columnStatuses.map((status) => status.id),
          validPriorities
        ),
      };
  const canMove = (report: Report) => canManageReports && !report.licenseLocked;
  const [boardRef, boardHeight] = useFillScrollParentHeight<HTMLDivElement>(BOARD_MIN_HEIGHT);

  const boardProps = {
    columns,
    height: boardHeight,
    containerRef: boardRef,
    statusLabels,
    collapsed,
    onToggleCollapsed: (status: ReportStatus) =>
      setCollapsed(
        collapsed.includes(status)
          ? collapsed.filter((candidate) => candidate !== status)
          : [...collapsed, status]
      ),
    getItemLabel: (report: Report) => report.title,
    renderCard: (report: Report) => <BoardCardContent report={report} showProject={showProject} />,
    onOpen: (report: Report) => onOpenReport(report.id),
    canMove,
    renderCardActions: (report: Report) => {
      if (!canMove(report)) return undefined;
      return (
        <MoveToMenu
          report={report}
          steps={getNextSteps(workflowForProject(report.projectId), report.status)}
          onMove={(targetStatus) => moveToStatus(report, targetStatus)}
          onOpen={() => onOpenReport(report.id)}
          selected={selectedIds.has(report.id)}
          onToggleSelected={() => selection.onSelect(report.id, 'toggle')}
        />
      );
    },
  };

  const sources = columnStatuses.map((status) => (
    <BoardColumnSource
      key={status.id}
      status={status.id}
      filters={filters}
      onColumn={handleColumn}
    />
  ));

  return (
    <>
      {canEditWorkflow && (
        <UnsavedChangesGuard
          isDirty={orderIsDirty}
          onSave={() => saveColumnOrder().catch(() => false)}
          onDiscard={() => setPendingOrder(null)}
          guardedSearchParams={BOARD_SCOPE_PARAMS}
        />
      )}
      {sources}
      {reasonDialog}
      {canManageReports ? (
        <DraggableReportBoard
          {...boardProps}
          selection={selection}
          onReorderColumns={orderTargetId !== undefined ? reorderColumns : undefined}
          onReorderGroup={(reports, placement) => {
            const targetStatus = placement.status;
            const moves: GroupMove[] = [];
            const blocked: Report[] = [];
            for (const report of reports) {
              if (canMoveTo(report, targetStatus)) moves.push({ report, status: targetStatus });
              else blocked.push(report);
            }
            if (blocked.length > 0) {
              const targetLabel = statusLabels[targetStatus] ?? targetStatus;
              toast.error(
                blocked.length === 1
                  ? `Transition to ${targetLabel} is not allowed for "${blocked[0]!.title}"`
                  : `Transition to ${targetLabel} is not allowed for ${blocked.length} of the selected reports`
              );
            }
            if (moves.length === 0) return false;
            const movedReports = moves.map(({ report }) => report);
            changeStatus(movedReports, targetStatus, (reason) =>
              groupMutation.mutate({ moves, targetStatus, placement, adoptSort, reason })
            );
            // Cards waiting for a reason go back to their places until it is given.
            return !needsReason(movedReports, targetStatus);
          }}
          onReorder={(report, placement, origin) => {
            if (!canMoveTo(report, placement.status)) {
              toast.error(
                `Transition from "${statusLabelFor(report, report.status)}" to "${statusLabelFor(report, placement.status)}" is not allowed by the workflow`
              );
              return false;
            }
            moveReport(report, {
              status: placement.status,
              neighbors: { previousId: placement.previousId, nextId: placement.nextId },
              adoptSort,
              undo: {
                status: report.status,
                neighbors: { previousId: origin.previousId, nextId: origin.nextId },
              },
            });
            return !needsReason([report], placement.status);
          }}
        />
      ) : (
        <ReportBoard {...boardProps} />
      )}
    </>
  );
}
