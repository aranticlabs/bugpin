import { describe, it, expect } from 'vitest';
import { Position } from '@xyflow/react';
import {
  getEdgeRoute,
  pathVertices,
  routeAroundNodes,
  type RoutePoint,
} from '../../src/components/workflow/edgeRouting';
import type { Rect } from '../../src/components/workflow/workflowGraph';

// Statuses side by side in one row, 150 wide and 50 high, 160 apart.
const LEFT: Rect = { x: 0, y: 0, width: 150, height: 50 };
const RIGHT: Rect = { x: 310, y: 0, width: 150, height: 50 };
const FAR: Rect = { x: 620, y: 0, width: 150, height: 50 };

function runsThrough(points: readonly RoutePoint[], rect: Rect): boolean {
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (
      Math.max(a.x, b.x) > rect.x &&
      Math.min(a.x, b.x) < rect.x + rect.width &&
      Math.max(a.y, b.y) > rect.y &&
      Math.min(a.y, b.y) < rect.y + rect.height
    ) {
      return true;
    }
  }
  return false;
}

describe('pathVertices', () => {
  it('returns every coordinate pair of a stepped path', () => {
    expect(pathVertices('M10 20L 30,20Q 40,20 40,30L40 -5.5')).toEqual([
      { x: 10, y: 20 },
      { x: 30, y: 20 },
      { x: 40, y: 20 },
      { x: 40, y: 30 },
      { x: 40, y: -5.5 },
    ]);
  });
});

describe('routeAroundNodes', () => {
  it('goes around the target to reach a dot on its far side', () => {
    const source = { x: 156, y: 25, position: Position.Right };
    const target = { x: 466, y: 25, position: Position.Right };
    const route = routeAroundNodes(source, target, [LEFT, RIGHT]);
    expect(route).not.toBeNull();
    expect(route![0]).toEqual({ x: 156, y: 25 });
    expect(route![route!.length - 1]).toEqual({ x: 466, y: 25 });
    expect(runsThrough(route!, RIGHT)).toBe(false);
    // The detour passes below the row, like the loops of backward edges.
    expect(Math.max(...route!.map((point) => point.y))).toBeGreaterThan(RIGHT.y + RIGHT.height);
    // The last stretch enters the dot from outside the node.
    expect(route![route!.length - 2]!.x).toBeGreaterThan(466);
  });

  it('returns null when no lane is left between the nodes', () => {
    const boxedIn: Rect[] = [
      { x: 0, y: 0, width: 150, height: 50 },
      { x: 140, y: -200, width: 60, height: 500 },
    ];
    const source = { x: 156, y: 25, position: Position.Right };
    const target = { x: 466, y: 25, position: Position.Right };
    expect(routeAroundNodes(source, target, boxedIn)).toBeNull();
  });
});

describe('routing in tight or crowded spots', () => {
  it('still goes around the target when the two statuses are only 40px apart', () => {
    const near: Rect = { x: 190, y: 0, width: 150, height: 50 };
    const route = getEdgeRoute(
      { x: 156, y: 25, position: Position.Right },
      { x: 346, y: 25, position: Position.Right },
      [LEFT, near]
    );
    expect(runsThrough(pathVertices(route.path), near)).toBe(false);
  });

  it('keeps a detour clear of a status that sits beside the one it goes around', () => {
    // A column of statuses between the two ends pushes the detour further out, onto a
    // status that is not near the straight line between the ends.
    const column: Rect[] = [-60, 0, 60, 115].map((y) => ({ x: 310, y, width: 150, height: 50 }));
    const route = getEdgeRoute(
      { x: 156, y: 25, position: Position.Right },
      { x: 614, y: 25, position: Position.Left },
      [LEFT, ...column, FAR]
    );
    const vertices = pathVertices(route.path);
    for (const status of column) expect(runsThrough(vertices, status)).toBe(false);
  });
});

describe('getEdgeRoute', () => {
  it('keeps the plain stepped path while it stays clear of the nodes', () => {
    const route = getEdgeRoute(
      { x: 156, y: 25, position: Position.Right },
      { x: 304, y: 25, position: Position.Left },
      [LEFT, RIGHT]
    );
    expect(pathVertices(route.path).every((point) => point.y === 25)).toBe(true);
    expect(route.labelPlacement).toBe('above');
  });

  it('detours around a status that sits between the two ends', () => {
    const route = getEdgeRoute(
      { x: 156, y: 25, position: Position.Right },
      { x: 614, y: 25, position: Position.Left },
      [LEFT, RIGHT, FAR]
    );
    expect(runsThrough(pathVertices(route.path), RIGHT)).toBe(false);
    expect(route.labelPlacement).toBe('below');
    expect(route.labelY).toBeGreaterThan(RIGHT.y + RIGHT.height);
  });

  it('anchors the label of a same-side loop to its outer run', () => {
    const route = getEdgeRoute(
      { x: 385, y: 56, position: Position.Bottom },
      { x: 75, y: 56, position: Position.Bottom },
      [LEFT, RIGHT]
    );
    expect(route).toMatchObject({ labelX: 230, labelY: 76, labelPlacement: 'below' });
  });
});
