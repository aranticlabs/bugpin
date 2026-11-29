import { Position, getSmoothStepPath } from '@xyflow/react';
import type { Rect } from './workflowGraph';

// Distance a path travels straight out of a handle before its first turn.
export const HANDLE_OFFSET = 20;
export const CORNER_RADIUS = 10;

// Distance a detour keeps from the border of a node. A handle sticks out of the border by
// half its size, so this is where a path leaving a handle makes its first turn.
const NODE_CLEARANCE = HANDLE_OFFSET + 6;
// Lane widths tried in turn: nodes that sit close together only leave room for a narrow one.
const DETOUR_CLEARANCES = [NODE_CLEARANCE, 14, 8];
// Extra length a route may take to save one corner.
const BEND_COST = 40;

export type LabelPlacement = 'above' | 'below' | 'left' | 'right';

export interface RoutePoint {
  x: number;
  y: number;
}

/** Point where an edge attaches to a handle and the side of the node that handle is on */
export interface RouteEnd extends RoutePoint {
  position: Position;
}

export interface EdgeRoute {
  path: string;
  labelX: number;
  labelY: number;
  labelPlacement: LabelPlacement;
}

// Clockwise, so the opposite of a direction is two steps further.
const STEPS: readonly RoutePoint[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

const STEP_INDEX: Record<Position, number> = {
  [Position.Top]: 0,
  [Position.Right]: 1,
  [Position.Bottom]: 2,
  [Position.Left]: 3,
};

function inflate(rect: Rect, by: number): Rect {
  return {
    x: rect.x - by,
    y: rect.y - by,
    width: rect.width + by * 2,
    height: rect.height + by * 2,
  };
}

/** Whether a horizontal or vertical segment runs through the inside of a rectangle */
function segmentHitsRect(a: RoutePoint, b: RoutePoint, rect: Rect): boolean {
  return (
    Math.max(a.x, b.x) > rect.x &&
    Math.min(a.x, b.x) < rect.x + rect.width &&
    Math.max(a.y, b.y) > rect.y &&
    Math.min(a.y, b.y) < rect.y + rect.height
  );
}

function crossesAny(points: readonly RoutePoint[], rects: readonly Rect[]): boolean {
  for (let i = 1; i < points.length; i += 1) {
    if (rects.some((rect) => segmentHitsRect(points[i - 1]!, points[i]!, rect))) return true;
  }
  return false;
}

/** Every coordinate pair of a path made of M, L and Q commands, which traces its corners */
export function pathVertices(path: string): RoutePoint[] {
  const numbers = path.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
  const points: RoutePoint[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    points.push({ x: numbers[i]!, y: numbers[i + 1]! });
  }
  return points;
}

// Grid coordinates are compared for equality, so sub-pixel noise is rounded away first.
function snap(value: number): number {
  return Math.round(value * 100) / 100;
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values.map(snap))].sort((a, b) => a - b);
}

function dropStraightPoints(points: readonly RoutePoint[]): RoutePoint[] {
  return points.filter((point, index) => {
    const prev = points[index - 1];
    const next = points[index + 1];
    if (!prev || !next) return true;
    if (prev.x === point.x && prev.y === point.y) return false;
    const straight =
      (prev.x === point.x && point.x === next.x) || (prev.y === point.y && point.y === next.y);
    return !straight;
  });
}

/** Smallest-first queue of route states, ordered by the cost they were pushed with */
class CostQueue {
  private readonly items: { state: number; cost: number }[] = [];

  get size(): number {
    return this.items.length;
  }

  push(state: number, cost: number): void {
    const items = this.items;
    let index = items.length;
    items.push({ state, cost });
    while (index > 0) {
      const above = (index - 1) >> 1;
      if (items[above]!.cost <= items[index]!.cost) break;
      [items[above], items[index]] = [items[index]!, items[above]!];
      index = above;
    }
  }

  pop(): { state: number; cost: number } {
    const items = this.items;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < items.length && items[left]!.cost < items[smallest]!.cost) smallest = left;
        if (right < items.length && items[right]!.cost < items[smallest]!.cost) smallest = right;
        if (smallest === index) break;
        [items[smallest], items[index]] = [items[index]!, items[smallest]!];
        index = smallest;
      }
    }
    return top;
  }
}

/**
 * Shortest right-angled route between two handles that stays `clearance` away from the
 * given nodes. Candidate corners lie on a grid spanned by the two handle exits and the
 * lanes around each node; fewer corners win over a slightly shorter route. Returns null
 * when the nodes sit too close together to leave a free lane of that width.
 */
export function routeAroundNodes(
  source: RouteEnd,
  target: RouteEnd,
  nodes: readonly Rect[],
  clearance = NODE_CLEARANCE
): RoutePoint[] | null {
  const sourceStep = STEP_INDEX[source.position];
  const targetStep = STEP_INDEX[target.position];
  const from = { x: snap(source.x), y: snap(source.y) };
  const to = { x: snap(target.x), y: snap(target.y) };
  const start = {
    x: snap(from.x + STEPS[sourceStep]!.x * HANDLE_OFFSET),
    y: snap(from.y + STEPS[sourceStep]!.y * HANDLE_OFFSET),
  };
  const end = {
    x: snap(to.x + STEPS[targetStep]!.x * HANDLE_OFFSET),
    y: snap(to.y + STEPS[targetStep]!.y * HANDLE_OFFSET),
  };

  const blocked = nodes.map((node) => inflate(node, clearance - 2));
  const xs = uniqueSorted([
    start.x,
    end.x,
    ...nodes.flatMap((node) => [node.x - clearance, node.x + node.width + clearance]),
  ]);
  const ys = uniqueSorted([
    start.y,
    end.y,
    ...nodes.flatMap((node) => [node.y - clearance, node.y + node.height + clearance]),
  ]);

  const endCol = xs.indexOf(end.x);
  const endRow = ys.indexOf(end.y);
  // A state is a grid point plus the direction it was entered in, which is what makes
  // corners countable.
  const stateOf = (col: number, row: number, step: number) => (row * xs.length + col) * 4 + step;
  const stateCount = xs.length * ys.length * 4;
  const cost = new Array<number>(stateCount).fill(Infinity);
  const parent = new Array<number>(stateCount).fill(-1);
  // Among equally good detours the one below the nodes wins, like the loops of backward edges.
  const upperLimit = Math.min(from.y, to.y);
  // The last stretch runs from the exit point into the handle, against its direction.
  const arrival = (targetStep + 2) % 4;

  // States are explored in order of their cost so far plus the straight distance that is
  // still left, which steers the search toward the target without changing its result.
  const remaining = (col: number, row: number) =>
    Math.abs(xs[col]! - end.x) + Math.abs(ys[row]! - end.y);
  const queue = new CostQueue();
  const startCol = xs.indexOf(start.x);
  const startRow = ys.indexOf(start.y);
  const first = stateOf(startCol, startRow, sourceStep);
  cost[first] = 0;
  queue.push(first, remaining(startCol, startRow));
  let best = -1;
  let bestCost = Infinity;

  while (queue.size > 0) {
    const current = queue.pop();
    if (current.cost >= bestCost) break;

    const step = current.state % 4;
    const cell = (current.state - step) / 4;
    const col = cell % xs.length;
    const row = (cell - col) / xs.length;
    const reached = cost[current.state]!;
    // A cheaper way to this state was found after it was queued.
    if (current.cost > reached + remaining(col, row)) continue;

    if (col === endCol && row === endRow && step !== targetStep) {
      const total = reached + (step === arrival ? 0 : BEND_COST);
      if (total < bestCost) {
        bestCost = total;
        best = current.state;
      }
    }

    for (let next = 0; next < 4; next += 1) {
      if (next === (step + 2) % 4) continue;
      const nextCol = col + STEPS[next]!.x;
      const nextRow = row + STEPS[next]!.y;
      if (nextCol < 0 || nextCol >= xs.length || nextRow < 0 || nextRow >= ys.length) continue;
      const a = { x: xs[col]!, y: ys[row]! };
      const b = { x: xs[nextCol]!, y: ys[nextRow]! };
      if (blocked.some((rect) => segmentHitsRect(a, b, rect))) continue;
      const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const above = a.y === b.y && a.y < upperLimit ? length * 0.001 : 0;
      const total = reached + length + above + (next === step ? 0 : BEND_COST);
      const nextState = stateOf(nextCol, nextRow, next);
      if (total < cost[nextState]!) {
        cost[nextState] = total;
        parent[nextState] = current.state;
        queue.push(nextState, total + remaining(nextCol, nextRow));
      }
    }
  }

  if (best < 0) return null;
  const corners: RoutePoint[] = [];
  for (let state = best; state >= 0; state = parent[state]!) {
    const cell = (state - (state % 4)) / 4;
    const col = cell % xs.length;
    corners.unshift({ x: xs[col]!, y: ys[(cell - col) / xs.length]! });
  }
  return dropStraightPoints([from, ...corners, to]);
}

/**
 * Nodes that can get in the way of a route between two handles: all nodes inside the area
 * the route may use. A detour runs around the outside of the nodes it meets, so the area
 * grows with every node it takes in until no further node reaches into it.
 */
export function nodesInReach(source: RouteEnd, target: RouteEnd, nodes: readonly Rect[]): Rect[] {
  const reach = NODE_CLEARANCE * 2;
  let minX = Math.min(source.x, target.x) - reach;
  let maxX = Math.max(source.x, target.x) + reach;
  let minY = Math.min(source.y, target.y) - reach;
  let maxY = Math.max(source.y, target.y) + reach;
  const included = new Set<Rect>();
  for (let grown = true; grown;) {
    grown = false;
    for (const node of nodes) {
      if (included.has(node)) continue;
      const inside =
        node.x < maxX && node.x + node.width > minX && node.y < maxY && node.y + node.height > minY;
      if (!inside) continue;
      included.add(node);
      grown = true;
      minX = Math.min(minX, node.x - reach);
      maxX = Math.max(maxX, node.x + node.width + reach);
      minY = Math.min(minY, node.y - reach);
      maxY = Math.max(maxY, node.y + node.height + reach);
    }
  }
  return nodes.filter((node) => included.has(node));
}

function roundedPath(points: readonly RoutePoint[]): string {
  let path = `M${points[0]!.x} ${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]!;
    const corner = points[i]!;
    const next = points[i + 1]!;
    const before = Math.abs(corner.x - prev.x) + Math.abs(corner.y - prev.y);
    const after = Math.abs(next.x - corner.x) + Math.abs(next.y - corner.y);
    const radius = Math.min(CORNER_RADIUS, before / 2, after / 2);
    const enterX = corner.x + Math.sign(prev.x - corner.x) * radius;
    const enterY = corner.y + Math.sign(prev.y - corner.y) * radius;
    const leaveX = corner.x + Math.sign(next.x - corner.x) * radius;
    const leaveY = corner.y + Math.sign(next.y - corner.y) * radius;
    path += `L${enterX} ${enterY}Q${corner.x} ${corner.y} ${leaveX} ${leaveY}`;
  }
  const last = points[points.length - 1]!;
  return `${path}L${last.x} ${last.y}`;
}

/** Labels of a detour sit at the middle of its longest stretch, on the side away from the nodes */
function detourLabel(
  points: readonly RoutePoint[],
  source: RouteEnd,
  target: RouteEnd
): Omit<EdgeRoute, 'path'> {
  let from = points[0]!;
  let to = points[1]!;
  let longest = -1;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (length > longest) {
      longest = length;
      from = a;
      to = b;
    }
  }
  const labelX = (from.x + to.x) / 2;
  const labelY = (from.y + to.y) / 2;
  if (from.y === to.y) {
    const below = labelY > Math.max(source.y, target.y);
    return { labelX, labelY, labelPlacement: below ? 'below' : 'above' };
  }
  const left = labelX < Math.min(source.x, target.x);
  return { labelX, labelY, labelPlacement: left ? 'left' : 'right' };
}

/**
 * Path and label anchor of an edge between two handles. The stepped default path is kept
 * whenever it stays clear of every node. It runs through one when the handles face away
 * from each other, for example right to right in one row, or when another node sits in
 * between; such edges are routed around the nodes instead.
 */
export function getEdgeRoute(
  source: RouteEnd,
  target: RouteEnd,
  nodes: readonly Rect[]
): EdgeRoute {
  const [path, centerX, centerY] = getSmoothStepPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: source.position,
    targetX: target.x,
    targetY: target.y,
    targetPosition: target.position,
    borderRadius: CORNER_RADIUS,
    offset: HANDLE_OFFSET,
  });

  const obstacles = nodesInReach(source, target, nodes);
  if (obstacles.length > 0 && crossesAny(pathVertices(path), obstacles)) {
    for (const clearance of DETOUR_CLEARANCES) {
      const detour = routeAroundNodes(source, target, obstacles, clearance);
      if (detour) return { path: roundedPath(detour), ...detourLabel(detour, source, target) };
    }
  }

  // The label sits beside the line on its outer side. A loop that leaves and enters on
  // the same side reports a corner as its center, so the label is anchored to the middle
  // of the loop's outer run instead.
  if (source.position === Position.Bottom && target.position === Position.Bottom) {
    return {
      path,
      labelX: (source.x + target.x) / 2,
      labelY: Math.max(source.y, target.y) + HANDLE_OFFSET,
      labelPlacement: 'below',
    };
  }
  if (source.position === Position.Top && target.position === Position.Top) {
    return {
      path,
      labelX: (source.x + target.x) / 2,
      labelY: Math.min(source.y, target.y) - HANDLE_OFFSET,
      labelPlacement: 'above',
    };
  }
  if (source.position === Position.Right && target.position === Position.Right) {
    return {
      path,
      labelX: Math.max(source.x, target.x) + HANDLE_OFFSET,
      labelY: (source.y + target.y) / 2,
      labelPlacement: 'right',
    };
  }
  if (source.position === Position.Left && target.position === Position.Left) {
    return {
      path,
      labelX: Math.min(source.x, target.x) - HANDLE_OFFSET,
      labelY: (source.y + target.y) / 2,
      labelPlacement: 'left',
    };
  }
  const vertical = source.position === Position.Bottom || source.position === Position.Top;
  return { path, labelX: centerX, labelY: centerY, labelPlacement: vertical ? 'right' : 'above' };
}
