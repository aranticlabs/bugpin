export const WORKFLOW_COLORS = [
  'slate',
  'sky',
  'blue',
  'indigo',
  'violet',
  'emerald',
  'green',
  'amber',
  'orange',
  'red',
  'rose',
  'pink',
] as const;

export type WorkflowColor = (typeof WORKFLOW_COLORS)[number];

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

export const WORKFLOW_PRIORITY_ICONS = [
  'triangle-alert',
  'signal-full',
  'signal-high',
  'signal-medium',
  'signal-low',
  'flame',
  'arrow-up',
  'minus',
  'arrow-down',
] as const;

export type WorkflowPriorityIcon = (typeof WORKFLOW_PRIORITY_ICONS)[number];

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
  /** Optional display label shown on the diagram edge */
  label?: string;
}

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
  /** Legacy embedded layout coordinate; new writes store coordinates in WorkflowLayout */
  position?: WorkflowPosition;
}

export interface WorkflowPriority {
  id: string;
  label: string;
  color: WorkflowColor;
  icon: WorkflowPriorityIcon;
  archived?: boolean;
}

export interface WorkflowChannel {
  id: string;
  label: string;
  color: WorkflowColor;
  archived?: boolean;
}

export interface WorkflowSettings {
  statuses: WorkflowStatus[];
  priorities: WorkflowPriority[];
  channels: WorkflowChannel[];
  initialStatusId: string;
  defaultPriorityId: string;
  /** Legacy embedded layout coordinate; new writes store coordinates in WorkflowLayout */
  startPosition?: WorkflowPosition;
  /** The diagram picks the sides of the start edge when unset */
  startEdge?: WorkflowStartEdge;
  transitions: WorkflowTransition[];
}

export interface WorkflowUsageCounts {
  statuses: Record<string, number>;
  priorities: Record<string, number>;
  channels: Record<string, number>;
}

export interface WorkflowHealthReport {
  unreachableStatusIds: string[];
  deadEndStatusIds: string[];
}

export const WORKFLOW_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;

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

export const DEFAULT_WORKFLOW_PRIORITIES: WorkflowPriority[] = [
  { id: 'highest', label: 'Highest', color: 'red', icon: 'triangle-alert' },
  { id: 'high', label: 'High', color: 'orange', icon: 'signal-full' },
  { id: 'medium', label: 'Medium', color: 'amber', icon: 'signal-high' },
  { id: 'low', label: 'Low', color: 'slate', icon: 'signal-medium' },
  { id: 'lowest', label: 'Lowest', color: 'slate', icon: 'signal-low' },
];

const DEFAULT_WORKFLOW_CHANNELS: WorkflowChannel[] = [
  { id: 'email', label: 'Email', color: 'sky' },
  { id: 'chat', label: 'Chat', color: 'indigo' },
  { id: 'phone', label: 'Phone', color: 'emerald' },
  { id: 'qa', label: 'QA', color: 'amber' },
  { id: 'other', label: 'Other', color: 'slate' },
];

const DEFAULT_WORKFLOW_TRANSITIONS: WorkflowTransition[] = DEFAULT_WORKFLOW_STATUSES.map(
  (status) => ({
    id: `any_to_${status.id}`,
    from: ANY_TRANSITION_SOURCE,
    to: status.id,
    label: 'From any',
  })
);

export const DEFAULT_WORKFLOW_SETTINGS: WorkflowSettings = {
  statuses: DEFAULT_WORKFLOW_STATUSES,
  priorities: DEFAULT_WORKFLOW_PRIORITIES,
  channels: DEFAULT_WORKFLOW_CHANNELS,
  initialStatusId: 'open',
  defaultPriorityId: 'medium',
  transitions: DEFAULT_WORKFLOW_TRANSITIONS,
};

export const EMPTY_WORKFLOW_LAYOUT: WorkflowLayout = {
  statusPositions: {},
};

function isWorkflowColor(value: unknown): value is WorkflowColor {
  return typeof value === 'string' && (WORKFLOW_COLORS as readonly string[]).includes(value);
}

function isStatusCategory(value: unknown): value is StatusCategory {
  return typeof value === 'string' && (STATUS_CATEGORIES as readonly string[]).includes(value);
}

function isStatusIcon(value: unknown): value is WorkflowStatusIcon {
  return typeof value === 'string' && (WORKFLOW_STATUS_ICONS as readonly string[]).includes(value);
}

function isPriorityIcon(value: unknown): value is WorkflowPriorityIcon {
  return (
    typeof value === 'string' && (WORKFLOW_PRIORITY_ICONS as readonly string[]).includes(value)
  );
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

/** Extracts legacy embedded positions from a WorkflowSettings payload if present */
export function extractLegacyWorkflowLayout(raw: unknown): WorkflowLayout {
  if (!raw || typeof raw !== 'object') return { statusPositions: {} };
  const input = raw as Partial<WorkflowSettings>;
  const startPosition = normalizeWorkflowPosition(input.startPosition);
  const statusPositions: Record<string, WorkflowPosition> = {};
  if (Array.isArray(input.statuses)) {
    for (const status of input.statuses) {
      if (status && typeof status.id === 'string') {
        const pos = normalizeWorkflowPosition(status.position);
        if (pos) statusPositions[status.id] = pos;
      }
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
    priorities: DEFAULT_WORKFLOW_PRIORITIES.map((item) => ({ ...item })),
    channels: DEFAULT_WORKFLOW_CHANNELS.map((item) => ({ ...item })),
    initialStatusId: 'open',
    defaultPriorityId: 'medium',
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
          .map((item) => {
            const position = normalizeWorkflowPosition(item.position);
            return {
              id: item.id,
              label:
                typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id,
              category: isStatusCategory(item.category) ? item.category : 'open',
              color: isWorkflowColor(item.color) ? item.color : 'slate',
              icon: isStatusIcon(item.icon) ? item.icon : 'circle-dot',
              ...(item.archived ? { archived: true } : {}),
              ...(item.hiddenFromBoard ? { hiddenFromBoard: true } : {}),
              ...(item.hiddenFromPortal ? { hiddenFromPortal: true } : {}),
              ...(position ? { position } : {}),
            };
          })
      : defaults.statuses;

  const priorities: WorkflowPriority[] =
    Array.isArray(input.priorities) && input.priorities.length > 0
      ? input.priorities
          .filter((item): item is WorkflowPriority => Boolean(item && typeof item.id === 'string'))
          .map((item) => ({
            id: item.id,
            label:
              typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id,
            color: isWorkflowColor(item.color) ? item.color : 'slate',
            icon: isPriorityIcon(item.icon) ? item.icon : 'signal-medium',
            ...(item.archived ? { archived: true } : {}),
          }))
      : defaults.priorities;

  const channels: WorkflowChannel[] = Array.isArray(input.channels)
    ? input.channels
        .filter((item): item is WorkflowChannel => Boolean(item && typeof item.id === 'string'))
        .map((item) => ({
          id: item.id,
          label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id,
          color: isWorkflowColor(item.color) ? item.color : 'slate',
          ...(item.archived ? { archived: true } : {}),
        }))
    : defaults.channels;

  const validStatusIds = new Set(statuses.map((s) => s.id));
  const initialStatusId =
    typeof input.initialStatusId === 'string' &&
    statuses.some((s) => s.id === input.initialStatusId && !s.archived && s.category === 'open')
      ? input.initialStatusId
      : (statuses.find((s) => !s.archived && s.category === 'open')?.id ??
        statuses.find((s) => !s.archived)?.id ??
        'open');

  const visiblePriorities = priorities.filter((p) => !p.archived);
  const fallbackPriorityId =
    visiblePriorities.find((p) => p.id === 'medium')?.id ??
    visiblePriorities[Math.floor(visiblePriorities.length / 2)]?.id ??
    priorities[0]?.id ??
    'medium';
  const defaultPriorityId =
    typeof input.defaultPriorityId === 'string' &&
    priorities.some((p) => p.id === input.defaultPriorityId && !p.archived)
      ? input.defaultPriorityId
      : fallbackPriorityId;

  const startPosition = normalizeWorkflowPosition(input.startPosition);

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
    priorities,
    channels,
    initialStatusId,
    defaultPriorityId,
    ...(startPosition ? { startPosition } : {}),
    ...(startEdgeSides ? { startEdge: { statusId: initialStatusId, ...startEdgeSides } } : {}),
    transitions,
  };
}

export function slugifyWorkflowId(label: string, existingIds: Iterable<string>): string {
  const used = new Set(existingIds);
  // Transitions use this ID for "from any status", so no item may take it.
  used.add(ANY_TRANSITION_SOURCE);
  const base =
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'item';

  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function getVisibleStatuses(workflow: WorkflowSettings): WorkflowStatus[] {
  return workflow.statuses.filter((item) => !item.archived);
}

export function getVisiblePriorities(workflow: WorkflowSettings): WorkflowPriority[] {
  return workflow.priorities.filter((item) => !item.archived);
}

export function getVisibleChannels(workflow: WorkflowSettings): WorkflowChannel[] {
  return workflow.channels.filter((item) => !item.archived);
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

/** Top 2 visible priorities by order (used for urgent/high-priority dashboard lists) */
export function getUrgentPriorityIds(workflow: WorkflowSettings): string[] {
  const visible = getVisiblePriorities(workflow);
  if (visible.length === 0) return ['highest', 'high'];
  return visible.slice(0, Math.min(2, visible.length)).map((p) => p.id);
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

export function getDefaultPriorityId(workflow: WorkflowSettings): string {
  if (
    workflow.defaultPriorityId &&
    workflow.priorities.some((p) => p.id === workflow.defaultPriorityId && !p.archived)
  ) {
    return workflow.defaultPriorityId;
  }
  const medium = workflow.priorities.find((p) => !p.archived && p.id === 'medium');
  if (medium) return medium.id;
  const visible = getVisiblePriorities(workflow);
  if (visible.length > 0) return visible[Math.floor(visible.length / 2)]!.id;
  return 'medium';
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

export function getAllowedNextStatusIds(workflow: WorkflowSettings, fromStatus: string): string[] {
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
  const priorities = new Map<string, WorkflowPriority>(
    base.priorities.map((p) => [p.id, { ...p }])
  );
  const channels = new Map<string, WorkflowChannel>(base.channels.map((c) => [c.id, { ...c }]));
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
    for (const priority of override.priorities) {
      const existing = priorities.get(priority.id);
      if (!existing) priorities.set(priority.id, { ...priority });
      else if (existing.archived && !priority.archived) {
        priorities.set(priority.id, { ...existing, archived: undefined });
      }
    }
    for (const channel of override.channels) {
      const existing = channels.get(channel.id);
      if (!existing) channels.set(channel.id, { ...channel });
      else if (existing.archived && !channel.archived) {
        channels.set(channel.id, { ...existing, archived: undefined });
      }
    }
    for (const transition of override.transitions) {
      const key = `${transition.from}->${transition.to}`;
      if (!transitions.has(key)) transitions.set(key, { ...transition });
    }
  }

  return {
    statuses: [...statuses.values()],
    priorities: [...priorities.values()],
    channels: [...channels.values()],
    initialStatusId: base.initialStatusId,
    defaultPriorityId: base.defaultPriorityId,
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

/** Computes a neat default layout for New report and all statuses (horizontal on desktop, vertical on narrow screens) */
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
  visible.forEach((status, index) => {
    statusPositions[status.id] = { x: 260 + index * 310, y: 110 };
  });
  archived.forEach((status, index) => {
    statusPositions[status.id] = { x: 260 + index * 310, y: 230 };
  });

  return { startPosition, statusPositions };
}
