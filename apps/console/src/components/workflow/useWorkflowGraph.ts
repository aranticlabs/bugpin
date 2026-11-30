import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MarkerType,
  applyNodeChanges,
  type EdgeChange,
  type NodeChange,
  type NodePositionChange,
} from '@xyflow/react';
import {
  ANY_TRANSITION_SOURCE,
  analyzeWorkflowHealth,
  computeDefaultWorkflowLayout,
  type WorkflowPosition,
  type WorkflowSettings,
} from '@shared/workflow';
import {
  CREATE_EDGE_ID,
  DEFAULT_NODE_SIZE,
  START_NODE_ID,
  findFreePosition,
  getStatusWarnings,
  handlesForSides,
  nodeRect,
  pickCreateHandles,
  pickTransitionHandles,
  rectCenter,
  type StartFlowNode,
  type StatusFlowNode,
  type WorkflowFlowEdge,
  type WorkflowFlowNode,
  type WorkflowLayoutUpdate,
} from './workflowGraph';

const LAYOUT_PERSIST_DELAY_MS = 300;

type PositionMap = Record<string, WorkflowPosition>;

interface UseWorkflowGraphOptions {
  workflow: WorkflowSettings;
  isCompact: boolean;
  selectedStatusId: string | null;
  selectedTransitionId: string | null;
  onLayoutChange: (update: WorkflowLayoutUpdate) => void;
  onSelectStatus: (statusId: string | null) => void;
  onSelectTransition: (transitionId: string | null) => void;
  getViewportCenter: () => WorkflowPosition | null;
}

function roundPosition(position: WorkflowPosition): WorkflowPosition {
  return { x: Math.round(position.x), y: Math.round(position.y) };
}

function toLayoutUpdate(positions: PositionMap): WorkflowLayoutUpdate {
  const update: WorkflowLayoutUpdate = {};
  for (const [id, position] of Object.entries(positions)) {
    if (id === START_NODE_ID) {
      update.startPosition = position;
    } else {
      update.statusPositions = { ...update.statusPositions, [id]: position };
    }
  }
  return update;
}

export function useWorkflowGraph({
  workflow,
  isCompact,
  selectedStatusId,
  selectedTransitionId,
  onLayoutChange,
  onSelectStatus,
  onSelectTransition,
  getViewportCenter,
}: UseWorkflowGraphOptions) {
  // Compact mode stacks the diagram vertically; its positions stay local so the saved
  // desktop layout is never overwritten from a phone-sized viewport.
  const [compactPositions, setCompactPositions] = useState<PositionMap>({});
  const pendingRef = useRef<PositionMap>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onLayoutChangeRef = useRef(onLayoutChange);
  onLayoutChangeRef.current = onLayoutChange;

  const flushPending = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    if (Object.keys(pending).length === 0) return;
    pendingRef.current = {};
    onLayoutChangeRef.current(toLayoutUpdate(pending));
  }, []);

  useEffect(() => flushPending, [flushPending]);

  const discardPending = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    pendingRef.current = {};
  }, []);

  const recordPositions = useCallback(
    (positions: PositionMap, immediate = false) => {
      if (Object.keys(positions).length === 0) return;
      if (isCompact) {
        setCompactPositions((current) => ({ ...current, ...positions }));
        return;
      }
      pendingRef.current = { ...pendingRef.current, ...positions };
      if (immediate) {
        flushPending();
        return;
      }
      // Arrow-key moves arrive one step at a time, so saves are coalesced.
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flushPending, LAYOUT_PERSIST_DELAY_MS);
    },
    [isCompact, flushPending]
  );

  useEffect(() => {
    setCompactPositions({});
  }, [isCompact]);

  const defaultLayout = useMemo(
    () => computeDefaultWorkflowLayout(workflow.statuses, { vertical: isCompact }),
    [workflow.statuses, isCompact]
  );

  const health = useMemo(() => analyzeWorkflowHealth(workflow), [workflow]);

  const resolvePosition = useCallback(
    (id: string, stored: WorkflowPosition | undefined, fallback: WorkflowPosition) =>
      (isCompact ? compactPositions[id] : undefined) ??
      pendingRef.current[id] ??
      stored ??
      fallback,
    [isCompact, compactPositions]
  );

  const selectAnyTransition = useCallback(
    (transitionId: string) => onSelectTransition(transitionId),
    [onSelectTransition]
  );

  const buildNodes = useCallback(
    (previous: WorkflowFlowNode[] = []): WorkflowFlowNode[] => {
      const existingById = new Map(previous.map((node) => [node.id, node]));

      const prevStart = existingById.get(START_NODE_ID);
      const startNode: StartFlowNode = {
        ...(prevStart?.type === 'start' ? prevStart : {}),
        id: START_NODE_ID,
        type: 'start',
        position: prevStart?.dragging
          ? prevStart.position
          : resolvePosition(START_NODE_ID, workflow.startPosition, defaultLayout.startPosition),
        selected: false,
        data: { label: 'New report' },
        deletable: false,
      };

      const statusNodes: StatusFlowNode[] = workflow.statuses.map((status) => {
        const prevNode = existingById.get(status.id);
        const globalTransition = workflow.transitions.find(
          (t) => t.from === ANY_TRANSITION_SOURCE && t.to === status.id
        );
        const fallback = defaultLayout.statusPositions[status.id] ?? { x: 280, y: 112 };
        return {
          ...(prevNode?.type === 'status' ? prevNode : {}),
          id: status.id,
          type: 'status',
          position: prevNode?.dragging
            ? prevNode.position
            : resolvePosition(status.id, status.position, fallback),
          selected: selectedStatusId === status.id,
          data: {
            status,
            anyTransitionId: globalTransition?.id,
            anyLabel: globalTransition?.label,
            isInitial: workflow.initialStatusId === status.id,
            warnings: getStatusWarnings(health, status.id),
            selectedTransitionId,
            onSelectAnyTransition: selectAnyTransition,
          },
          deletable: false,
        };
      });

      return [startNode, ...statusNodes];
    },
    [
      workflow.statuses,
      workflow.transitions,
      workflow.initialStatusId,
      workflow.startPosition,
      defaultLayout,
      health,
      resolvePosition,
      selectedStatusId,
      selectedTransitionId,
      selectAnyTransition,
    ]
  );

  const [nodes, setNodes] = useState<WorkflowFlowNode[]>(() => buildNodes());
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  useEffect(() => {
    setNodes((current) => buildNodes(current));
  }, [buildNodes]);

  const edges = useMemo<WorkflowFlowEdge[]>(() => {
    const centerById = new Map(nodes.map((node) => [node.id, rectCenter(nodeRect(node))]));
    const result: WorkflowFlowEdge[] = [];

    const startCenter = centerById.get(START_NODE_ID);
    const initialCenter = centerById.get(workflow.initialStatusId);
    if (startCenter && initialCenter) {
      result.push({
        id: CREATE_EDGE_ID,
        source: START_NODE_ID,
        target: workflow.initialStatusId,
        ...(handlesForSides(
          workflow.startEdge?.statusId === workflow.initialStatusId
            ? workflow.startEdge
            : undefined,
          { fromStart: true }
        ) ?? pickCreateHandles(startCenter, initialCenter)),
        type: 'transition',
        selectable: false,
        deletable: false,
        focusable: false,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16,
          height: 16,
          color: 'var(--muted-foreground)',
        },
        data: { isCreate: true },
      });
    }

    const directed = workflow.transitions.filter((t) => t.from !== ANY_TRANSITION_SOURCE);
    for (const transition of directed) {
      const fromCenter = centerById.get(transition.from);
      const toCenter = centerById.get(transition.to);
      if (!fromCenter || !toCenter) continue;
      // Sides chosen by dragging between two dots win over the automatic routing.
      const handles = handlesForSides(transition) ?? pickTransitionHandles(fromCenter, toCenter);
      const selected = selectedTransitionId === transition.id;
      result.push({
        id: transition.id,
        source: transition.from,
        target: transition.to,
        ...handles,
        type: 'transition',
        selected,
        deletable: false,
        // The arrowhead is a separate SVG marker, so it has to be given the line's color.
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16,
          height: 16,
          color: selected ? 'var(--primary)' : 'var(--muted-foreground)',
        },
        data: { label: transition.label },
      });
    }

    return result;
  }, [
    nodes,
    workflow.transitions,
    workflow.initialStatusId,
    workflow.startEdge,
    selectedTransitionId,
  ]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<WorkflowFlowNode>[]) => {
      const settled: PositionMap = {};
      let selectedId: string | null = null;
      let deselectedCurrent = false;
      for (const change of changes) {
        if (change.type === 'select') {
          if (change.selected) selectedId = change.id;
          else if (change.id === selectedStatusId) deselectedCurrent = true;
        } else if (isSettledPosition(change)) {
          settled[change.id] = roundPosition(change.position);
        }
      }
      setNodes((current) => applyNodeChanges(changes, current));
      recordPositions(settled);
      if (selectedId === START_NODE_ID) onSelectStatus(null);
      else if (selectedId) onSelectStatus(selectedId);
      else if (deselectedCurrent) onSelectStatus(null);
    },
    [recordPositions, onSelectStatus, selectedStatusId]
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<WorkflowFlowEdge>[]) => {
      let selectedId: string | null = null;
      let deselectedCurrent = false;
      for (const change of changes) {
        if (change.type !== 'select' || change.id === CREATE_EDGE_ID) continue;
        if (change.selected) selectedId = change.id;
        else if (change.id === selectedTransitionId) deselectedCurrent = true;
      }
      if (selectedId) onSelectTransition(selectedId);
      else if (deselectedCurrent) onSelectTransition(null);
    },
    [onSelectTransition, selectedTransitionId]
  );

  const autoArrange = useCallback(() => {
    const layout = computeDefaultWorkflowLayout(workflow.statuses, { vertical: isCompact });
    if (isCompact) {
      setCompactPositions({ [START_NODE_ID]: layout.startPosition, ...layout.statusPositions });
      return;
    }
    discardPending();
    onLayoutChange({
      startPosition: layout.startPosition,
      statusPositions: layout.statusPositions,
    });
  }, [workflow.statuses, isCompact, discardPending, onLayoutChange]);

  // Places a status that was just added (one new ID, list grew by one, no stored position)
  // into free space near the middle of the visible canvas and selects it. Wholesale
  // replacements such as loading, discarding, or resetting are ignored.
  const knownIdsRef = useRef<Set<string>>(new Set(workflow.statuses.map((s) => s.id)));
  const placementRef = useRef({ isCompact, recordPositions, onSelectStatus, getViewportCenter });
  placementRef.current = { isCompact, recordPositions, onSelectStatus, getViewportCenter };

  useEffect(() => {
    const known = knownIdsRef.current;
    knownIdsRef.current = new Set(workflow.statuses.map((s) => s.id));
    const added = workflow.statuses.filter((s) => !known.has(s.id));
    if (known.size === 0 || added.length !== 1 || workflow.statuses.length !== known.size + 1) {
      return;
    }
    const status = added[0]!;
    const {
      recordPositions: record,
      onSelectStatus: select,
      getViewportCenter: center,
    } = placementRef.current;
    if (!status.position) {
      const occupied = nodesRef.current.filter((n) => n.id !== status.id).map(nodeRect);
      const fallbackCenter = occupied.length
        ? rectCenter(occupied[occupied.length - 1]!)
        : { x: DEFAULT_NODE_SIZE.width, y: DEFAULT_NODE_SIZE.height };
      const position = findFreePosition(center() ?? fallbackCenter, occupied);
      record({ [status.id]: position }, true);
    }
    select(status.id);
  }, [workflow.statuses]);

  return {
    nodes,
    edges,
    handleNodesChange,
    handleEdgesChange,
    autoArrange,
  };
}

function isSettledPosition(
  change: NodeChange<WorkflowFlowNode>
): change is NodePositionChange & { position: WorkflowPosition } {
  return change.type === 'position' && change.dragging === false && Boolean(change.position);
}
