import { Avatar, AvatarFallback } from '../ui/avatar';
import { getAvatarColor, getAvatarInitials } from '@shared-ui/lib/avatar';
import { cn } from '../../lib/utils';
import { Spinner } from '../ui/spinner';
import { formatDateTime } from '../../lib/format';
import type { ReportHistoryEntry } from '@shared/types';
import { REPORT_PRIORITY_LABELS, REPORT_STATUS_LABELS } from './ReportStatusPriority';

const STATUS_LABELS: Record<string, string> = REPORT_STATUS_LABELS;
const PRIORITY_LABELS: Record<string, string> = REPORT_PRIORITY_LABELS;

function formatHistoryMessage(entry: ReportHistoryEntry): string {
  const actor = entry.userName ?? 'System';

  switch (entry.action) {
    case 'created':
      return `${actor} created this report`;
    case 'status_changed':
      return `${actor} changed status from ${STATUS_LABELS[entry.oldValue ?? ''] ?? entry.oldValue} to ${STATUS_LABELS[entry.newValue ?? ''] ?? entry.newValue}`;
    case 'priority_changed':
      return `${actor} changed priority from ${PRIORITY_LABELS[entry.oldValue ?? ''] ?? entry.oldValue} to ${PRIORITY_LABELS[entry.newValue ?? ''] ?? entry.newValue}`;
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
}

export function ReportHistoryTimeline({ entries, isLoading }: ReportHistoryTimelineProps) {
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

  return (
    <div className="space-y-3">
      {[...entries].reverse().map((entry) => {
        const actor = entry.userName ?? 'System';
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
              <p className="text-sm">{formatHistoryMessage(entry)}</p>
              <p className="text-xs text-muted-foreground" title={formatDateTime(entry.createdAt)}>
                {formatDateTime(entry.createdAt)}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
