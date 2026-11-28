import type { ReactNode } from 'react';
import { useSortable } from '@dnd-kit/react/sortable';
import { Archive, ArchiveRestore, Pencil, Trash2 } from 'lucide-react';
import {
  WORKFLOW_COLORS,
  WORKFLOW_PRIORITY_ICONS,
  WORKFLOW_STATUS_ICONS,
  type WorkflowColor,
  type WorkflowPriorityIcon,
  type WorkflowStatusIcon,
} from '@shared/workflow';
import { STATUS_ICON_MAP, WORKFLOW_COLOR_BG, WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import { PRIORITY_ICON_MAP } from '../report/ReportStatusPriority';
import { DragHandle, SortableListProvider } from '../SortableList';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';

export function ColorPicker({
  value,
  onChange,
}: {
  value: WorkflowColor;
  onChange: (color: WorkflowColor) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
      {WORKFLOW_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          onClick={() => onChange(color)}
          className={cn(
            'size-7 rounded-full border-2 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            WORKFLOW_COLOR_BG[color],
            value === color
              ? 'scale-110 border-foreground ring-2 ring-background ring-offset-1'
              : 'border-transparent opacity-80 hover:opacity-100'
          )}
        />
      ))}
    </div>
  );
}

export function StatusIconPicker({
  value,
  color,
  onChange,
}: {
  value: WorkflowStatusIcon;
  color: WorkflowColor;
  onChange: (icon: WorkflowStatusIcon) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Status icon">
      {WORKFLOW_STATUS_ICONS.map((iconKey) => {
        const Icon = STATUS_ICON_MAP[iconKey];
        return (
          <button
            key={iconKey}
            type="button"
            role="radio"
            aria-checked={value === iconKey}
            aria-label={iconKey}
            onClick={() => onChange(iconKey)}
            className={cn(
              'flex size-8 items-center justify-center rounded-md border transition-colors',
              value === iconKey ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
            )}
          >
            <Icon className={cn('size-4', WORKFLOW_COLOR_TEXT[color])} />
          </button>
        );
      })}
    </div>
  );
}

export function PriorityIconPicker({
  value,
  color,
  onChange,
}: {
  value: WorkflowPriorityIcon;
  color: WorkflowColor;
  onChange: (icon: WorkflowPriorityIcon) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Priority icon">
      {WORKFLOW_PRIORITY_ICONS.map((iconKey) => {
        const Icon = PRIORITY_ICON_MAP[iconKey];
        return (
          <button
            key={iconKey}
            type="button"
            role="radio"
            aria-checked={value === iconKey}
            aria-label={iconKey}
            onClick={() => onChange(iconKey)}
            className={cn(
              'flex size-8 items-center justify-center rounded-md border transition-colors',
              value === iconKey ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
            )}
          >
            <Icon className={cn('size-4', WORKFLOW_COLOR_TEXT[color])} />
          </button>
        );
      })}
    </div>
  );
}

export function RowActions({
  label,
  archived,
  onEdit,
  onToggleArchive,
  onDelete,
}: {
  label: string;
  archived?: boolean;
  onEdit: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={onEdit}
        aria-label={`Edit ${label}`}
      >
        <Pencil className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={onToggleArchive}
        aria-label={archived ? `Restore ${label}` : `Archive ${label}`}
        title={archived ? 'Restore' : 'Archive'}
      >
        {archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground hover:text-destructive"
        onClick={onDelete}
        aria-label={`Delete ${label}`}
      >
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
}

interface WorkflowListItem {
  id: string;
  label: string;
  archived?: boolean;
}

function WorkflowRow({
  item,
  index,
  disabled,
  children,
}: {
  item: WorkflowListItem;
  index: number;
  disabled: boolean;
  children: ReactNode;
}) {
  const { ref, handleRef, isDragging } = useSortable({ id: item.id, index, disabled });

  return (
    <li
      ref={ref}
      className={cn(
        'flex items-center gap-2 bg-card px-3 py-3 first:rounded-t-md last:rounded-b-md',
        (item.archived || isDragging) && 'opacity-60'
      )}
    >
      <DragHandle ref={handleRef} label={item.label} disabled={disabled} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
        {children}
      </div>
    </li>
  );
}

export function SortableWorkflowList<T extends WorkflowListItem>({
  items,
  readOnly,
  onReorder,
  children,
}: {
  items: T[];
  readOnly: boolean;
  onReorder: (items: T[]) => void;
  children: (item: T, index: number) => ReactNode;
}) {
  const disabled = readOnly || items.length < 2;
  return (
    <SortableListProvider items={items} disabled={disabled} onReorder={onReorder}>
      <ul className="divide-y rounded-md border">
        {items.map((item, index) => (
          <WorkflowRow key={item.id} item={item} index={index} disabled={disabled}>
            {children(item, index)}
          </WorkflowRow>
        ))}
      </ul>
    </SortableListProvider>
  );
}
