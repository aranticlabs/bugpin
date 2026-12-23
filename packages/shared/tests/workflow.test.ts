import { describe, expect, it } from 'bun:test';
import {
  analyzeWorkflowHealth,
  canTransitionStatus,
  cloneDefaultWorkflowSettings,
  computeDefaultWorkflowLayout,
  findTransition,
  getNextSteps,
  normalizeWorkflowSettings,
} from '../src/workflow';

describe('default workflow', () => {
  const workflow = cloneDefaultWorkflowSettings();

  it('offers named steps from every status', () => {
    const steps = Object.fromEntries(
      workflow.statuses.map((status) => [
        status.id,
        getNextSteps(workflow, status.id).map((step) => `${step.name} → ${step.status.id}`),
      ])
    );
    expect(steps).toEqual({
      open: ['Start work → in_progress', 'Resolve → resolved', 'Close → closed'],
      in_progress: ['Stop work → open', 'Resolve → resolved'],
      resolved: ['Close → closed', 'Reopen → open'],
      closed: ['Reopen → open'],
    });
  });

  it('has no warnings and allows only its own steps', () => {
    expect(analyzeWorkflowHealth(workflow)).toEqual({
      unreachableStatusIds: [],
      deadEndStatusIds: [],
    });
    expect(canTransitionStatus(workflow, 'in_progress', 'closed')).toBe(false);
  });

  it('is what an installation without a saved workflow gets', () => {
    expect(normalizeWorkflowSettings(undefined)).toEqual(workflow);
    expect(normalizeWorkflowSettings(workflow)).toEqual(workflow);
  });

  it('keeps the default statuses in place when others are added', () => {
    const before = computeDefaultWorkflowLayout(workflow.statuses).statusPositions;
    const after = computeDefaultWorkflowLayout([
      ...workflow.statuses,
      { id: 'qa', label: 'QA', category: 'open', color: 'violet', icon: 'eye' },
    ]).statusPositions;
    expect(after).toEqual({ ...before, qa: { x: 1190, y: 110 } });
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
