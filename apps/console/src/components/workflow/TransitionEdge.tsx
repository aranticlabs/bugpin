import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  ViewportPortal,
  getSmoothStepPath,
  useNodes,
  useStore,
  type ConnectionLineComponentProps,
  type EdgeProps,
  type EdgeTypes,
  type InternalNode,
  type ReactFlowState,
} from '@xyflow/react';
import { cn } from '../../lib/utils';
import {
  CORNER_RADIUS,
  HANDLE_OFFSET,
  getEdgeRoute,
  nodesInReach,
  type LabelPlacement,
} from './edgeRouting';
import {
  START_NODE_ID,
  handlesForSides,
  nodeRect,
  sidesFromHandles,
  type Rect,
  type WorkflowFlowEdge,
  type WorkflowFlowNode,
} from './workflowGraph';

const STROKE_WIDTH = 1.5;
const LABEL_GAP = 5;
// A handle dot is centered on the node border, so an edge ends this far outside its center.
const HANDLE_RADIUS = 6;

const LABEL_TRANSFORMS: Record<LabelPlacement, string> = {
  above: `translate(-50%, -100%) translateY(-${LABEL_GAP}px)`,
  below: `translate(-50%, 0) translateY(${LABEL_GAP}px)`,
  left: `translate(-100%, -50%) translateX(-${LABEL_GAP + 2}px)`,
  right: `translate(0, -50%) translateX(${LABEL_GAP + 2}px)`,
};

type InternalFlowNode = InternalNode<WorkflowFlowNode>;
type EdgeEnd = 'source' | 'target';

/** Arrowhead in the primary color, shaped like the closed arrow marker of regular edges */
function PrimaryArrowMarker({ id }: { id: string }) {
  return (
    <defs>
      <marker
        id={id}
        viewBox="-10 -10 20 20"
        markerWidth={16}
        markerHeight={16}
        markerUnits="strokeWidth"
        orient="auto-start-reverse"
        refX="0"
        refY="0"
      >
        <polyline
          points="-5,-4 0,0 -5,4 -5,-4"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ stroke: 'var(--primary)', fill: 'var(--primary)', strokeWidth: 1 }}
        />
      </marker>
    </defs>
  );
}

interface EdgeHover {
  hovered: boolean;
  end: EdgeEnd | null;
}

const NOT_HOVERED: EdgeHover = { hovered: false, end: null };

function edgeEndOf(target: EventTarget | null): EdgeEnd | null {
  if (!(target instanceof Element)) return null;
  if (target.classList.contains('react-flow__edgeupdater-source')) return 'source';
  if (target.classList.contains('react-flow__edgeupdater-target')) return 'target';
  return null;
}

/**
 * Whether the pointer is on the edge, and on which of its grab areas. React Flow renders the
 * grab areas as siblings of the edge, so the listeners are on the element around all of them.
 */
function useEdgeHover(edgeRef: RefObject<SVGGElement | null>): EdgeHover {
  const [hover, setHover] = useState<EdgeHover>(NOT_HOVERED);

  useEffect(() => {
    const wrapper = edgeRef.current?.parentElement;
    if (!wrapper) return;
    const handleOver = (event: MouseEvent) =>
      setHover({ hovered: true, end: edgeEndOf(event.target) });
    const handleLeave = () => setHover(NOT_HOVERED);
    wrapper.addEventListener('mouseover', handleOver);
    wrapper.addEventListener('mouseleave', handleLeave);
    return () => {
      wrapper.removeEventListener('mouseover', handleOver);
      wrapper.removeEventListener('mouseleave', handleLeave);
    };
  }, [edgeRef]);

  return hover;
}

/** Center of the handle dot an edge end is attached to */
function handleCenter(x: number, y: number, position: Position) {
  switch (position) {
    case Position.Top:
      return { x, y: y + HANDLE_RADIUS };
    case Position.Right:
      return { x: x - HANDLE_RADIUS, y };
    case Position.Bottom:
      return { x, y: y - HANDLE_RADIUS };
    case Position.Left:
      return { x: x + HANDLE_RADIUS, y };
  }
}

function TransitionEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  selected,
  data,
}: EdgeProps<WorkflowFlowEdge>) {
  const selectObstacleKey = useMemo(() => {
    const source = { x: sourceX, y: sourceY, position: sourcePosition };
    const target = { x: targetX, y: targetY, position: targetPosition };
    let cached: { nodes: ReactFlowState['nodes']; key: string } | undefined;

    return ({ nodes }: ReactFlowState) => {
      // React Flow replaces the nodes array on moves and resizes, but keeps it on pan and zoom.
      if (cached?.nodes === nodes) return cached.key;
      // Only reroute when the geometry of nearby obstacles changes.
      const key = JSON.stringify(nodesInReach(source, target, nodes.map(nodeRect)));
      cached = { nodes, key };
      return key;
    };
  }, [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition]);
  const obstacleKey = useStore(selectObstacleKey);
  const route = useMemo(
    () =>
      getEdgeRoute(
        { x: sourceX, y: sourceY, position: sourcePosition },
        { x: targetX, y: targetY, position: targetPosition },
        JSON.parse(obstacleKey) as Rect[]
      ),
    [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, obstacleKey]
  );

  const isCreate = Boolean(data?.isCreate);
  const label = isCreate ? undefined : data?.label;

  // Hovering the line or its label highlights the whole edge. An end that can be dragged
  // to another dot is also marked with a grip dot.
  const edgeRef = useRef<SVGGElement | null>(null);
  const { hovered: lineHovered, end: hoveredEnd } = useEdgeHover(edgeRef);
  const [labelHovered, setLabelHovered] = useState(false);
  // Other edges stay quiet while a connection is dragged across them.
  const connecting = useStore((state) => state.connection.inProgress);
  const hovered = (lineHovered || labelHovered) && !connecting;
  const highlighted = Boolean(selected) || hovered;
  const hoverMarkerId = `workflow-edge-hover-arrow-${id}`;
  const useHoverMarker = hovered && !selected;
  const grip =
    hoveredEnd === 'source'
      ? handleCenter(sourceX, sourceY, sourcePosition)
      : hoveredEnd === 'target'
        ? handleCenter(targetX, targetY, targetPosition)
        : null;

  return (
    <>
      <g ref={edgeRef}>
        {/* The arrowhead is a separate marker, so a hovered edge needs one in its new color. */}
        {useHoverMarker && <PrimaryArrowMarker id={hoverMarkerId} />}
        <BaseEdge
          id={id}
          path={route.path}
          markerEnd={useHoverMarker ? `url(#${hoverMarkerId})` : markerEnd}
          interactionWidth={24}
          style={{
            stroke: highlighted ? 'var(--primary)' : 'var(--muted-foreground)',
            // Constant in every state: the arrowhead marker scales with the stroke width.
            strokeWidth: STROKE_WIDTH,
            strokeDasharray: isCreate ? '5 3' : undefined,
          }}
        />
      </g>
      {grip && (
        <ViewportPortal>
          <div
            aria-hidden
            style={{ transform: `translate(-50%, -50%) translate(${grip.x}px, ${grip.y}px)` }}
            className="pointer-events-none absolute top-0 left-0 size-3.5 rounded-full border-2 border-background bg-primary shadow-sm"
          />
        </ViewportPortal>
      )}
      {label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(${route.labelX}px,${route.labelY}px) ${LABEL_TRANSFORMS[route.labelPlacement]}`,
              pointerEvents: 'all',
            }}
            className="nodrag nopan"
            onMouseEnter={() => setLabelHovered(true)}
            onMouseLeave={() => setLabelHovered(false)}
          >
            <span
              className={cn(
                'block rounded-sm bg-background/85 px-1 text-[11px] leading-none font-medium whitespace-nowrap transition-colors',
                highlighted ? 'text-primary' : 'text-muted-foreground'
              )}
            >
              {label}
            </span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

/** Point on the outer edge of a handle where an edge attaches, in flow coordinates */
function handleAnchor(node: InternalFlowNode, type: 'source' | 'target', handleId: string) {
  const handle = node.internals.handleBounds?.[type]?.find((item) => item.id === handleId);
  if (!handle) return null;
  const x = node.internals.positionAbsolute.x + handle.x;
  const y = node.internals.positionAbsolute.y + handle.y;
  switch (handle.position) {
    case Position.Top:
      return { x: x + handle.width / 2, y, position: handle.position };
    case Position.Right:
      return { x: x + handle.width, y: y + handle.height / 2, position: handle.position };
    case Position.Bottom:
      return { x: x + handle.width / 2, y: y + handle.height, position: handle.position };
    case Position.Left:
      return { x, y: y + handle.height / 2, position: handle.position };
  }
}

/**
 * Route of the edge a drop would create: it attaches to the two dots the connection is
 * dragged between. The snapped handle can be a source handle, while the finished edge
 * ends on the target handle of the same side, so both ends are resolved again here.
 */
function resolveFinalRoute(
  sourceNode: InternalFlowNode,
  sourceHandleId: string | null | undefined,
  targetNode: InternalFlowNode,
  targetHandleId: string | null | undefined
) {
  if (targetNode.id === sourceNode.id || targetNode.id === START_NODE_ID) return null;
  const handles = handlesForSides(sidesFromHandles(sourceHandleId, targetHandleId), {
    fromStart: sourceNode.id === START_NODE_ID,
  });
  if (!handles) return null;
  const source = handleAnchor(sourceNode, 'source', handles.sourceHandle);
  const target = handleAnchor(targetNode, 'target', handles.targetHandle);
  return source && target ? { source, target } : null;
}

const PREVIEW_MARKER_ID = 'workflow-connection-preview-arrow';

/**
 * Line shown while a connection is dragged. It follows the pointer until it snaps to a
 * status, then switches to the exact route and arrowhead of the edge a drop would create.
 * The fixed end is a target handle when the source end of an existing edge is being
 * moved; the line then runs from the pointer to that handle.
 */
export function TransitionConnectionLine({
  fromNode,
  fromHandle,
  toNode,
  toHandle,
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
}: ConnectionLineComponentProps<WorkflowFlowNode>) {
  const nodes = useNodes<WorkflowFlowNode>();
  const movingSource = fromHandle.type === 'target';
  let route: ReturnType<typeof resolveFinalRoute> = null;
  if (toNode && toHandle) {
    route = movingSource
      ? resolveFinalRoute(toNode, toHandle.id, fromNode, fromHandle.id)
      : resolveFinalRoute(fromNode, fromHandle.id, toNode, toHandle.id);
  }
  // The arrowhead of a moved source end stays on the dot the edge already ends at.
  const fixed = (movingSource && handleAnchor(fromNode, 'target', fromHandle.id ?? '')) || {
    x: fromX,
    y: fromY,
    position: fromPosition,
  };
  const pointer = { x: toX, y: toY, position: toPosition };
  const [start, end] = movingSource ? [pointer, fixed] : [fixed, pointer];
  const path = route
    ? getEdgeRoute(route.source, route.target, nodes.map(nodeRect)).path
    : getSmoothStepPath({
        sourceX: start.x,
        sourceY: start.y,
        sourcePosition: start.position,
        targetX: end.x,
        targetY: end.y,
        targetPosition: end.position,
        borderRadius: CORNER_RADIUS,
        offset: HANDLE_OFFSET,
      })[0];

  return (
    <>
      <PrimaryArrowMarker id={PREVIEW_MARKER_ID} />
      <path
        d={path}
        fill="none"
        markerEnd={route || movingSource ? `url(#${PREVIEW_MARKER_ID})` : undefined}
        style={{ stroke: 'var(--primary)', strokeWidth: STROKE_WIDTH }}
      />
    </>
  );
}

export const workflowEdgeTypes: EdgeTypes = {
  transition: TransitionEdge,
};
