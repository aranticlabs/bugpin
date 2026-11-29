import {
  Archive,
  CircleCheck,
  CircleDot,
  CircleDotDashed,
  CircleSlash2,
  Clock,
  Eye,
  Flag,
  PauseCircle,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { DefaultReportStatus, WorkflowColor, WorkflowStatusIcon } from '@shared/types';
import { cn } from './utils';

// Object.hasOwn needs the ES2022 lib, which the apps compiling this file do not load.
export function hasOwnKey(target: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

export const REPORT_STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const WORKFLOW_COLOR_TEXT: Record<WorkflowColor, string> = {
  slate: 'text-muted-foreground',
  sky: 'text-sky-500',
  blue: 'text-blue-500',
  indigo: 'text-indigo-500 dark:text-indigo-400',
  violet: 'text-violet-500 dark:text-violet-400',
  emerald: 'text-emerald-500',
  green: 'text-green-600 dark:text-green-500',
  amber: 'text-amber-600 dark:text-amber-500',
  orange: 'text-orange-600 dark:text-orange-500',
  red: 'text-red-500',
  rose: 'text-rose-500',
  pink: 'text-pink-500',
};

export const WORKFLOW_COLOR_BG: Record<WorkflowColor, string> = {
  slate: 'bg-muted-foreground',
  sky: 'bg-sky-500',
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500 dark:bg-indigo-400',
  violet: 'bg-violet-500 dark:bg-violet-400',
  emerald: 'bg-emerald-500',
  green: 'bg-green-600 dark:bg-green-500',
  amber: 'bg-amber-600 dark:bg-amber-500',
  orange: 'bg-orange-600 dark:bg-orange-500',
  red: 'bg-red-500',
  rose: 'bg-rose-500',
  pink: 'bg-pink-500',
};

export const STATUS_ICON_MAP: Record<WorkflowStatusIcon, LucideIcon> = {
  'circle-dot': CircleDot,
  'circle-dashed': CircleDotDashed,
  'circle-check': CircleCheck,
  'circle-slash': CircleSlash2,
  clock: Clock,
  eye: Eye,
  flag: Flag,
  pause: PauseCircle,
  sparkles: Sparkles,
  archive: Archive,
};

const DEFAULT_STATUS_VISUALS: Record<
  DefaultReportStatus,
  { icon: WorkflowStatusIcon; color: WorkflowColor }
> = {
  open: { icon: 'circle-dot', color: 'sky' },
  in_progress: { icon: 'circle-dashed', color: 'indigo' },
  resolved: { icon: 'circle-check', color: 'emerald' },
  closed: { icon: 'circle-slash', color: 'slate' },
};

function isDefaultStatus(value: string): value is DefaultReportStatus {
  return hasOwnKey(DEFAULT_STATUS_VISUALS, value);
}

export function ReportStatusIcon({
  status,
  icon,
  color,
  className,
}: {
  status: string;
  icon?: WorkflowStatusIcon;
  color?: WorkflowColor;
  className?: string;
}) {
  const defaults = isDefaultStatus(status)
    ? DEFAULT_STATUS_VISUALS[status]
    : { icon: 'circle-dot' as const, color: 'slate' as const };
  const Icon = STATUS_ICON_MAP[icon ?? defaults.icon] ?? CircleDot;
  const colorClass = WORKFLOW_COLOR_TEXT[color ?? defaults.color] ?? 'text-muted-foreground';
  return <Icon className={cn('size-4 shrink-0', colorClass, className)} aria-hidden />;
}

export function ReportStatusLabel({
  status,
  label,
  icon,
  color,
}: {
  status: string;
  label?: string;
  icon?: WorkflowStatusIcon;
  color?: WorkflowColor;
}) {
  const displayLabel =
    label ?? (hasOwnKey(REPORT_STATUS_LABELS, status) ? REPORT_STATUS_LABELS[status] : status);
  if (!icon && !color && !isDefaultStatus(status)) {
    return <span className="text-sm">{displayLabel}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm">
      <ReportStatusIcon status={status} icon={icon} color={color} />
      {displayLabel}
    </span>
  );
}
