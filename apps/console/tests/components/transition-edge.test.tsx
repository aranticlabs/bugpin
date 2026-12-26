import { act, render } from '@testing-library/react';
import {
  Position,
  ReactFlowProvider,
  useStoreApi,
  type Node,
  type NodeChange,
} from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import { workflowEdgeTypes } from '../../src/components/workflow/TransitionEdge';
import * as routing from '../../src/components/workflow/edgeRouting';
import { nodeRect } from '../../src/components/workflow/workflowGraph';

const Edge = workflowEdgeTypes.transition!;
const obstacle: Node = {
  id: 'middle',
  position: { x: 310, y: 0 },
  width: 150,
  height: 50,
  data: {},
};
const source = { x: 156, y: 25, position: Position.Right };
const target = { x: 614, y: 25, position: Position.Left };

function renderEdge() {
  let store: ReturnType<typeof useStoreApi>;
  function TestEdge({ targetX }: { targetX: number }) {
    store = useStoreApi();
    return (
      <svg>
        <Edge
          id="edge"
          type="transition"
          data={{}}
          source="left"
          target="right"
          sourceX={source.x}
          sourceY={source.y}
          sourcePosition={source.position}
          targetX={targetX}
          targetY={target.y}
          targetPosition={target.position}
        />
      </svg>
    );
  }
  const { container, rerender } = render(<TestEdge targetX={230} />, {
    wrapper: ({ children }) => (
      <ReactFlowProvider defaultNodes={[obstacle]}>{children}</ReactFlowProvider>
    ),
  });
  return {
    path: () => container.querySelector('path')?.getAttribute('d'),
    moveTarget: (targetX: number) => rerender(<TestEdge targetX={targetX} />),
    changeViewport: () => act(() => store.setState({ transform: [15, 20, 1.5] })),
    changeNode: (change: NodeChange) => act(() => store.getState().triggerNodeChanges([change])),
  };
}

describe('TransitionEdge', () => {
  it('skips obstacle scans on viewport updates', () => {
    using scan = vi.spyOn(routing, 'nodesInReach');
    const edge = renderEdge();
    expect(scan).toHaveBeenCalled();
    scan.mockClear();
    edge.changeViewport();
    expect(scan).not.toHaveBeenCalled();
  });

  it('reroutes when an obstacle moves, resizes or comes within reach of a new endpoint', () => {
    const edge = renderEdge();
    expect(edge.path()).toBe(routing.getEdgeRoute(source, { ...target, x: 230 }, []).path);
    edge.moveTarget(target.x);
    const direct = routing.getEdgeRoute(source, target, []).path;
    expect(edge.path()).toBe(routing.getEdgeRoute(source, target, [nodeRect(obstacle)]).path);

    const moved = { ...obstacle, position: { x: 310, y: -100 } };
    edge.changeNode({ type: 'position', id: obstacle.id, position: moved.position });
    expect(edge.path()).toBe(direct);

    const resized = { ...moved, measured: { width: 150, height: 150 } };
    edge.changeNode({ type: 'dimensions', id: obstacle.id, dimensions: resized.measured });
    const detour = routing.getEdgeRoute(source, target, [nodeRect(resized)]).path;
    expect(detour).not.toBe(direct);
    expect(edge.path()).toBe(detour);
  });
});
