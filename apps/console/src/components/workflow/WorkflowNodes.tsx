import { Fragment } from 'react';
import { Handle, Position, useStore, type NodeProps, type NodeTypes } from '@xyflow/react';
import { TriangleAlert } from 'lucide-react';
import { STATUS_CATEGORY_LABELS, type WorkflowColor } from '@shared/workflow';
import { STATUS_ICON_MAP, WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { Badge } from '../ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { cn } from '../../lib/utils';
import type { StartFlowNode, StatusFlowNode } from './workflowGraph';

const NODE_SURFACE_CLASSES: Record<WorkflowColor, string> = {
  slate:
    'border-muted-foreground/35 bg-muted text-foreground dark:bg-zinc-800 dark:border-zinc-600',
  sky: 'border-sky-500/50 bg-sky-500/10 text-sky-950 dark:bg-sky-950/60 dark:text-sky-100',
  blue: 'border-blue-500/50 bg-blue-500/10 text-blue-950 dark:bg-blue-950/60 dark:text-blue-100',
  indigo:
    'border-indigo-500/50 bg-indigo-500/10 text-indigo-950 dark:bg-indigo-950/60 dark:text-indigo-100',
  violet:
    'border-violet-500/50 bg-violet-500/10 text-violet-950 dark:bg-violet-950/60 dark:text-violet-100',
  emerald:
    'border-emerald-500/50 bg-emerald-500/10 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-100',
  green:
    'border-green-500/50 bg-green-500/10 text-green-950 dark:bg-green-950/60 dark:text-green-100',
  amber:
    'border-amber-500/50 bg-amber-500/10 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100',
  orange:
    'border-orange-500/50 bg-orange-500/10 text-orange-950 dark:bg-orange-950/60 dark:text-orange-100',
  red: 'border-red-500/50 bg-red-500/10 text-red-950 dark:bg-red-950/60 dark:text-red-100',
  rose: 'border-rose-500/50 bg-rose-500/10 text-rose-950 dark:bg-rose-950/60 dark:text-rose-100',
  pink: 'border-pink-500/50 bg-pink-500/10 text-pink-950 dark:bg-pink-950/60 dark:text-pink-100',
};

// The pseudo-element widens the pointer target well beyond the visible dot.
const HANDLE_BASE =
  "!size-3 !border-2 !border-background transition-opacity after:absolute after:-inset-2 after:rounded-full after:content-['']";

function handleClasses(visible: boolean) {
  return cn(
    HANDLE_BASE,
    '!bg-muted-foreground/70 hover:!bg-primary',
    visible
      ? 'opacity-100'
      : 'opacity-0 group-hover/node:opacity-100 group-focus-within/node:opacity-100'
  );
}

function useConnectionInProgress() {
  return useStore((state) => state.connection.inProgress);
}

const NODE_HANDLES = [
  { id: 'left', position: Position.Left },
  { id: 'right', position: Position.Right },
  { id: 'top', position: Position.Top },
  { id: 'bottom', position: Position.Bottom },
] as const;

function StartNode({ selected }: NodeProps<StartFlowNode>) {
  const connecting = useConnectionInProgress();
  const handleClass = handleClasses(Boolean(selected || connecting));
  return (
    <div
      className={cn(
        'group/node relative flex items-center rounded-full border border-border bg-card px-4 py-2 shadow-xs transition-shadow',
        selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background'
      )}
    >
      <span className="text-[13px] font-medium tracking-tight text-foreground">New report</span>
      {NODE_HANDLES.map((handle) => (
        <Handle
          key={handle.id}
          type="source"
          id={handle.id}
          position={handle.position}
          className={handleClass}
        />
      ))}
    </div>
  );
}

const ANY_CHIP_SIDES = ['top', 'left', 'right', 'bottom'] as const;
type AnyChipSide = (typeof ANY_CHIP_SIDES)[number];

// Container placement per side; the arrow is drawn pointing down and rotated to face the node.
const ANY_CHIP_LAYOUT: Record<AnyChipSide, { container: string; arrow: string }> = {
  top: { container: 'bottom-full left-1/2 -translate-x-1/2 flex-col', arrow: '' },
  bottom: { container: 'top-full left-1/2 -translate-x-1/2 flex-col-reverse', arrow: 'rotate-180' },
  left: { container: 'top-1/2 right-full -translate-y-1/2 flex-row', arrow: '-rotate-90' },
  right: { container: 'top-1/2 left-full -translate-y-1/2 flex-row-reverse', arrow: 'rotate-90' },
};

/** First side of the node that no edge is attached to, so the chip never sits on a line */
function useFreeChipSide(nodeId: string): AnyChipSide {
  return useStore((state) => {
    const used = new Set<string>();
    for (const edge of state.edges) {
      if (edge.source === nodeId && edge.sourceHandle) used.add(edge.sourceHandle.split('-')[0]!);
      if (edge.target === nodeId && edge.targetHandle) used.add(edge.targetHandle.split('-')[0]!);
    }
    return ANY_CHIP_SIDES.find((side) => !used.has(side)) ?? 'top';
  });
}

interface AnyTransitionChipProps {
  nodeId: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}

function AnyTransitionChip({ nodeId, label, selected, onSelect }: AnyTransitionChipProps) {
  const layout = ANY_CHIP_LAYOUT[useFreeChipSide(nodeId)];
  return (
    <div className={cn('pointer-events-auto absolute flex items-center', layout.container)}>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        className={cn(
          'nodrag nopan inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap shadow-xs transition-colors',
          selected
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-dashed border-border bg-card/95 text-muted-foreground hover:border-primary/60 hover:text-foreground'
        )}
        title="Global transition: reports in any status can move here"
      >
        {label}
      </button>
      <svg
        aria-hidden
        width="15"
        height="15"
        viewBox="0 0 15 15"
        className={cn(
          'shrink-0',
          layout.arrow,
          selected ? 'text-primary' : 'text-muted-foreground/70'
        )}
      >
        <line
          x1="7.5"
          y1="0"
          x2="7.5"
          y2="9"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeDasharray="2 2"
        />
        <path d="M4 8.5 L11 8.5 L7.5 14.5 Z" fill="currentColor" />
      </svg>
    </div>
  );
}

function StatusNode({ id, data, selected }: NodeProps<StatusFlowNode>) {
  const { status, anyTransitionId, anyLabel, selectedTransitionId, isInitial, warnings } = data;
  const connecting = useConnectionInProgress();
  const Icon = STATUS_ICON_MAP[status.icon];
  const handleClass = handleClasses(Boolean(selected || connecting));

  return (
    <div className="group/node relative">
      {anyTransitionId && (
        <AnyTransitionChip
          nodeId={id}
          label={anyLabel && anyLabel !== 'Any' ? anyLabel : 'From any'}
          selected={selectedTransitionId === anyTransitionId}
          onSelect={() => data.onSelectAnyTransition(anyTransitionId)}
        />
      )}

      <div
        className={cn(
          'relative flex items-start gap-2 rounded-lg border px-3 py-2 shadow-xs transition-all',
          NODE_SURFACE_CLASSES[status.color],
          status.archived && 'border-dashed opacity-60',
          selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background'
        )}
      >
        {/* On a narrow box the badge hangs over the left corner, so it stays clear of
            whatever attaches to the middle of the top side. */}
        {isInitial && (
          <Badge
            variant="secondary"
            className="pointer-events-none absolute -top-2.5 left-[min(0.625rem,calc(50%_-_3.25rem))] h-4 px-1.5 py-0 text-[10px] font-medium leading-none"
          >
            Initial
          </Badge>
        )}
        {/* The offsets center the icons on the name line instead of on both text lines. */}
        <Icon className={cn('mt-[2px] size-4 shrink-0', WORKFLOW_COLOR_TEXT[status.color])} />
        <span className="flex flex-col items-start">
          <span className="text-[13px] font-semibold whitespace-nowrap">{status.label}</span>
          <span className="text-[10px] leading-tight opacity-65">
            {status.archived ? 'Archived' : STATUS_CATEGORY_LABELS[status.category]}
          </span>
        </span>
        {warnings.length > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="nodrag mt-[3px] inline-flex shrink-0 items-center rounded-sm text-amber-600 dark:text-amber-400"
                aria-label={`${status.label} warnings: ${warnings.join(' ')}`}
                data-testid={`workflow-node-warning-${status.id}`}
              >
                <TriangleAlert className="size-3.5" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-64">
              <ul className="space-y-1">
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </TooltipContent>
          </Tooltip>
        )}

        {NODE_HANDLES.map((handle) => (
          <Fragment key={handle.id}>
            <Handle
              type="target"
              id={`${handle.id}-t`}
              position={handle.position}
              className={handleClass}
            />
            <Handle
              type="source"
              id={`${handle.id}-s`}
              position={handle.position}
              className={handleClass}
            />
          </Fragment>
        ))}
      </div>
    </div>
  );
}

export const workflowNodeTypes: NodeTypes = {
  start: StartNode,
  status: StatusNode,
};
