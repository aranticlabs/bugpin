import { describe, it, expect } from 'vitest';
import {
  cloneDefaultWorkflowSettings,
  normalizeWorkflowSettings,
  type WorkflowSettings,
} from '@shared/workflow';
import {
  buildTransition,
  canBeInitialStatus,
  deleteStatus,
  dropOrphanedPositions,
  findFreePosition,
  getTransitionTargetOptions,
  handlesForSides,
  keepDraftPositions,
  pickCreateHandles,
  pickTransitionHandles,
  reconnectTransition,
  setGlobalTransition,
  setInitialStatus,
  setTransitionRequiresReason,
  setTransitionSides,
  sidesFromHandles,
  toggleStatusArchived,
} from '../../src/components/workflow/workflowGraph';

function workflowWith(changes: Partial<WorkflowSettings> = {}): WorkflowSettings {
  return { ...cloneDefaultWorkflowSettings(), ...changes };
}

describe('pickTransitionHandles', () => {
  it('connects facing sides along the dominant axis', () => {
    expect(pickTransitionHandles({ x: 0, y: 0 }, { x: 200, y: 20 })).toEqual({
      sourceHandle: 'right-s',
      targetHandle: 'left-t',
    });
    expect(pickTransitionHandles({ x: 0, y: 0 }, { x: 10, y: 200 })).toEqual({
      sourceHandle: 'bottom-s',
      targetHandle: 'top-t',
    });
  });

  it('loops backward edges around the outside', () => {
    expect(pickTransitionHandles({ x: 400, y: 0 }, { x: 0, y: 0 })).toEqual({
      sourceHandle: 'bottom-s',
      targetHandle: 'bottom-t',
    });
    expect(pickTransitionHandles({ x: 0, y: 400 }, { x: 0, y: 0 })).toEqual({
      sourceHandle: 'right-s',
      targetHandle: 'right-t',
    });
  });
});

describe('pickCreateHandles', () => {
  it('enters the initial status on the side that faces the start node', () => {
    expect(pickCreateHandles({ x: 0, y: 0 }, { x: 200, y: 20 })).toEqual({
      sourceHandle: 'right',
      targetHandle: 'left-t',
    });
    expect(pickCreateHandles({ x: 0, y: 0 }, { x: 10, y: 200 })).toEqual({
      sourceHandle: 'bottom',
      targetHandle: 'top-t',
    });
    expect(pickCreateHandles({ x: 200, y: 20 }, { x: 0, y: 0 })).toEqual({
      sourceHandle: 'left',
      targetHandle: 'right-t',
    });
    expect(pickCreateHandles({ x: 10, y: 200 }, { x: 0, y: 0 })).toEqual({
      sourceHandle: 'top',
      targetHandle: 'bottom-t',
    });
  });
});

describe('connection sides', () => {
  it('reads the sides from the handles a connection was dragged between', () => {
    expect(sidesFromHandles('bottom-s', 'top-s')).toEqual({
      sourceSide: 'bottom',
      targetSide: 'top',
    });
    expect(sidesFromHandles('right', 'left-t')).toEqual({
      sourceSide: 'right',
      targetSide: 'left',
    });
    expect(sidesFromHandles('bottom-s', null)).toBeUndefined();
    expect(sidesFromHandles('center', 'top-t')).toBeUndefined();
  });

  it('attaches an edge to the chosen sides and leaves unset sides to automatic routing', () => {
    expect(handlesForSides({ sourceSide: 'right', targetSide: 'right' })).toEqual({
      sourceHandle: 'right-s',
      targetHandle: 'right-t',
    });
    expect(handlesForSides({ sourceSide: 'right' })).toBeUndefined();
    expect(handlesForSides(undefined)).toBeUndefined();
  });

  it('only uses sides of the start node that have a dot', () => {
    const options = { fromStart: true };
    expect(handlesForSides({ sourceSide: 'bottom', targetSide: 'bottom' }, options)).toEqual({
      sourceHandle: 'bottom',
      targetHandle: 'bottom-t',
    });
    expect(handlesForSides({ sourceSide: 'top', targetSide: 'left' }, options)).toEqual({
      sourceHandle: 'top',
      targetHandle: 'left-t',
    });
  });

  it('stores the sides on a new transition and moves an existing one', () => {
    const workflow = workflowWith({ transitions: [] });
    const sides = { sourceSide: 'bottom', targetSide: 'top' } as const;
    const transition = buildTransition(workflow, 'open', 'resolved', undefined, sides);
    expect(transition).toEqual({ id: 'open_to_resolved', from: 'open', to: 'resolved', ...sides });

    const moved = setTransitionSides({ ...workflow, transitions: [transition!] }, transition!.id, {
      sourceSide: 'right',
      targetSide: 'right',
    });
    expect(moved.transitions[0]).toMatchObject({ sourceSide: 'right', targetSide: 'right' });
  });

  it('moves a transition to other statuses and keeps its label', () => {
    const workflow = workflowWith({
      transitions: [
        { id: 'open_to_in_progress', from: 'open', to: 'in_progress', label: 'Start work' },
        { id: 'open_to_closed', from: 'open', to: 'closed' },
      ],
    });
    const sides = { sourceSide: 'right', targetSide: 'top' } as const;

    const retargeted = reconnectTransition(
      workflow,
      'open_to_in_progress',
      'open',
      'resolved',
      sides
    );
    expect(retargeted?.transitionId).toBe('open_to_resolved');
    expect(retargeted?.workflow.transitions).toEqual([
      { id: 'open_to_resolved', from: 'open', to: 'resolved', label: 'Start work', ...sides },
      { id: 'open_to_closed', from: 'open', to: 'closed' },
    ]);

    const sameStatuses = reconnectTransition(
      workflow,
      'open_to_in_progress',
      'open',
      'in_progress',
      sides
    );
    expect(sameStatuses?.transitionId).toBe('open_to_in_progress');
    expect(sameStatuses?.workflow.transitions[0]).toMatchObject({ label: 'Start work', ...sides });
  });

  it('refuses to move a transition onto an existing pair, itself or an archived status', () => {
    const workflow = toggleStatusArchived(
      workflowWith({
        transitions: [
          { id: 'open_to_in_progress', from: 'open', to: 'in_progress' },
          { id: 'open_to_closed', from: 'open', to: 'closed' },
        ],
      }),
      'resolved'
    );
    const sides = { sourceSide: 'right', targetSide: 'left' } as const;
    expect(
      reconnectTransition(workflow, 'open_to_in_progress', 'open', 'closed', sides)
    ).toBeNull();
    expect(reconnectTransition(workflow, 'open_to_in_progress', 'open', 'open', sides)).toBeNull();
    expect(
      reconnectTransition(workflow, 'open_to_in_progress', 'open', 'resolved', sides)
    ).toBeNull();
    expect(reconnectTransition(workflow, 'missing', 'open', 'closed', sides)).toBeNull();
  });

  it('binds the start edge sides to the initial status they were chosen for', () => {
    const sides = { sourceSide: 'bottom', targetSide: 'bottom' } as const;
    const dragged = setInitialStatus(workflowWith(), 'in_progress', sides);
    expect(dragged.initialStatusId).toBe('in_progress');
    expect(dragged.startEdge).toEqual({ statusId: 'in_progress', ...sides });

    const picked = setInitialStatus(dragged, 'open');
    expect(picked.initialStatusId).toBe('open');
    expect(picked).not.toHaveProperty('startEdge');
  });

  it('keeps sides through normalization only as a complete, valid pair', () => {
    const normalized = normalizeWorkflowSettings({
      ...workflowWith(),
      startEdge: { statusId: 'resolved', sourceSide: 'right', targetSide: 'top' },
      transitions: [
        { id: 'a', from: 'open', to: 'resolved', sourceSide: 'bottom', targetSide: 'top' },
        { id: 'b', from: 'open', to: 'closed', sourceSide: 'bottom' },
        { id: 'c', from: 'open', to: 'in_progress', sourceSide: 'bottom', targetSide: 'middle' },
      ],
    });
    expect(normalized.transitions).toEqual([
      { id: 'a', from: 'open', to: 'resolved', sourceSide: 'bottom', targetSide: 'top' },
      { id: 'b', from: 'open', to: 'closed' },
      { id: 'c', from: 'open', to: 'in_progress' },
    ]);
    // The stored start edge belongs to a status that is not the initial one.
    expect(normalized).not.toHaveProperty('startEdge');
  });
});

describe('connection rules', () => {
  it('does not start a transition at an archived or unknown status', () => {
    const workflow = toggleStatusArchived(workflowWith({ transitions: [] }), 'resolved');
    expect(buildTransition(workflow, 'resolved', 'closed')).toBeNull();
    expect(buildTransition(workflow, 'missing', 'closed')).toBeNull();
    expect(buildTransition(workflow, 'any', 'closed')).not.toBeNull();

    const withTransition = { ...workflow, transitions: [{ id: 'a', from: 'open', to: 'closed' }] };
    const sides = { sourceSide: 'right', targetSide: 'left' } as const;
    expect(reconnectTransition(withTransition, 'a', 'resolved', 'closed', sides)).toBeNull();
  });

  it('only lets an active, unarchived status be the initial one', () => {
    const [open, , resolved, closed] = workflowWith().statuses;
    expect(canBeInitialStatus(open!)).toBe(true);
    expect(canBeInitialStatus(resolved!)).toBe(false);
    expect(canBeInitialStatus(closed!)).toBe(false);
    expect(canBeInitialStatus({ ...open!, archived: true })).toBe(false);
  });
});

describe('dropOrphanedPositions', () => {
  it('drops positions of statuses that are in neither the draft nor the saved workflow', () => {
    const saved = workflowWith();
    const draft = {
      ...saved,
      statuses: [
        ...saved.statuses.filter((status) => status.id !== 'closed'),
        { ...saved.statuses[0]!, id: 'qa', label: 'QA' },
      ],
    };
    const layout = {
      startPosition: { x: 1, y: 2 },
      statusPositions: {
        open: { x: 0, y: 0 },
        closed: { x: 10, y: 10 },
        qa: { x: 20, y: 20 },
        gone: { x: 30, y: 30 },
      },
    };
    expect(dropOrphanedPositions(layout, draft, saved)).toEqual({
      startPosition: { x: 1, y: 2 },
      statusPositions: { open: { x: 0, y: 0 }, closed: { x: 10, y: 10 }, qa: { x: 20, y: 20 } },
    });
  });

  it('returns the same layout when nothing is orphaned', () => {
    const saved = workflowWith();
    const layout = { statusPositions: { open: { x: 0, y: 0 } } };
    expect(dropOrphanedPositions(layout, saved, saved)).toBe(layout);
  });
});

describe('keepDraftPositions', () => {
  const saved = workflowWith();

  it('keeps the local position of a status that only exists in the draft', () => {
    const local = {
      statusPositions: {
        open: { x: 0, y: 0 },
        closed: { x: 900, y: 100 },
        qa: { x: 400, y: -200 },
      },
    };
    const server = {
      startPosition: { x: -20, y: 116 },
      statusPositions: { closed: { x: 900, y: 160 } },
    };
    expect(keepDraftPositions(server, local, saved)).toEqual({
      startPosition: { x: -20, y: 116 },
      statusPositions: { closed: { x: 900, y: 160 }, qa: { x: 400, y: -200 } },
    });
  });

  it('follows the server for saved statuses and returns its layout untouched without drafts', () => {
    const local = { statusPositions: { open: { x: 5, y: 5 } } };
    const server = { statusPositions: { closed: { x: 900, y: 160 } } };
    expect(keepDraftPositions(server, local, saved)).toBe(server);
  });
});

describe('findFreePosition', () => {
  it('uses the center when it is free and moves aside when it is taken', () => {
    const size = { width: 100, height: 40 };
    expect(findFreePosition({ x: 50, y: 20 }, [], size)).toEqual({ x: 0, y: 0 });
    const taken = findFreePosition({ x: 50, y: 20 }, [{ x: 0, y: 0, ...size }], size);
    expect(taken).not.toEqual({ x: 0, y: 0 });
  });
});

describe('transition edits', () => {
  it('excludes self, archived statuses, and existing pairs from targets', () => {
    const workflow = workflowWith({ transitions: [] });
    workflow.statuses[3] = { ...workflow.statuses[3]!, archived: true };
    workflow.transitions.push({ id: 'open_to_resolved', from: 'open', to: 'resolved' });
    expect(getTransitionTargetOptions(workflow, 'open').map((s) => s.id)).toEqual(['in_progress']);
    expect(buildTransition(workflow, 'open', 'open')).toBeNull();
    expect(buildTransition(workflow, 'open', 'resolved')).toBeNull();
    expect(buildTransition(workflow, 'open', 'in_progress')).toEqual({
      id: 'open_to_in_progress',
      from: 'open',
      to: 'in_progress',
    });
  });

  it('keeps the reason setting when a transition is moved, and drops it when turned off', () => {
    const workflow = setTransitionRequiresReason(workflowWith(), 'resolved_to_closed', true);
    const moved = reconnectTransition(workflow, 'resolved_to_closed', 'in_progress', 'closed', {
      sourceSide: 'bottom',
      targetSide: 'top',
    });
    const transition = moved?.workflow.transitions.find((t) => t.id === moved.transitionId);
    expect(transition).toMatchObject({ from: 'in_progress', label: 'Close', requiresReason: true });
    const off = setTransitionRequiresReason(workflow, 'resolved_to_closed', false);
    expect(normalizeWorkflowSettings(off)).toEqual(cloneDefaultWorkflowSettings());
  });

  it('creates global transitions without a label', () => {
    const workflow = workflowWith({ transitions: [] });
    const next = setGlobalTransition(workflow, 'closed', true);
    expect(next.transitions).toEqual([{ id: 'any_to_closed', from: 'any', to: 'closed' }]);
  });
});

describe('status edits', () => {
  it('deletes a status with its transitions and moves the initial status', () => {
    const next = deleteStatus(workflowWith(), 'open');
    expect(next.statuses.map((s) => s.id)).not.toContain('open');
    expect(next.initialStatusId).toBe('in_progress');
    expect(next.transitions.some((t) => t.from === 'open' || t.to === 'open')).toBe(false);
  });

  it('keeps the last status', () => {
    const workflow = workflowWith();
    workflow.statuses = workflow.statuses.slice(0, 1);
    expect(deleteStatus(workflow, 'open')).toBe(workflow);
  });

  it('moves the initial status away from an archived status and restores it again', () => {
    const archived = toggleStatusArchived(workflowWith(), 'open');
    expect(archived.statuses.find((s) => s.id === 'open')?.archived).toBe(true);
    expect(archived.initialStatusId).toBe('in_progress');
    const restored = toggleStatusArchived(archived, 'open');
    expect(restored.statuses.find((s) => s.id === 'open')?.archived).toBeUndefined();
  });
});
