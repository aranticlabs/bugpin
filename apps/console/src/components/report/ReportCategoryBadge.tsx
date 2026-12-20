import { Bug, CircleHelp, Flag, Heart, Lightbulb, MessageSquare, Star, Tag } from 'lucide-react';
import { WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import type { WorkflowColor } from '@shared/types';
import {
  displayCategory,
  useReportCategories,
  type CategoryReference,
} from '../../hooks/useReportCategories';
import { cn } from '../../lib/utils';

const icons = new Map(
  Object.entries({
    bug: Bug,
    lightbulb: Lightbulb,
    message: MessageSquare,
    star: Star,
    question: CircleHelp,
    heart: Heart,
    flag: Flag,
    tag: Tag,
  })
);

const CHIP_COLORS: Record<WorkflowColor, string> = {
  slate: 'bg-muted text-muted-foreground',
  sky: 'bg-sky-500/12 text-sky-800 dark:bg-sky-400/15 dark:text-sky-200',
  blue: 'bg-blue-500/12 text-blue-800 dark:bg-blue-400/15 dark:text-blue-200',
  indigo: 'bg-indigo-500/12 text-indigo-800 dark:bg-indigo-400/15 dark:text-indigo-200',
  violet: 'bg-violet-500/12 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200',
  emerald: 'bg-emerald-500/12 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200',
  green: 'bg-green-500/12 text-green-800 dark:bg-green-400/15 dark:text-green-200',
  amber: 'bg-amber-500/14 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200',
  orange: 'bg-orange-500/12 text-orange-800 dark:bg-orange-400/15 dark:text-orange-200',
  red: 'bg-red-500/12 text-red-800 dark:bg-red-400/15 dark:text-red-200',
  rose: 'bg-rose-500/12 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200',
  pink: 'bg-pink-500/12 text-pink-800 dark:bg-pink-400/15 dark:text-pink-200',
};

/** Renders nothing for uncategorized submissions so empty values stay out of dense lists. */
export function ReportCategoryBadge({
  className,
  ...props
}: CategoryReference & { className?: string }) {
  const { item, label } = displayCategory(useReportCategories(), props);
  if (!props.categoryId) return null;
  const Icon = icons.get(item?.icon ?? '') ?? Tag;
  const color = item?.color ?? 'slate';
  return (
    <span
      className={cn(
        'inline-flex h-5 max-w-full shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium',
        CHIP_COLORS[color],
        className
      )}
    >
      <Icon aria-hidden className={cn('size-3 shrink-0', WORKFLOW_COLOR_TEXT[color])} />
      <span className="truncate">{label}</span>
    </span>
  );
}
