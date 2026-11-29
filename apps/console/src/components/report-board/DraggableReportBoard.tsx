import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import {
  DragDropProvider,
  DragOverlay,
  useDroppable,
  type BeforeDragStartEvent,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/react';
import { Accessibility } from '@dnd-kit/dom';
import { isSortable, useSortable } from '@dnd-kit/react/sortable';
import type { ReportStatus } from '@shared/types';
import { boardSensors } from '../../lib/sortable-sensors';
import {
  ReportBoard,
  ReportBoardCard,
  ReportBoardCardOverlay,
  ReportBoardColumn,
  type ReportBoardCardProps,
  type ReportBoardColumnData,
  type ReportBoardColumnProps,
  type ReportBoardItem,
  type ReportBoardProps,
} from '@shared-ui/components/report-board/ReportBoard';

const CARD_TYPE = 'report-card';
const COLUMN_TYPE = 'report-board-column';
const COLUMN_SORT_PREFIX = 'board-column-';
// Cards win over the column underneath them, so the column only catches drops on its empty area.
const LOW_COLLISION_PRIORITY = 1;

export type BoardOrder = Record<ReportStatus, string[]>;

type PluginList = Exclude<
  NonNullable<ComponentProps<typeof DragDropProvider>['plugins']>,
  (...args: never[]) => unknown
>;

export interface BoardPlacement {
  status: ReportStatus;
  previousId: string | null;
  nextId: string | null;
}

function orderOf<T extends ReportBoardItem>(columns: ReportBoardColumnData<T>[]): BoardOrder {
  const order: BoardOrder = {};
  for (const column of columns) order[column.status] = column.items.map((item) => item.id);
  return order;
}

function statusOf(order: BoardOrder, id: string): ReportStatus | undefined {
  return Object.keys(order).find((status) => order[status]?.includes(id));
}

/** Moves a card to an index of a column; returns the same object when nothing changes */
export function moveInOrder(
  order: BoardOrder,
  id: string,
  toStatus: ReportStatus,
  toIndex: number
): BoardOrder {
  const fromStatus = statusOf(order, id);
  if (!fromStatus || !(toStatus in order)) return order;
  if (fromStatus === toStatus && order[fromStatus].indexOf(id) === toIndex) return order;
  const next: BoardOrder = { ...order, [fromStatus]: order[fromStatus].filter((x) => x !== id) };
  const target = [...next[toStatus]];
  target.splice(Math.max(0, Math.min(toIndex, target.length)), 0, id);
  next[toStatus] = target;
  return next;
}

/** The column and neighbors of a card, or null when the card is not on the board */
export function placementOf(order: BoardOrder, id: string): BoardPlacement | null {
  const status = statusOf(order, id);
  if (!status) return null;
  const index = order[status].indexOf(id);
  return {
    status,
    previousId: order[status][index - 1] ?? null,
    nextId: order[status][index + 1] ?? null,
  };
}

/**
 * Moves cards so they sit together, in the given order, at a column position. A neighbor that is
 * not in the column puts the cards at the end it was pointing to.
 */
export function moveGroupInOrder(
  order: BoardOrder,
  ids: readonly string[],
  placement: BoardPlacement
): BoardOrder {
  const moving = new Set(ids);
  const next: BoardOrder = {};
  for (const status of Object.keys(order)) {
    next[status] = order[status].filter((id) => !moving.has(id));
  }
  const target = [...(next[placement.status] ?? [])];
  const previousIndex = placement.previousId ? target.indexOf(placement.previousId) : -1;
  const nextIndex = placement.nextId ? target.indexOf(placement.nextId) : -1;
  const index =
    previousIndex !== -1
      ? previousIndex + 1
      : nextIndex !== -1
        ? nextIndex
        : placement.previousId
          ? target.length
          : 0;
  target.splice(index, 0, ...ids);
  next[placement.status] = target;
  return next;
}

function sameOrder(a: BoardOrder, b: BoardOrder): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((status) => (a[status] ?? []).join(',') === (b[status] ?? []).join(','))
  );
}

function samePlacement(a: BoardPlacement, b: BoardPlacement): boolean {
  return a.status === b.status && a.previousId === b.previousId && a.nextId === b.nextId;
}

const SCREEN_READER_INSTRUCTIONS =
  'To pick up a card, press the space bar. While dragging, use the arrow keys to move it ' +
  'within or between columns. Press space again to drop it, or press escape to cancel. ' +
  'Press enter to open the card.';

/** Where a card sits, read out for screen readers */
function describePlacement(
  order: BoardOrder | null,
  id: string,
  statusLabels: Record<ReportStatus, string>
): string {
  const status = order ? statusOf(order, id) : undefined;
  if (!order || !status) return '';
  const position = order[status].indexOf(id) + 1;
  return `${statusLabels[status]}, position ${position} of ${order[status].length}`;
}

// The column a dragged card has moved into, so the whole column shows where the card will land
// even while the pointer is over other cards rather than the column's empty area.
const DropColumnContext = createContext<ReportStatus | null>(null);

// Whether columns can be dragged by their header, and where each column sits among them.
const ColumnSortContext = createContext<{
  enabled: boolean;
  indexOf: (status: ReportStatus) => number;
}>({ enabled: false, indexOf: () => 0 });

function DroppableColumn(props: ReportBoardColumnProps) {
  const dropColumn = useContext(DropColumnContext);
  const columnSort = useContext(ColumnSortContext);
  const { ref: dropRef, isDropTarget } = useDroppable({
    id: `report-column-${props.status}`,
    type: 'column',
    accept: CARD_TYPE,
    collisionPriority: LOW_COLLISION_PRIORITY,
    data: { status: props.status },
  });
  const {
    ref: sortRef,
    handleRef,
    isDragging,
  } = useSortable({
    id: `${COLUMN_SORT_PREFIX}${props.status}`,
    index: columnSort.indexOf(props.status),
    type: COLUMN_TYPE,
    accept: COLUMN_TYPE,
    disabled: !columnSort.enabled,
  });
  return (
    <ReportBoardColumn
      {...props}
      ref={(element: HTMLElement | null) => {
        dropRef(element);
        sortRef(element);
      }}
      headerHandleRef={columnSort.enabled ? handleRef : undefined}
      isDragging={isDragging}
      isDropTarget={isDropTarget || dropColumn === props.status}
    />
  );
}

// The selected cards that move with the dragged one, so they can show that they come along.
const GroupDragContext = createContext<{ draggedId: string; ids: ReadonlySet<string> } | null>(
  null
);

function SortableCard(props: ReportBoardCardProps) {
  const group = useContext(GroupDragContext);
  const inGroup = group?.ids.has(props.id) ?? false;
  // isDragSource stays true through the overlay's drop animation and across column remounts.
  const { ref, handleRef, isDragSource } = useSortable({
    id: props.id,
    index: props.index,
    group: props.status,
    type: CARD_TYPE,
    accept: CARD_TYPE,
    disabled: !props.movable,
  });
  return (
    <ReportBoardCard
      {...props}
      ref={ref}
      handleRef={handleRef}
      isDragging={isDragSource}
      dimmed={inGroup && props.id !== group?.draggedId}
    />
  );
}

type DraggableReportBoardProps<T extends ReportBoardItem> = Omit<
  ReportBoardProps<T>,
  'ColumnComponent' | 'CardComponent'
> & {
  /**
   * Called when a card is dropped at another column or position. Returning false rejects the
   * drop, and the card goes back to where it was.
   */
  onReorder: (item: T, placement: BoardPlacement, origin: BoardPlacement) => boolean | void;
  /**
   * Called when a selected card is dropped while other cards are selected too; the cards are in
   * board order and the placement is where the block goes. Returning false rejects the drop.
   */
  onReorderGroup?: (items: T[], placement: BoardPlacement) => boolean | void;
  /** Makes column headers drag handles; called with the column's old and new index on drop */
  onReorderColumns?: (fromIndex: number, toIndex: number) => void;
};

export function DraggableReportBoard<T extends ReportBoardItem>({
  onReorder,
  onReorderGroup,
  onReorderColumns,
  ...props
}: DraggableReportBoardProps<T>) {
  const { columns, statusLabels, getItemLabel, selection, canMove } = props;
  // While dragging, and until the caller's data reflects the drop, the board renders this order.
  const [order, setOrder] = useState<BoardOrder | null>(null);
  const orderRef = useRef<BoardOrder | null>(null);
  const originRef = useRef<BoardOrder | null>(null);
  const awaitingDataRef = useRef<string | null>(null);
  const [dragged, setDragged] = useState<{
    id: string;
    from: ReportStatus;
    group: string[];
  } | null>(null);
  // Kept past handleDragEnd so the overlay retains its fanned stack and dropAnimation setting
  // while the drop animation runs.
  const [overlay, setOverlay] = useState<{
    id: string;
    count: number;
    disableDropAnimation: boolean;
  } | null>(null);
  const groupRef = useRef<string[]>([]);

  const itemsById = useMemo(() => {
    const map = new Map<string, T>();
    for (const column of columns) for (const item of column.items) map.set(item.id, item);
    return map;
  }, [columns]);
  const signature = columns
    .map((column) => `${column.status}:${column.items.map((item) => item.id).join(',')}`)
    .join('|');

  const updateOrder = (next: BoardOrder | null) => {
    orderRef.current = next;
    setOrder(next);
  };

  useEffect(() => {
    if (awaitingDataRef.current !== null && awaitingDataRef.current !== signature) {
      awaitingDataRef.current = null;
      updateOrder(null);
    }
  }, [signature]);

  // Announcements are created once with the drag manager, so they read the latest state from refs.
  const announcementState = useRef({ itemsById, statusLabels, getItemLabel });
  announcementState.current = { itemsById, statusLabels, getItemLabel };
  const plugins = useMemo(() => {
    const labelOf = (id: string | number) => {
      const { itemsById: items, getItemLabel: label } = announcementState.current;
      const item = items.get(String(id));
      return item ? label(item) : 'Card';
    };
    const columnOf = (id: string | number) => {
      const status = orderRef.current ? statusOf(orderRef.current, String(id)) : undefined;
      return status ? announcementState.current.statusLabels[status] : 'the board';
    };
    const where = (id: string | number) =>
      describePlacement(orderRef.current, String(id), announcementState.current.statusLabels);
    const columnLabelOf = (id: string | number) => {
      const status = String(id).slice(COLUMN_SORT_PREFIX.length);
      return announcementState.current.statusLabels[status] ?? status;
    };
    const accessibility = Accessibility.configure({
      screenReaderInstructions: { draggable: SCREEN_READER_INSTRUCTIONS },
      announcements: {
        dragstart: ({ operation: { source } }: DragStartEvent) => {
          if (!source) return undefined;
          if (source.type === COLUMN_TYPE)
            return `Picked up the ${columnLabelOf(source.id)} column.`;
          const others = groupRef.current.length - 1;
          const carried =
            others > 0 ? ` and ${others} other selected ${others === 1 ? 'card' : 'cards'}` : '';
          return `Picked up ${labelOf(source.id)}${carried}. ${where(source.id)}.`;
        },
        dragover: ({ operation: { source } }: DragOverEvent) =>
          source && source.type !== COLUMN_TYPE
            ? `${labelOf(source.id)}: ${where(source.id)}.`
            : undefined,
        dragend: ({ operation: { source }, canceled }: DragEndEvent) => {
          if (!source) return undefined;
          if (source.type === COLUMN_TYPE) {
            const label = columnLabelOf(source.id);
            return canceled
              ? `Movement canceled. The ${label} column returned to where it was.`
              : `Dropped the ${label} column.`;
          }
          return canceled
            ? `Movement canceled. ${labelOf(source.id)} returned to where it was.`
            : groupRef.current.length > 1
              ? `Dropped ${groupRef.current.length} cards in ${columnOf(source.id)}.`
              : `Dropped ${labelOf(source.id)}. ${where(source.id)}.`;
        },
      },
    });
    return (defaults: PluginList): PluginList =>
      defaults.map((plugin) => (plugin === Accessibility ? accessibility : plugin));
  }, []);

  const groupForCard = (initial: BoardOrder, id: string | null): string[] => {
    const selected = selection?.selectedIds;
    if (!id || !onReorderGroup || !selected?.has(id)) return [];
    const movable = (cardId: string) => {
      const card = itemsById.get(cardId);
      return card !== undefined && (canMove?.(card) ?? false);
    };
    const group = Object.keys(initial)
      .flatMap((status) => initial[status] ?? [])
      .filter((cardId) => selected.has(cardId) && movable(cardId));
    return group.length > 1 ? group : [];
  };

  // DragDropProvider waits on beforedragstart for React to commit before activating the overlay,
  // preventing a solo drag from briefly flashing the previous group's stack on frame 0.
  const handleBeforeDragStart = (event: BeforeDragStartEvent) => {
    if (event.operation.source?.type === COLUMN_TYPE) return;
    const id = event.operation.source ? String(event.operation.source.id) : null;
    if (!id) return;
    const group = groupForCard(orderOf(columns), id);
    setOverlay({
      id,
      count: group.length > 1 ? group.length : 1,
      disableDropAnimation: false,
    });
  };

  const handleDragStart = (event: DragStartEvent) => {
    // Columns move through the library's own sorting; only card drags track a board order.
    if (event.operation.source?.type === COLUMN_TYPE) return;
    const initial = orderOf(columns);
    originRef.current = initial;
    awaitingDataRef.current = null;
    updateOrder(initial);
    const id = event.operation.source ? String(event.operation.source.id) : null;
    const from = id ? statusOf(initial, id) : undefined;
    const group = groupForCard(initial, id);
    groupRef.current = group;
    setOverlay(
      id ? { id, count: group.length > 1 ? group.length : 1, disableDropAnimation: false } : null
    );
    setDragged(id && from ? { id, from, group } : null);
  };

  const handleDragOver = (event: DragOverEvent) => {
    if (event.operation.source?.type === COLUMN_TYPE) return;
    // The board moves cards through React state; dnd-kit must not reorder the DOM itself.
    event.preventDefault();
    const current = orderRef.current;
    const { source, target } = event.operation;
    if (!current || !source || !target || source.id === target.id) return;
    const sourceId = String(source.id);
    const fromStatus = statusOf(current, sourceId);
    if (!fromStatus) return;

    let next = current;
    if (isSortable(target)) {
      const toStatus = statusOf(current, String(target.id));
      if (!toStatus) return;
      let toIndex = current[toStatus].indexOf(String(target.id));
      const shape = target.shape;
      if (toStatus !== fromStatus && shape && event.operation.position.current.y > shape.center.y) {
        toIndex += 1;
      }
      next = moveInOrder(current, sourceId, toStatus, toIndex);
    } else {
      const toStatus = target.data?.status;
      if (typeof toStatus === 'string' && toStatus in current && toStatus !== fromStatus) {
        next = moveInOrder(current, sourceId, toStatus, current[toStatus].length);
      }
    }
    if (next !== current) {
      updateOrder(next);
      // Collapsed columns render no cards, so the source element detaches; skip the drop animation
      // instead of animating the overlay toward a detached (0, 0) rect.
      const nextStatus = statusOf(next, sourceId);
      const nextDisabled = nextStatus === undefined || props.collapsed.includes(nextStatus);
      setOverlay((prev) =>
        prev && prev.id === sourceId && prev.disableDropAnimation !== nextDisabled
          ? { ...prev, disableDropAnimation: nextDisabled }
          : prev
      );
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { source: dragSource } = event.operation;
    if (dragSource?.type === COLUMN_TYPE) {
      if (
        !event.canceled &&
        isSortable(dragSource) &&
        dragSource.initialIndex !== dragSource.index
      ) {
        onReorderColumns?.(dragSource.initialIndex, dragSource.index);
      }
      return;
    }
    const group = dragged?.group ?? [];
    setDragged(null);
    const final = orderRef.current;
    const origin = originRef.current;
    const sourceId = event.operation.source ? String(event.operation.source.id) : null;
    const item = sourceId ? itemsById.get(sourceId) : undefined;
    const placement = final && sourceId ? placementOf(final, sourceId) : null;
    const from = origin && sourceId ? placementOf(origin, sourceId) : null;

    if (group.length > 1 && sourceId && final && origin && onReorderGroup && !event.canceled) {
      // The dragged card's neighbors among the cards that stay put decide where the block goes.
      const others = new Set(group.filter((cardId) => cardId !== sourceId));
      const staying: BoardOrder = {};
      for (const status of Object.keys(final)) {
        staying[status] = (final[status] ?? []).filter((cardId) => !others.has(cardId));
      }
      const blockPlacement = placementOf(staying, sourceId);
      const next = blockPlacement ? moveGroupInOrder(origin, group, blockPlacement) : origin;
      const items = group
        .map((cardId) => itemsById.get(cardId))
        .filter((candidate): candidate is T => candidate !== undefined);
      if (!blockPlacement || sameOrder(next, origin) || items.length !== group.length) {
        updateOrder(null);
        return;
      }
      updateOrder(next);
      awaitingDataRef.current = signature;
      if (onReorderGroup(items, blockPlacement) === false) {
        awaitingDataRef.current = null;
        updateOrder(null);
      }
      return;
    }

    if (event.canceled || !item || !placement || !from || samePlacement(placement, from)) {
      updateOrder(null);
      return;
    }
    awaitingDataRef.current = signature;
    if (onReorder(item, placement, from) === false) {
      awaitingDataRef.current = null;
      updateOrder(null);
    }
  };

  const displayed = order
    ? columns.map((column) => ({
        ...column,
        items: (order[column.status] ?? column.items.map((item) => item.id))
          .map((id) => itemsById.get(id))
          .filter((item): item is T => item !== undefined),
      }))
    : columns;

  const draggedTo = dragged && order ? statusOf(order, dragged.id) : undefined;
  const dropColumn = dragged && draggedTo !== dragged.from ? (draggedTo ?? null) : null;
  const columnSort = useMemo(
    () => ({
      enabled: onReorderColumns !== undefined,
      indexOf: (status: ReportStatus) => columns.findIndex((column) => column.status === status),
    }),
    [onReorderColumns, columns]
  );
  const groupDrag = useMemo(
    () =>
      dragged && dragged.group.length > 1
        ? { draggedId: dragged.id, ids: new Set(dragged.group) }
        : null,
    [dragged]
  );

  const disableDropAnimation =
    (overlay?.disableDropAnimation ?? false) || (dragged !== null && !itemsById.has(dragged.id));

  return (
    <DragDropProvider
      sensors={boardSensors}
      plugins={plugins}
      onBeforeDragStart={handleBeforeDragStart}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      {/* Single wrapper keeps DragOverlay out of a parent's space-y-* sibling margin calculation. */}
      <div>
        <ColumnSortContext.Provider value={columnSort}>
          <DropColumnContext.Provider value={dropColumn}>
            <GroupDragContext.Provider value={groupDrag}>
              <ReportBoard
                {...props}
                columns={displayed}
                ColumnComponent={DroppableColumn}
                CardComponent={SortableCard}
              />
            </GroupDragContext.Provider>
          </DropColumnContext.Provider>
        </ColumnSortContext.Provider>
        <DragOverlay
          disabled={(source) => source?.type === COLUMN_TYPE}
          dropAnimation={disableDropAnimation ? null : undefined}
        >
          {(source) => {
            if (source.type !== CARD_TYPE) return null;
            const id = String(source.id);
            const item = itemsById.get(id);
            if (!item) return null;
            const groupCount = overlay?.id === id ? overlay.count : 1;
            return (
              <ReportBoardCardOverlay groupCount={groupCount} labels={props.labels}>
                {props.renderCard(item)}
              </ReportBoardCardOverlay>
            );
          }}
        </DragOverlay>
      </div>
    </DragDropProvider>
  );
}
