import { Avatar, AvatarFallback } from '../ui/avatar';
import { getAvatarColor, getAvatarInitials } from '@shared-ui/lib/avatar';
import { cn } from '../../lib/utils';
import { Spinner } from '../ui/spinner';
import { createDateTimeFormatter } from '../../lib/format';
import { usePriorities } from '../../hooks/usePriorities';
import { useWorkflow } from '../../hooks/useWorkflow';
import type { ReportHistoryEntry } from '@shared/types';
import { hasOwnKey } from '@shared-ui/lib/status';
import { REPORT_PRIORITY_LABELS, REPORT_STATUS_LABELS } from './ReportStatusPriority';

function formatHistoryMessage(
  entry: ReportHistoryEntry,
  statusLabel: (id: string | null | undefined) => string,
  priorityLabel: (id: string | null | undefined) => string
): string {
  const actor = entry.userName ?? 'System';

  switch (entry.action) {
    case 'created':
      return `${actor} created this report`;
    case 'category_changed':
      return `${actor} changed category from ${entry.oldValue ?? 'Uncategorized'} to ${entry.newValue}`;
    case 'feedback_reviewed':
      return `${actor} marked feedback as reviewed`;
    case 'feedback_reopened':
      return entry.userId
        ? `${actor} returned feedback to New`
        : 'A reporter reply returned feedback to New';
    case 'feedback_promoted':
      return `${actor} promoted feedback to a report`;
    case 'status_changed':
      if (entry.details?.label)
        return `${actor} used "${entry.details.label}": ${statusLabel(entry.oldValue)} → ${statusLabel(entry.newValue)}`;
      return `${actor} changed status from ${statusLabel(entry.oldValue)} to ${statusLabel(entry.newValue)}`;
    case 'priority_changed':
      return `${actor} changed priority from ${priorityLabel(entry.oldValue)} to ${priorityLabel(entry.newValue)}`;
    case 'assignee_changed': {
      const from = entry.oldDisplay ?? 'Unassigned';
      const to = entry.newDisplay ?? 'Unassigned';
      if (!entry.oldValue && entry.newValue) {
        return `${actor} assigned this to ${to}`;
      }
      if (entry.oldValue && !entry.newValue) {
        return `${actor} unassigned ${from}`;
      }
      return `${actor} reassigned from ${from} to ${to}`;
    }
    case 'owner_assigned':
      return `${actor} assigned reporter ${entry.newDisplay ?? entry.newValue}`;
    case 'owner_removed':
      return `${actor} removed reporter ${entry.oldDisplay ?? entry.oldValue}`;
    case 'claimable_set':
      return `${actor} made this report claimable by ${entry.newValue}`;
    case 'message_hidden':
      return `${actor} hid a message from the reporter`;
    case 'message_unhidden':
      return `${actor} unhid a message for the reporter`;
    default:
      return `${actor} updated this report`;
  }
}

interface ReportHistoryTimelineProps {
  entries: ReportHistoryEntry[];
  isLoading: boolean;
  /** The report's project, whose workflow names the statuses and priorities in the history */
  projectId?: string | null;
}

export function ReportHistoryTimeline({
  entries,
  isLoading,
  projectId,
}: ReportHistoryTimelineProps) {
  const { statusById } = useWorkflow(projectId);
  const { priorityById } = usePriorities(projectId);
  const statusLabel = (id: string | null | undefined) =>
    (id &&
      (statusById.get(id)?.label ??
        (hasOwnKey(REPORT_STATUS_LABELS, id) ? REPORT_STATUS_LABELS[id] : undefined))) ||
    id ||
    '';
  const priorityLabel = (id: string | null | undefined) =>
    (id &&
      (priorityById.get(id)?.label ??
        (hasOwnKey(REPORT_PRIORITY_LABELS, id) ? REPORT_PRIORITY_LABELS[id] : undefined))) ||
    id ||
    '';

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-4">
        <Spinner size="sm" className="text-muted-foreground" />
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-4">No activity recorded yet.</p>
    );
  }

  const formatDateTime = createDateTimeFormatter();
  return (
    <div className="space-y-3">
      {[...entries].reverse().map((entry) => {
        const actor = entry.userName ?? 'System';
        const timestamp = formatDateTime(entry.createdAt);
        return (
          <div key={entry.id} className="flex gap-3">
            <Avatar className="h-8 w-8 shrink-0">
              <AvatarFallback
                className={cn('text-xs', entry.userId ? getAvatarColor(entry.userId) : undefined)}
              >
                {getAvatarInitials(actor)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm">{formatHistoryMessage(entry, statusLabel, priorityLabel)}</p>
              {entry.details?.reason && (
                <p className="text-sm whitespace-pre-wrap break-words text-muted-foreground">
                  Reason: {entry.details.reason}
                </p>
              )}
              <p className="text-xs text-muted-foreground" title={timestamp}>
                {timestamp}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
