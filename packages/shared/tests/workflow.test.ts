import { describe, expect, it } from 'bun:test';
import {
  analyzeWorkflowHealth,
  canTransitionStatus,
  cloneDefaultWorkflowSettings,
  findTransition,
  getNextSteps,
  normalizeWorkflowSettings,
} from '../src/workflow';

describe('default workflow', () => {
  const workflow = cloneDefaultWorkflowSettings();

  it('offers the next step from every status and closing from anywhere', () => {
    const steps = Object.fromEntries(
      workflow.statuses.map((status) => [
        status.id,
        getNextSteps(workflow, status.id).map(
          (step) => `${step.name ?? 'Move'} → ${step.status.id}`
        ),
      ])
    );
    expect(steps).toEqual({
      open: ['Start work → in_progress', 'Move → closed'],
      in_progress: ['Resolve → resolved', 'Move → closed'],
      resolved: ['Close → closed'],
      closed: ['Reopen → open'],
    });
  });

  it('has no warnings and allows only its own steps', () => {
    expect(analyzeWorkflowHealth(workflow)).toEqual({
      unreachableStatusIds: [],
      deadEndStatusIds: [],
    });
    expect(canTransitionStatus(workflow, 'open', 'resolved')).toBe(false);
  });

  it('is what an installation without a saved workflow gets', () => {
    expect(normalizeWorkflowSettings(undefined)).toEqual(workflow);
    expect(normalizeWorkflowSettings(workflow)).toEqual(workflow);
  });
});

describe('steps with transitions from any status', () => {
  const workflow = {
    ...cloneDefaultWorkflowSettings(),
    transitions: [
      { id: 'any_to_closed', from: 'any', to: 'closed', label: 'From any' },
      { id: 'any_to_open', from: 'any', to: 'open' },
      { id: 'open_to_closed', from: 'open', to: 'closed', label: 'Reject', requiresReason: true },
    ],
  };

  it('prefers the exact transition over the one from any status', () => {
    expect(findTransition(workflow, 'open', 'closed')?.id).toBe('open_to_closed');
    expect(findTransition(workflow, 'resolved', 'closed')?.id).toBe('any_to_closed');
    expect(getNextSteps(workflow, 'open').map((step) => step.transition.id)).toEqual([
      'open_to_closed',
    ]);
  });

  it('keeps the first match of each kind and orders steps by the winning transitions', () => {
    const mixed = {
      ...workflow,
      transitions: [
        { id: 'fallback', from: 'any', to: 'closed' },
        { id: 'resolve', from: 'any', to: 'resolved' },
        { id: 'close', from: 'open', to: 'closed', label: ' Reject ', requiresReason: true },
        { id: 'another_close', from: 'open', to: 'closed' },
        { id: 'another_resolve', from: 'any', to: 'resolved' },
        { id: 'last_fallback', from: 'any', to: 'closed' },
      ],
    };

    const steps = getNextSteps(mixed, 'open');
    expect(steps.map((step) => step.transition.id)).toEqual(['resolve', 'close']);
    expect(steps[1].name).toBe('Reject');
    for (const step of steps) {
      expect(findTransition(mixed, 'open', step.status.id)).toBe(step.transition);
    }
  });

  it('skips self moves, unrelated sources and missing targets', () => {
    const invalid = {
      ...workflow,
      transitions: [
        { id: 'self', from: 'open', to: 'open' },
        { id: 'global_self', from: 'any', to: 'open' },
        { id: 'unrelated', from: 'resolved', to: 'closed' },
        { id: 'missing', from: 'open', to: 'removed' },
      ],
    };
    expect(getNextSteps(invalid, 'open')).toEqual([]);
  });

  it('gives transitions with a generated or missing label no name', () => {
    expect(getNextSteps(workflow, 'resolved').map((step) => step.name)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('leaves out archived statuses', () => {
    const archived = {
      ...workflow,
      statuses: workflow.statuses.map((status) =>
        status.id === 'closed' ? { ...status, archived: true } : status
      ),
    };
    expect(getNextSteps(archived, 'open')).toEqual([]);
  });

  it('keeps the reason setting when it is on', () => {
    const normalized = normalizeWorkflowSettings(workflow);
    expect(normalized.transitions.map((transition) => transition.requiresReason)).toEqual([
      undefined,
      undefined,
      true,
    ]);
  });
});
