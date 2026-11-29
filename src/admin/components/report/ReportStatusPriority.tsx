import {
  ArrowDown,
  ArrowUp,
  Flame,
  Minus,
  Signal,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { DefaultReportPriority, PriorityIcon, WorkflowColor } from '@shared/types';
import {
  REPORT_STATUS_LABELS,
  hasOwnKey,
  ReportStatusLabel as SharedReportStatusLabel,
  WORKFLOW_COLOR_BG,
  WORKFLOW_COLOR_TEXT,
} from '@shared-ui/lib/status';
import { useChannels } from '../../hooks/useChannels';
import { usePriorities } from '../../hooks/usePriorities';
import { useWorkflow } from '../../hooks/useWorkflow';
import { cn } from '../../lib/utils';

export { REPORT_STATUS_LABELS };

export const REPORT_PRIORITY_LABELS: Record<string, string> = {
  highest: 'Highest',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  lowest: 'Lowest',
};

export const PRIORITY_ICON_MAP: Record<PriorityIcon, LucideIcon> = {
  'triangle-alert': TriangleAlert,
  'signal-full': Signal,
  'signal-high': SignalHigh,
  'signal-medium': SignalMedium,
  'signal-low': SignalLow,
  flame: Flame,
  'arrow-up': ArrowUp,
  minus: Minus,
  'arrow-down': ArrowDown,
};

const DEFAULT_PRIORITY_VISUALS: Record<
  DefaultReportPriority,
  { icon: PriorityIcon; color: WorkflowColor; barClassName: string }
> = {
  highest: { icon: 'triangle-alert', color: 'red', barClassName: 'bg-red-500' },
  high: {
    icon: 'signal-full',
    color: 'orange',
    barClassName: 'bg-orange-600 dark:bg-orange-500',
  },
  medium: {
    icon: 'signal-high',
    color: 'amber',
    barClassName: 'bg-amber-600 dark:bg-amber-500',
  },
  low: {
    icon: 'signal-medium',
    color: 'slate',
    barClassName: 'bg-muted-foreground',
  },
  lowest: {
    icon: 'signal-low',
    color: 'slate',
    barClassName: 'bg-muted-foreground/50',
  },
};

function defaultPriorityLabel(priority: string): string {
  return hasOwnKey(REPORT_PRIORITY_LABELS, priority) ? REPORT_PRIORITY_LABELS[priority] : priority;
}

function isDefaultPriority(value: string): value is DefaultReportPriority {
  return hasOwnKey(DEFAULT_PRIORITY_VISUALS, value);
}

/** Fill color for a priority in charts and stacked bars. */
export function reportPriorityBarClass(priority: string, color?: WorkflowColor): string {
  if (color) return WORKFLOW_COLOR_BG[color];
  if (isDefaultPriority(priority)) return DEFAULT_PRIORITY_VISUALS[priority].barClassName;
  return 'bg-muted-foreground';
}

export function ReportStatusLabel({
  status,
  label,
  projectId,
}: {
  status: string;
  label?: string;
  projectId?: string | null;
}) {
  const { statusById } = useWorkflow(projectId);
  const item = statusById.get(status);
  return (
    <SharedReportStatusLabel
      status={status}
      label={label ?? item?.label}
      icon={item?.icon}
      color={item?.color}
    />
  );
}

export function ReportPriorityIcon({
  priority,
  projectId,
}: {
  priority: string;
  projectId?: string | null;
}) {
  const { priorityById } = usePriorities(projectId);
  const item = priorityById.get(priority);
  const fallback = isDefaultPriority(priority) ? DEFAULT_PRIORITY_VISUALS[priority] : undefined;
  if (!item && !fallback) return null;

  const iconKey = item?.icon ?? fallback!.icon;
  const colorKey = item?.color ?? fallback!.color;
  const Icon = PRIORITY_ICON_MAP[iconKey] ?? SignalMedium;
  const className = WORKFLOW_COLOR_TEXT[colorKey] ?? 'text-muted-foreground';
  const label = `${item?.label ?? defaultPriorityLabel(priority)} priority`;

  return (
    <span className="inline-flex shrink-0" title={label}>
      <Icon className={cn('size-4', className)} role="img" aria-label={label} />
    </span>
  );
}

export function ReportPriorityLabel({
  priority,
  projectId,
}: {
  priority: string;
  projectId?: string | null;
}) {
  const { priorityById } = usePriorities(projectId);
  const item = priorityById.get(priority);
  const fallback = isDefaultPriority(priority) ? DEFAULT_PRIORITY_VISUALS[priority] : undefined;

  if (!item && !fallback) {
    return <span className="text-sm text-muted-foreground">{priority}</span>;
  }

  const iconKey = item?.icon ?? fallback!.icon;
  const colorKey = item?.color ?? fallback!.color;
  const Icon = PRIORITY_ICON_MAP[iconKey] ?? SignalMedium;
  const className = WORKFLOW_COLOR_TEXT[colorKey] ?? 'text-muted-foreground';
  const label = item?.label ?? defaultPriorityLabel(priority);

  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm text-muted-foreground">
      <Icon className={cn('size-4 shrink-0', className)} aria-hidden />
      {label}
    </span>
  );
}

export function ReportChannelLabel({
  channel,
  projectId,
}: {
  channel: string;
  projectId?: string | null;
}) {
  const { channelById } = useChannels(projectId);
  const item = channelById.get(channel);
  const dotClass = item ? WORKFLOW_COLOR_BG[item.color] : 'bg-muted-foreground';
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm">
      <span className={cn('size-2 rounded-full shrink-0', dotClass)} aria-hidden />
      {item?.label ?? channel}
    </span>
  );
}
