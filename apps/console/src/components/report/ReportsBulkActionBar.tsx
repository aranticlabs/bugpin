import { ChevronDown, Share2, Trash2, X } from 'lucide-react';
import type { Report, User } from '@shared/types';
import { canTransitionStatus, getVisibleStatuses, type WorkflowStatus } from '@shared/workflow';
import { getVisiblePriorities, type PriorityItem } from '@shared/priorities';
import { useQuery } from '@tanstack/react-query';
import { downloadReportsAsCsv, type ReportShareHandler } from '../../lib/reportsShareExport';
import { Button } from '../ui/button';
import { FloatingBar } from '../FloatingBar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { usePriorities } from '../../hooks/usePriorities';
import { useWorkflow } from '../../hooks/useWorkflow';
import { AssigneeDisplay } from './ReportFields';

interface ReportsBulkActionBarProps {
  selectedCount: number;
  /** The selected reports that are loaded, so targets follow each report's project workflow */
  selectedReports: Report[];
  onClear: () => void;
  updating: boolean;
  deleting: boolean;
  /** Some selected reports are read-only, so changes are disabled */
  readOnly: boolean;
  canAssign: boolean;
  assignableUsers: User[];
  onStatusChange: (status: string) => void;
  onPriorityChange: (priority: string) => void;
  onAssigneeChange: (assigneeId: string | null) => void;
  onShare: ReportShareHandler;
  onDelete: () => void;
}

// A failed module fetch can stay cached for the life of the tab. Retry only the
// Excel chunk beside this module, never a URL supplied by the error message.
let excelRetryUrl: string | undefined;

async function loadExcelModule(): Promise<typeof import('../../lib/reportsExcelExport')> {
  try {
    return excelRetryUrl
      ? await import(/* @vite-ignore */ excelRetryUrl)
      : await import('../../lib/reportsExcelExport');
  } catch (error) {
    if (error instanceof TypeError) {
      const file = error.message.match(/\/(reportsExcelExport-[\w-]+\.js)(?:\?retry=\d+)?$/)?.[1];
      if (file) excelRetryUrl = new URL(`${file}?retry=${Date.now()}`, import.meta.url).href;
    }
    throw error;
  }
}

// Mount only inside the open menu. Keep the download synchronous with the user's
// click even if fetching the Excel writer takes longer than browser activation lasts.
function ExcelMenuItem({ onShare }: Pick<ReportsBulkActionBarProps, 'onShare'>) {
  const { data, isError, refetch } = useQuery({
    queryKey: ['reportsExcelExport'],
    queryFn: loadExcelModule,
    staleTime: Infinity,
    retry: false,
    networkMode: 'always',
  });

  if (isError) {
    return (
      <DropdownMenuItem
        onSelect={(event) => {
          event.preventDefault();
          void refetch();
        }}
      >
        Retry Excel
      </DropdownMenuItem>
    );
  }

  return (
    <DropdownMenuItem
      disabled={!data}
      onSelect={() => data && onShare('Excel', data.downloadReportsAsExcel)}
    >
      {data ? 'Download Excel (.xlsx)' : 'Loading Excel…'}
    </DropdownMenuItem>
  );
}

type WorkflowLookup = ReturnType<typeof useWorkflow>['workflowForProject'];
type PrioritiesLookup = ReturnType<typeof usePriorities>['prioritiesForProject'];

// Statuses any selected report's workflow knows, with how many selected reports cannot move there.
function bulkStatusTargets(
  reports: Report[],
  workflowForProject: WorkflowLookup,
  fallback: WorkflowStatus[]
): { status: WorkflowStatus; blocked: number }[] {
  if (reports.length === 0) return fallback.map((status) => ({ status, blocked: 0 }));
  const statuses = new Map<string, WorkflowStatus>();
  for (const report of reports) {
    for (const status of getVisibleStatuses(workflowForProject(report.projectId))) {
      if (!statuses.has(status.id)) statuses.set(status.id, status);
    }
  }
  return [...statuses.values()].map((status) => ({
    status,
    blocked: reports.filter(
      (report) =>
        !canTransitionStatus(workflowForProject(report.projectId), report.status, status.id)
    ).length,
  }));
}

// Only priorities every selected report's project offers.
function bulkPriorityTargets(
  reports: Report[],
  prioritiesForProject: PrioritiesLookup,
  fallback: PriorityItem[]
): PriorityItem[] {
  if (reports.length === 0) return fallback;
  const [first, ...rest] = reports.map((report) =>
    getVisiblePriorities(prioritiesForProject(report.projectId))
  );
  return (first ?? []).filter((priority) =>
    rest.every((priorities) => priorities.some((item) => item.id === priority.id))
  );
}

/** Actions for the selected reports, floating over the bottom of the page */
export function ReportsBulkActionBar({
  selectedCount,
  selectedReports,
  onClear,
  updating,
  deleting,
  readOnly,
  canAssign,
  assignableUsers,
  onStatusChange,
  onPriorityChange,
  onAssigneeChange,
  onShare,
  onDelete,
}: ReportsBulkActionBarProps) {
  const { visibleStatuses, workflowForProject } = useWorkflow();
  const { visiblePriorities, prioritiesForProject } = usePriorities();
  const statusTargets = bulkStatusTargets(selectedReports, workflowForProject, visibleStatuses);
  const priorityTargets = bulkPriorityTargets(
    selectedReports,
    prioritiesForProject,
    visiblePriorities
  );
  return (
    <FloatingBar label="Selected reports">
      <div className="flex items-center gap-1">
        <span className="text-sm font-medium">
          {selectedCount} {selectedCount === 1 ? 'report' : 'reports'} selected
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground"
          onClick={onClear}
          aria-label="Clear selection"
        >
          <X />
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {/* Status dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={updating || readOnly}>
              Set Status
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <TooltipProvider>
              {statusTargets.map(({ status, blocked }) =>
                blocked === 0 ? (
                  <DropdownMenuItem key={status.id} onClick={() => onStatusChange(status.id)}>
                    {status.label}
                  </DropdownMenuItem>
                ) : (
                  <Tooltip key={status.id}>
                    <TooltipTrigger asChild>
                      <div>
                        <DropdownMenuItem disabled>{status.label}</DropdownMenuItem>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      {blocked === selectedReports.length
                        ? 'The workflow does not allow this status for the selected reports'
                        : `The workflow does not allow this status for ${blocked} of ${selectedReports.length} selected reports`}
                    </TooltipContent>
                  </Tooltip>
                )
              )}
            </TooltipProvider>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Priority dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={updating || readOnly}>
              Set Priority
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {priorityTargets.length === 0 ? (
              <DropdownMenuItem disabled>No priority fits every selected report</DropdownMenuItem>
            ) : (
              priorityTargets.map((item) => (
                <DropdownMenuItem key={item.id} onClick={() => onPriorityChange(item.id)}>
                  {item.label}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {canAssign && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={updating || readOnly}>
                Assign
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => onAssigneeChange(null)}>Unassign</DropdownMenuItem>
              {assignableUsers.map((assignee) => (
                <DropdownMenuItem key={assignee.id} onClick={() => onAssigneeChange(assignee.id)}>
                  <AssigneeDisplay user={assignee} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Share2 className="h-4 w-4 mr-1" />
              Share
              <ChevronDown className="h-4 w-4 ml-1 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <ExcelMenuItem onShare={onShare} />
            <DropdownMenuItem onSelect={() => onShare('CSV', downloadReportsAsCsv)}>
              Download CSV (.csv)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Delete button */}
        <Button
          variant="outline-destructive"
          size="sm"
          onClick={onDelete}
          disabled={deleting || readOnly}
        >
          <Trash2 className="h-4 w-4 mr-1" />
          Delete
        </Button>
      </div>
    </FloatingBar>
  );
}
