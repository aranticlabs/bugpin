import type { Edge, Node } from '@xyflow/react';
import {
  ANY_TRANSITION_SOURCE,
  isWorkflowSide,
  slugifyWorkflowId,
  type WorkflowEdgeSides,
  type WorkflowHealthReport,
  type WorkflowLayout,
  type WorkflowPosition,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowTransition,
} from '@shared/workflow';

export const START_NODE_ID = '__start__';
export const CREATE_EDGE_ID = '__create__';
export const DEFAULT_NODE_SIZE = { width: 150, height: 50 };

export interface WorkflowLayoutUpdate {
  startPosition?: WorkflowPosition;
  statusPositions?: Record<string, WorkflowPosition>;
}

export interface StartNodeData extends Record<string, unknown> {
  label: string;
}

export interface StatusNodeData extends Record<string, unknown> {
  status: WorkflowStatus;
  anyTransitionId?: string;
  anyLabel?: string;
  isInitial: boolean;
  warnings: string[];
  selectedTransitionId: string | null;
  onSelectAnyTransition: (transitionId: string) => void;
}

export interface TransitionEdgeData extends Record<string, unknown> {
  label?: string;
  isCreate?: boolean;
}

export type StartFlowNode = Node<StartNodeData, 'start'>;
export type StatusFlowNode = Node<StatusNodeData, 'status'>;
export type WorkflowFlowNode = StartFlowNode | StatusFlowNode;
export type WorkflowFlowEdge = Edge<TransitionEdgeData, 'transition'>;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Layout to show after the server sent a new one. The server only stores positions of
 * saved statuses, so a status that exists only in the unsaved draft keeps the position it
 * was given locally instead of falling back to its default spot.
 */
export function keepDraftPositions(
  server: WorkflowLayout,
  local: WorkflowLayout,
  saved: WorkflowSettings
): WorkflowLayout {
  const savedIds = new Set(saved.statuses.map((status) => status.id));
  const draftOnly = Object.entries(local.statusPositions).filter(
    ([id]) => !savedIds.has(id) && !(id in server.statusPositions)
  );
  if (draftOnly.length === 0) return server;
  return {
    ...server,
    statusPositions: { ...Object.fromEntries(draftOnly), ...server.statusPositions },
  };
}

export function nodeRect(node: Node): Rect {
  return {
    x: node.position.x,
    y: node.position.y,
    width: node.measured?.width ?? node.width ?? DEFAULT_NODE_SIZE.width,
    height: node.measured?.height ?? node.height ?? DEFAULT_NODE_SIZE.height,
  };
}

export function rectCenter(rect: Rect): WorkflowPosition {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/**
 * Handles follow the dominant axis between node centers. An edge pointing back against
 * the dominant axis loops around the outside, so it never cuts through the nodes in
 * between and the two edges of a bidirectional pair take separate routes.
 */
export function pickTransitionHandles(
  from: WorkflowPosition,
  to: WorkflowPosition
): { sourceHandle: string; targetHandle: string } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { sourceHandle: 'right-s', targetHandle: 'left-t' }
      : { sourceHandle: 'bottom-s', targetHandle: 'bottom-t' };
  }
  return dy >= 0
    ? { sourceHandle: 'bottom-s', targetHandle: 'top-t' }
    : { sourceHandle: 'right-s', targetHandle: 'right-t' };
}

/** Connects the sides of the start node and the initial status that face each other */
export function pickCreateHandles(
  start: WorkflowPosition,
  initial: WorkflowPosition
): { sourceHandle: string; targetHandle: string } {
  const dx = initial.x - start.x;
  const dy = initial.y - start.y;
  if (Math.abs(dy) > Math.abs(dx)) {
    return dy > 0
      ? { sourceHandle: 'bottom', targetHandle: 'top-t' }
      : { sourceHandle: 'top', targetHandle: 'bottom-t' };
  }
  return dx >= 0
    ? { sourceHandle: 'right', targetHandle: 'left-t' }
    : { sourceHandle: 'left', targetHandle: 'right-t' };
}

/**
 * Sides of the two handles a connection was dragged between. Handle IDs start with their
 * side: the start node uses the bare side, statuses add a `-s` or `-t` suffix.
 */
export function sidesFromHandles(
  sourceHandle: string | null | undefined,
  targetHandle: string | null | undefined
): WorkflowEdgeSides | undefined {
  const sourceSide = sourceHandle?.split('-')[0];
  const targetSide = targetHandle?.split('-')[0];
  return isWorkflowSide(sourceSide) && isWorkflowSide(targetSide)
    ? { sourceSide, targetSide }
    : undefined;
}

/** Handle IDs for sides that were chosen by hand, or undefined when the sides are unset */
export function handlesForSides(
  sides: Partial<WorkflowEdgeSides> | undefined,
  options?: { fromStart?: boolean }
): { sourceHandle: string; targetHandle: string } | undefined {
  if (!sides?.sourceSide || !sides.targetSide) return undefined;
  if (options?.fromStart) {
    return { sourceHandle: sides.sourceSide, targetHandle: `${sides.targetSide}-t` };
  }
  return { sourceHandle: `${sides.sourceSide}-s`, targetHandle: `${sides.targetSide}-t` };
}

function overlaps(a: Rect, b: Rect, gap: number): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

/** Searches outward in rings around `center` for a slot that does not overlap any node */
export function findFreePosition(
  center: WorkflowPosition,
  occupied: readonly Rect[],
  size: { width: number; height: number } = DEFAULT_NODE_SIZE,
  gap = 24
): WorkflowPosition {
  const origin = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
  const stepX = size.width + gap;
  const stepY = size.height + gap;
  for (let ring = 0; ring <= 8; ring += 1) {
    for (let row = -ring; row <= ring; row += 1) {
      for (let col = -ring; col <= ring; col += 1) {
        if (Math.max(Math.abs(row), Math.abs(col)) !== ring) continue;
        const candidate = {
          x: origin.x + col * stepX,
          y: origin.y + row * stepY,
          width: size.width,
          height: size.height,
        };
        if (!occupied.some((rect) => overlaps(candidate, rect, gap))) {
          return { x: Math.round(candidate.x), y: Math.round(candidate.y) };
        }
      }
    }
  }
  return { x: Math.round(origin.x), y: Math.round(origin.y) };
}

export function getStatusWarnings(health: WorkflowHealthReport, statusId: string): string[] {
  const warnings: string[] = [];
  if (health.unreachableStatusIds.includes(statusId)) {
    warnings.push('Unreachable: no path leads here from the initial status.');
  }
  if (health.deadEndStatusIds.includes(statusId)) {
    warnings.push('Dead end: reports cannot move on, and this status is not closed.');
  }
  return warnings;
}

export function getStatusLabel(workflow: WorkflowSettings, statusId: string): string {
  if (statusId === ANY_TRANSITION_SOURCE) return 'Any status';
  return workflow.statuses.find((s) => s.id === statusId)?.label ?? statusId;
}

export function describeTransition(workflow: WorkflowSettings, transition: WorkflowTransition) {
  return `${getStatusLabel(workflow, transition.from)} → ${getStatusLabel(workflow, transition.to)}`;
}

/** Active statuses that `from` can still get a new transition to */
export function getTransitionTargetOptions(
  workflow: WorkflowSettings,
  from: string
): WorkflowStatus[] {
  return workflow.statuses.filter(
    (status) =>
      !status.archived &&
      status.id !== from &&
      !workflow.transitions.some((t) => t.from === from && t.to === status.id)
  );
}

export function buildTransition(
  workflow: WorkflowSettings,
  from: string,
  to: string,
  label?: string,
  sides?: WorkflowEdgeSides
): WorkflowTransition | null {
  if (!to || from === to) return null;
  const sourceUsable =
    from === ANY_TRANSITION_SOURCE || workflow.statuses.some((s) => s.id === from && !s.archived);
  if (!sourceUsable) return null;
  if (!getTransitionTargetOptions(workflow, from).some((s) => s.id === to)) return null;
  const fromKey = from === ANY_TRANSITION_SOURCE ? 'any' : from;
  const id = slugifyWorkflowId(
    `${fromKey}_to_${to}`,
    workflow.transitions.map((t) => t.id)
  );
  const trimmed = label?.trim();
  return { id, from, to, ...(trimmed ? { label: trimmed } : {}), ...sides };
}

export function appendTransition(
  current: WorkflowSettings,
  transition: WorkflowTransition
): WorkflowSettings {
  const conflict = current.transitions.some(
    (t) => t.id === transition.id || (t.from === transition.from && t.to === transition.to)
  );
  if (conflict) return current;
  return { ...current, transitions: [...current.transitions, transition] };
}

export function removeTransitions(
  current: WorkflowSettings,
  ids: ReadonlySet<string>
): WorkflowSettings {
  if (!current.transitions.some((t) => ids.has(t.id))) return current;
  return { ...current, transitions: current.transitions.filter((t) => !ids.has(t.id)) };
}

export function updateTransitionLabel(
  current: WorkflowSettings,
  transitionId: string,
  label: string
): WorkflowSettings {
  return {
    ...current,
    transitions: current.transitions.map((t) =>
      t.id === transitionId ? { ...t, label: label || undefined } : t
    ),
  };
}

export function setTransitionRequiresReason(
  current: WorkflowSettings,
  transitionId: string,
  requiresReason: boolean
): WorkflowSettings {
  return {
    ...current,
    transitions: current.transitions.map((t) =>
      t.id === transitionId ? { ...t, requiresReason: requiresReason || undefined } : t
    ),
  };
}

export function setTransitionSides(
  current: WorkflowSettings,
  transitionId: string,
  sides: WorkflowEdgeSides
): WorkflowSettings {
  return {
    ...current,
    transitions: current.transitions.map((t) => (t.id === transitionId ? { ...t, ...sides } : t)),
  };
}

/**
 * Moves an existing transition to the statuses and sides its ends were dragged to. The
 * label and the reason setting are kept; the ID follows the new pair of statuses. Returns null when the move is
 * not allowed, such as onto an archived status or onto a pair that is already connected.
 */
export function reconnectTransition(
  current: WorkflowSettings,
  transitionId: string,
  from: string,
  to: string,
  sides: WorkflowEdgeSides
): { workflow: WorkflowSettings; transitionId: string } | null {
  const existing = current.transitions.find((t) => t.id === transitionId);
  if (!existing) return null;
  if (existing.from === from && existing.to === to) {
    return { workflow: setTransitionSides(current, transitionId, sides), transitionId };
  }
  const others = current.transitions.filter((t) => t.id !== transitionId);
  const built = buildTransition(
    { ...current, transitions: others },
    from,
    to,
    existing.label,
    sides
  );
  if (!built) return null;
  const moved = existing.requiresReason ? { ...built, requiresReason: true } : built;
  return {
    workflow: {
      ...current,
      transitions: current.transitions.map((t) => (t.id === transitionId ? moved : t)),
    },
    transitionId: moved.id,
  };
}

/** New reports can only start in a status that is in use and still needs work */
export function canBeInitialStatus(status: WorkflowStatus): boolean {
  return !status.archived && status.category === 'open';
}

/** Positions of statuses that exist neither in the draft nor in the saved workflow are dropped */
export function dropOrphanedPositions(
  layout: WorkflowLayout,
  draft: WorkflowSettings,
  saved: WorkflowSettings
): WorkflowLayout {
  const known = new Set([...draft.statuses, ...saved.statuses].map((status) => status.id));
  const kept = Object.entries(layout.statusPositions).filter(([id]) => known.has(id));
  if (kept.length === Object.keys(layout.statusPositions).length) return layout;
  return { ...layout, statusPositions: Object.fromEntries(kept) };
}

/** Sets the initial status; without `sides` the start edge goes back to automatic routing */
export function setInitialStatus(
  current: WorkflowSettings,
  statusId: string,
  sides?: WorkflowEdgeSides
): WorkflowSettings {
  const { startEdge: _startEdge, ...rest } = current;
  return {
    ...rest,
    initialStatusId: statusId,
    ...(sides ? { startEdge: { statusId, ...sides } } : {}),
  };
}

function pickReplacementInitial(statuses: readonly WorkflowStatus[], excludeId: string) {
  return (
    statuses.find((s) => s.id !== excludeId && !s.archived && s.category === 'open')?.id ??
    statuses.find((s) => s.id !== excludeId && !s.archived)?.id
  );
}

export function canArchiveStatus(workflow: WorkflowSettings, statusId: string): boolean {
  return workflow.statuses.some((s) => s.id !== statusId && !s.archived);
}

export function toggleStatusArchived(
  current: WorkflowSettings,
  statusId: string
): WorkflowSettings {
  const target = current.statuses.find((s) => s.id === statusId);
  if (!target) return current;
  const archiving = !target.archived;
  if (archiving && !canArchiveStatus(current, statusId)) return current;
  const statuses = current.statuses.map((s) =>
    s.id === statusId ? { ...s, archived: archiving || undefined } : s
  );
  const initialStatusId =
    archiving && current.initialStatusId === statusId
      ? (pickReplacementInitial(statuses, statusId) ?? current.initialStatusId)
      : current.initialStatusId;
  return { ...current, statuses, initialStatusId };
}

export function canDeleteStatus(workflow: WorkflowSettings): boolean {
  return workflow.statuses.length > 1;
}

export function deleteStatus(current: WorkflowSettings, statusId: string): WorkflowSettings {
  if (!canDeleteStatus(current) || !current.statuses.some((s) => s.id === statusId)) {
    return current;
  }
  const statuses = current.statuses.filter((s) => s.id !== statusId);
  const initialStatusId =
    current.initialStatusId === statusId
      ? (pickReplacementInitial(statuses, statusId) ?? statuses[0]!.id)
      : current.initialStatusId;
  return {
    ...current,
    statuses,
    initialStatusId,
    transitions: current.transitions.filter((t) => t.from !== statusId && t.to !== statusId),
  };
}

export function setGlobalTransition(
  current: WorkflowSettings,
  statusId: string,
  enabled: boolean
): WorkflowSettings {
  const existing = current.transitions.find(
    (t) => t.from === ANY_TRANSITION_SOURCE && t.to === statusId
  );
  if (enabled) {
    if (existing) return current;
    const id = slugifyWorkflowId(
      `any_to_${statusId}`,
      current.transitions.map((t) => t.id)
    );
    return {
      ...current,
      transitions: [...current.transitions, { id, from: ANY_TRANSITION_SOURCE, to: statusId }],
    };
  }
  if (!existing) return current;
  return { ...current, transitions: current.transitions.filter((t) => t.id !== existing.id) };
}
