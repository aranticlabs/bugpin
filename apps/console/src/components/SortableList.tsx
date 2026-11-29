import type { ReactNode, Ref } from 'react';
import { DragDropProvider, type DragEndEvent } from '@dnd-kit/react';
import { isSortable } from '@dnd-kit/react/sortable';
import { GripVertical } from 'lucide-react';
import { sortableSensors } from '../lib/sortable-sensors';
import { Button } from './ui/button';

export function SortableListProvider<T extends { id: string }>({
  items,
  indexOffset = 0,
  disabled = false,
  onReorder,
  children,
}: {
  items: readonly T[];
  indexOffset?: number;
  disabled?: boolean;
  onReorder: (items: T[]) => void;
  children: ReactNode;
}) {
  function handleDragEnd(event: DragEndEvent) {
    const { source } = event.operation;
    if (disabled || event.canceled || !isSortable(source)) return;

    const from = indexOffset + source.initialIndex;
    const to = indexOffset + source.index;
    const item = items[from];
    if (!item || item.id !== source.id || from === to || !items[to]) return;

    const next = [...items];
    next.splice(from, 1);
    next.splice(to, 0, item);
    onReorder(next);
  }

  return (
    <DragDropProvider sensors={sortableSensors} onDragEnd={handleDragEnd}>
      {children}
    </DragDropProvider>
  );
}

export function DragHandle({
  ref,
  label,
  disabled,
}: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  disabled: boolean;
}) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`Reorder ${label}`}
      disabled={disabled}
      className="shrink-0 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
    >
      <GripVertical />
    </Button>
  );
}
