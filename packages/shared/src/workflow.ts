import {
  WORKFLOW_COLORS,
  WORKFLOW_ID_PATTERN,
  isWorkflowColor,
  slugifyItemId,
  type WorkflowColor,
} from './item-primitives';

export { WORKFLOW_COLORS, WORKFLOW_ID_PATTERN, type WorkflowColor };

export const STATUS_CATEGORIES = ['open', 'resolved', 'closed'] as const;
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];

export const STATUS_CATEGORY_LABELS: Record<StatusCategory, string> = {
  open: 'Open',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const WORKFLOW_STATUS_ICONS = [
  'circle-dot',
  'circle-dashed',
  'circle-check',
  'circle-slash',
  'clock',
  'eye',
  'flag',
  'pause',
  'sparkles',
  'archive',
] as const;

export type WorkflowStatusIcon = (typeof WORKFLOW_STATUS_ICONS)[number];

export const ANY_TRANSITION_SOURCE = 'any';

export interface WorkflowPosition {
  x: number;
  y: number;
}

export interface WorkflowLayout {
  startPosition?: WorkflowPosition;
  statusPositions: Record<string, WorkflowPosition>;
}

export const WORKFLOW_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type WorkflowSide = (typeof WORKFLOW_SIDES)[number];

/** Sides of the two nodes a diagram edge attaches to */
export interface WorkflowEdgeSides {
  sourceSide: WorkflowSide;
  targetSide: WorkflowSide;
}

export interface WorkflowTransition extends Partial<WorkflowEdgeSides> {
  id: string;
  /** Either a status ID or 'any' for a global transition from any status */
  from: string;
  /** Target status ID */
  to: string;
  /** Name of the step, shown in the diagram and wherever a report's status is changed */
  label?: string;
  /** A report only takes this transition with a written reason */
  requiresReason?: boolean;
}

export const TRANSITION_REASON_MAX_LENGTH = 1000;

/** Sides chosen for the edge from the start node; applies only while `statusId` is the initial status */
export interface WorkflowStartEdge extends WorkflowEdgeSides {
  statusId: string;
}

export interface WorkflowStatus {
  id: string;
  label: string;
  category: StatusCategory;
  color: WorkflowColor;
  icon: WorkflowStatusIcon;
  archived?: boolean;
  /** Leaves the status out of the Kanban board; its reports stay in the list */
  hiddenFromBoard?: boolean;
  /** Leaves the status out of the Reporter Portal's board columns and list tabs */
  hiddenFromPortal?: boolean;
  /** Set only on the copy the diagram draws; saved coordinates live in WorkflowLayout */
  position?: WorkflowPosition;
}

export interface WorkflowSettings {
  statuses: WorkflowStatus[];
  initialStatusId: string;
  /** Set only on the copy the diagram draws; saved coordinates live in WorkflowLayout */
  startPosition?: WorkflowPosition;
  /** The diagram picks the sides of the start edge when unset */
  startEdge?: WorkflowStartEdge;
  transitions: WorkflowTransition[];
}

export interface WorkflowUsageCounts {
  statuses: Record<string, number>;
}

export interface WorkflowHealthReport {
  unreachableStatusIds: string[];
  deadEndStatusIds: string[];
}

export const DEFAULT_WORKFLOW_STATUSES: WorkflowStatus[] = [
  { id: 'open', label: 'Open', category: 'open', color: 'sky', icon: 'circle-dot' },
  {
    id: 'in_progress',
    label: 'In Progress',
    category: 'open',
    color: 'indigo',
    icon: 'circle-dashed',
  },
  {
    id: 'resolved',
    label: 'Resolved',
    category: 'resolved',
    color: 'emerald',
    icon: 'circle-check',
  },
  { id: 'closed', label: 'Closed', category: 'closed', color: 'slate', icon: 'circle-slash' },
];

function defaultTransition(
  label: string,
  from: string,
  sourceSide: WorkflowSide,
  to: string,
  targetSide: WorkflowSide
): WorkflowTransition {
  return { id: `${from}_to_${to}`, from, to, label, sourceSide, targetSide };
}

// The sides keep the lines apart in DEFAULT_STATUS_POSITIONS.
const DEFAULT_WORKFLOW_TRANSITIONS: WorkflowTransition[] = [
  defaultTransition('Start work', 'open', 'right', 'in_progress', 'left'),
  defaultTransition('Stop work', 'in_progress', 'top', 'open', 'top'),
  defaultTransition('Resolve', 'in_progress', 'right', 'resolved', 'left'),
  defaultTransition('Resolve', 'open', 'bottom', 'resolved', 'bottom'),
  defaultTransition('Close', 'open', 'bottom', 'closed', 'left'),
  defaultTransition('Close', 'resolved', 'right', 'closed', 'right'),
  defaultTransition('Reopen', 'resolved', 'top', 'open', 'top'),
  defaultTransition('Reopen', 'closed', 'bottom', 'open', 'left'),
];

/** Diagram coordinates of the default statuses, staggered so that their arrows do not overlap */
const DEFAULT_STATUS_POSITIONS: Record<string, WorkflowPosition> = {
  open: { x: 260, y: 110 },
  in_progress: { x: 570, y: 110 },
  resolved: { x: 880, y: 70 },
  closed: { x: 880, y: 280 },
};

export const DEFAULT_WORKFLOW_SETTINGS: WorkflowSettings = {
  statuses: DEFAULT_WORKFLOW_STATUSES,
  initialStatusId: 'open',
  transitions: DEFAULT_WORKFLOW_TRANSITIONS,
};

export const EMPTY_WORKFLOW_LAYOUT: WorkflowLayout = {
  statusPositions: {},
};

function isStatusCategory(value: unknown): value is StatusCategory {
  return typeof value === 'string' && (STATUS_CATEGORIES as readonly string[]).includes(value);
}

function isStatusIcon(value: unknown): value is WorkflowStatusIcon {
  return typeof value === 'string' && (WORKFLOW_STATUS_ICONS as readonly string[]).includes(value);
}

export function isWorkflowSide(value: unknown): value is WorkflowSide {
  return typeof value === 'string' && (WORKFLOW_SIDES as readonly string[]).includes(value);
}

/** Edge sides are only kept as a complete pair; a single side falls back to automatic routing */
function normalizeEdgeSides(raw: {
  sourceSide?: unknown;
  targetSide?: unknown;
}): WorkflowEdgeSides | undefined {
  return isWorkflowSide(raw.sourceSide) && isWorkflowSide(raw.targetSide)
    ? { sourceSide: raw.sourceSide, targetSide: raw.targetSide }
    : undefined;
}

export function normalizeWorkflowPosition(raw: unknown): WorkflowPosition | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { x?: unknown; y?: unknown };
  if (
    typeof candidate.x === 'number' &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === 'number' &&
    Number.isFinite(candidate.y)
  ) {
    return { x: Math.round(candidate.x), y: Math.round(candidate.y) };
  }
  return undefined;
}

export function normalizeWorkflowLayout(raw: unknown): WorkflowLayout {
  if (!raw || typeof raw !== 'object') return { statusPositions: {} };
  const input = raw as Partial<WorkflowLayout>;
  const startPosition = normalizeWorkflowPosition(input.startPosition);
  const statusPositions: Record<string, WorkflowPosition> = {};
  if (input.statusPositions && typeof input.statusPositions === 'object') {
    for (const [id, value] of Object.entries(input.statusPositions)) {
      if (!WORKFLOW_ID_PATTERN.test(id)) continue;
      const pos = normalizeWorkflowPosition(value);
      if (pos) statusPositions[id] = pos;
    }
  }
  return {
    ...(startPosition ? { startPosition } : {}),
    statusPositions,
  };
}

export function cloneDefaultWorkflowSettings(): WorkflowSettings {
  return {
    statuses: DEFAULT_WORKFLOW_STATUSES.map((item) => ({ ...item })),
    initialStatusId: 'open',
    transitions: DEFAULT_WORKFLOW_TRANSITIONS.map((item) => ({ ...item })),
  };
}

export function normalizeWorkflowSettings(raw: unknown): WorkflowSettings {
  const defaults = cloneDefaultWorkflowSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const input = raw as Partial<WorkflowSettings>;

  const statuses: WorkflowStatus[] =
    Array.isArray(input.statuses) && input.statuses.length > 0
      ? input.statuses
          .filter((item): item is WorkflowStatus => Boolean(item && typeof item.id === 'string'))
          .map((item) => ({
            id: item.id,
            label:
              typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id,
            category: isStatusCategory(item.category) ? item.category : 'open',
            color: isWorkflowColor(item.color) ? item.color : 'slate',
            icon: isStatusIcon(item.icon) ? item.icon : 'circle-dot',
            ...(item.archived ? { archived: true } : {}),
            ...(item.hiddenFromBoard ? { hiddenFromBoard: true } : {}),
            ...(item.hiddenFromPortal ? { hiddenFromPortal: true } : {}),
          }))
      : defaults.statuses;

  const validStatusIds = new Set(statuses.map((s) => s.id));
  const initialStatusId =
    typeof input.initialStatusId === 'string' &&
    statuses.some((s) => s.id === input.initialStatusId && !s.archived && s.category === 'open')
      ? input.initialStatusId
      : (statuses.find((s) => !s.archived && s.category === 'open')?.id ??
        statuses.find((s) => !s.archived)?.id ??
        'open');

  const transitions: WorkflowTransition[] = Array.isArray(input.transitions)
    ? input.transitions
        .filter((item): item is WorkflowTransition =>
          Boolean(
            item &&
            typeof item.id === 'string' &&
            typeof item.from === 'string' &&
            typeof item.to === 'string' &&
            (item.from === ANY_TRANSITION_SOURCE || validStatusIds.has(item.from)) &&
            validStatusIds.has(item.to) &&
            item.from !== item.to
          )
        )
        .map((item) => ({
          id: item.id,
          from: item.from,
          to: item.to,
          ...(typeof item.label === 'string' && item.label.trim()
            ? { label: item.label.trim() }
            : {}),
          ...(item.requiresReason === true ? { requiresReason: true } : {}),
          ...normalizeEdgeSides(item),
        }))
    : statuses.map((status) => ({
        id: `any_to_${status.id}`,
        from: ANY_TRANSITION_SOURCE,
        to: status.id,
        label: 'From any',
      }));

  const startEdgeSides =
    input.startEdge && input.startEdge.statusId === initialStatusId
      ? normalizeEdgeSides(input.startEdge)
      : undefined;

  return {
    statuses,
    initialStatusId,
    ...(startEdgeSides ? { startEdge: { statusId: initialStatusId, ...startEdgeSides } } : {}),
    transitions,
  };
}

export function slugifyWorkflowId(label: string, existingIds: Iterable<string>): string {
  // Transitions use ANY_TRANSITION_SOURCE for "from any status", so no status may take it.
  return slugifyItemId(label, existingIds, [ANY_TRANSITION_SOURCE]);
}

export function getVisibleStatuses(workflow: WorkflowSettings): WorkflowStatus[] {
  return workflow.statuses.filter((item) => !item.archived);
}

/** Statuses that get a column on the Kanban board, in board order */
export function getBoardStatuses(workflow: WorkflowSettings): WorkflowStatus[] {
  return workflow.statuses.filter((item) => !item.archived && !item.hiddenFromBoard);
}

/** Statuses that get a column and a list tab in the Reporter Portal, in workflow order */
export function getPortalStatuses(workflow: WorkflowSettings): WorkflowStatus[] {
  return workflow.statuses.filter((item) => !item.archived && !item.hiddenFromPortal);
}

export function statusIdsByCategory(workflow: WorkflowSettings): Record<StatusCategory, string[]> {
  const open: string[] = [];
  const resolved: string[] = [];
  const closed: string[] = [];
  for (const status of workflow.statuses) {
    if (status.category === 'resolved') resolved.push(status.id);
    else if (status.category === 'closed') closed.push(status.id);
    else open.push(status.id);
  }
  return { open, resolved, closed };
}

export function getOpenStatusIds(workflow: WorkflowSettings): string[] {
  return statusIdsByCategory(workflow).open;
}

export function getStatusCategory(workflow: WorkflowSettings, statusId: string): StatusCategory {
  const match = workflow.statuses.find((s) => s.id === statusId);
  if (match) return match.category;
  if (statusId === 'resolved') return 'resolved';
  if (statusId === 'closed') return 'closed';
  return 'open';
}

export function isClosedStatus(workflow: WorkflowSettings, statusId: string): boolean {
  return getStatusCategory(workflow, statusId) === 'closed';
}

export function isDoneStatus(workflow: WorkflowSettings, statusId: string): boolean {
  const category = getStatusCategory(workflow, statusId);
  return category === 'resolved' || category === 'closed';
}

export function getStatusLabelFromWorkflow(workflow: WorkflowSettings, statusId: string): string {
  return workflow.statuses.find((s) => s.id === statusId)?.label ?? statusId;
}

export function getDefaultStatusId(workflow: WorkflowSettings): string {
  if (
    workflow.initialStatusId &&
    workflow.statuses.some((s) => s.id === workflow.initialStatusId && !s.archived)
  ) {
    return workflow.initialStatusId;
  }
  const firstOpen = workflow.statuses.find((s) => !s.archived && s.category === 'open');
  if (firstOpen) return firstOpen.id;
  const firstVisible = workflow.statuses.find((s) => !s.archived);
  return firstVisible?.id ?? 'open';
}

export function hasGlobalTransition(workflow: WorkflowSettings, statusId: string): boolean {
  return workflow.transitions.some((t) => t.from === ANY_TRANSITION_SOURCE && t.to === statusId);
}

export function canTransitionStatus(
  workflow: WorkflowSettings,
  fromStatus: string,
  toStatus: string
): boolean {
  if (fromStatus === toStatus) return true;
  const target = workflow.statuses.find((s) => s.id === toStatus && !s.archived);
  if (!target) return false;
  return workflow.transitions.some(
    (t) => t.to === toStatus && (t.from === ANY_TRANSITION_SOURCE || t.from === fromStatus)
  );
}

/** The transition a move uses: an exact one wins over one from any status */
export function findTransition(
  workflow: WorkflowSettings,
  fromStatus: string,
  toStatus: string
): WorkflowTransition | undefined {
  if (fromStatus === toStatus) return undefined;
  const candidates = workflow.transitions.filter((t) => t.to === toStatus);
  return (
    candidates.find((t) => t.from === fromStatus) ??
    candidates.find((t) => t.from === ANY_TRANSITION_SOURCE)
  );
}

const GENERATED_TRANSITION_LABELS = ['any', 'from any'];

/** The name a transition was given, or undefined when it has none or only a generated one */
export function getTransitionName(transition: WorkflowTransition): string | undefined {
  const label = transition.label?.trim();
  return label && !GENERATED_TRANSITION_LABELS.includes(label.toLowerCase()) ? label : undefined;
}

export interface NextStep {
  transition: WorkflowTransition;
  status: WorkflowStatus;
  /** The transition's own name; without one the step reads "Move to {status}" */
  name?: string;
}

/** The steps a report can take from a status, in the order of the workflow's transitions */
export function getNextSteps(workflow: WorkflowSettings, fromStatus: string): NextStep[] {
  return workflow.transitions.flatMap((transition) => {
    if (findTransition(workflow, fromStatus, transition.to) !== transition) return [];
    const status = workflow.statuses.find((s) => s.id === transition.to && !s.archived);
    return status ? [{ transition, status, name: getTransitionName(transition) }] : [];
  });
}

function getAllowedNextStatusIds(workflow: WorkflowSettings, fromStatus: string): string[] {
  return getVisibleStatuses(workflow)
    .map((s) => s.id)
    .filter((id) => id !== fromStatus && canTransitionStatus(workflow, fromStatus, id));
}

/**
 * Merges a base (global) workflow with any per-project custom workflows into a combined view
 * for cross-project pages (All Projects list/board, dashboard, gamification, Reporter Portal).
 */
export function mergeWorkflows(
  base: WorkflowSettings,
  overrides: readonly WorkflowSettings[]
): WorkflowSettings {
  if (overrides.length === 0) return base;

  const statuses = new Map<string, WorkflowStatus>(base.statuses.map((s) => [s.id, { ...s }]));
  const transitions = new Map<string, WorkflowTransition>(
    base.transitions.map((t) => [`${t.from}->${t.to}`, { ...t }])
  );

  for (const override of overrides) {
    for (const status of override.statuses) {
      const existing = statuses.get(status.id);
      if (!existing) statuses.set(status.id, { ...status });
      else if (existing.archived && !status.archived) {
        statuses.set(status.id, {
          ...existing,
          archived: undefined,
          hiddenFromBoard: status.hiddenFromBoard,
          hiddenFromPortal: status.hiddenFromPortal,
        });
      } else if (!status.archived) {
        // A status stays visible while any workflow that uses it shows it.
        const hiddenFromBoard = existing.hiddenFromBoard && status.hiddenFromBoard;
        const hiddenFromPortal = existing.hiddenFromPortal && status.hiddenFromPortal;
        if (
          hiddenFromBoard !== existing.hiddenFromBoard ||
          hiddenFromPortal !== existing.hiddenFromPortal
        ) {
          statuses.set(status.id, {
            ...existing,
            hiddenFromBoard: hiddenFromBoard || undefined,
            hiddenFromPortal: hiddenFromPortal || undefined,
          });
        }
      }
    }
    for (const transition of override.transitions) {
      const key = `${transition.from}->${transition.to}`;
      if (!transitions.has(key)) transitions.set(key, { ...transition });
    }
  }

  return {
    statuses: [...statuses.values()],
    initialStatusId: base.initialStatusId,
    transitions: [...transitions.values()],
  };
}

/** Computes non-blocking health warnings for a workflow (unreachable or dead-end statuses) */
export function analyzeWorkflowHealth(workflow: WorkflowSettings): WorkflowHealthReport {
  const visible = getVisibleStatuses(workflow);
  const visibleIds = new Set(visible.map((s) => s.id));
  const initialId = getDefaultStatusId(workflow);

  // BFS from initialStatusId following allowed transitions
  const reachable = new Set<string>();
  if (visibleIds.has(initialId)) {
    const queue = [initialId];
    reachable.add(initialId);
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const nextId of getAllowedNextStatusIds(workflow, current)) {
        if (!reachable.has(nextId)) {
          reachable.add(nextId);
          queue.push(nextId);
        }
      }
    }
  }
  const unreachableStatusIds = visible.filter((s) => !reachable.has(s.id)).map((s) => s.id);

  // Dead ends: visible non-closed statuses with no outgoing transition to another visible status
  const deadEndStatusIds = visible
    .filter((s) => s.category !== 'closed' && getAllowedNextStatusIds(workflow, s.id).length === 0)
    .map((s) => s.id);

  return { unreachableStatusIds, deadEndStatusIds };
}

/**
 * Computes a neat default layout for New report and all statuses (horizontal on desktop, vertical
 * on narrow screens). The default statuses have fixed places while the workflow has all of them.
 */
export function computeDefaultWorkflowLayout(
  statuses: readonly WorkflowStatus[],
  options: { vertical?: boolean } = {}
): {
  startPosition: WorkflowPosition;
  statusPositions: Record<string, WorkflowPosition>;
} {
  const visible = statuses.filter((s) => !s.archived);
  const archived = statuses.filter((s) => s.archived);
  const statusPositions: Record<string, WorkflowPosition> = {};

  if (options.vertical) {
    const startPosition: WorkflowPosition = { x: 94, y: 12 };
    visible.forEach((status, index) => {
      statusPositions[status.id] = { x: 84, y: 148 + index * 100 };
    });
    archived.forEach((status, index) => {
      statusPositions[status.id] = { x: 260, y: 148 + index * 100 };
    });
    return { startPosition, statusPositions };
  }

  // The horizontal step leaves room for a transition label between two statuses, and the
  // start node is offset vertically so its center lines up with the taller status nodes.
  const startPosition: WorkflowPosition = { x: -20, y: 116 };
  const defaultIds = Object.keys(DEFAULT_STATUS_POSITIONS);
  const hasDefaults = defaultIds.every((id) => statuses.some((s) => s.id === id));
  if (hasDefaults) {
    for (const id of defaultIds) statusPositions[id] = { ...DEFAULT_STATUS_POSITIONS[id]! };
  }
  const isPlaced = (status: WorkflowStatus) => status.id in statusPositions;
  const firstX = hasDefaults ? 1190 : 260;
  const row = visible.filter((status) => !isPlaced(status));
  const archivedRow = archived.filter((status) => !isPlaced(status));
  row.forEach((status, index) => {
    statusPositions[status.id] = { x: firstX + index * 310, y: 110 };
  });
  archivedRow.forEach((status, index) => {
    statusPositions[status.id] = { x: firstX + index * 310, y: 230 };
  });

  return { startPosition, statusPositions };
}
