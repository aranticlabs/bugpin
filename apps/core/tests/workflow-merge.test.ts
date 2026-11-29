import { describe, expect, it } from 'bun:test';
import {
  ANY_TRANSITION_SOURCE,
  cloneDefaultWorkflowSettings,
  getBoardStatuses,
  getPortalStatuses,
  mergeWorkflows,
  slugifyWorkflowId,
  statusIdsByCategory,
} from '../../../packages/shared/src/workflow';

describe('workflow helpers', () => {
  it('never generates the ID that stands for any status in transitions', () => {
    expect(slugifyWorkflowId('Any', [])).not.toBe(ANY_TRANSITION_SOURCE);
  });

  it('lists only the statuses a workflow has under each category', () => {
    const workflow = cloneDefaultWorkflowSettings();
    workflow.statuses = workflow.statuses.map((status) =>
      status.id === 'resolved' ? { ...status, category: 'closed' as const } : status
    );
    expect(statusIdsByCategory(workflow)).toEqual({
      open: ['open', 'in_progress'],
      resolved: [],
      closed: ['resolved', 'closed'],
    });
  });
});

describe('mergeWorkflows', () => {
  it('keeps a status on the board while any workflow shows it', () => {
    const global = cloneDefaultWorkflowSettings();
    global.statuses = global.statuses.map((status) =>
      status.id === 'closed' ? { ...status, hiddenFromBoard: true } : status
    );
    const custom = cloneDefaultWorkflowSettings();

    const merged = mergeWorkflows(global, [custom]);
    expect(getBoardStatuses(merged).map((status) => status.id)).toContain('closed');
  });

  it('hides a status from the board when every workflow hides it', () => {
    const hide = (workflow: ReturnType<typeof cloneDefaultWorkflowSettings>) => ({
      ...workflow,
      statuses: workflow.statuses.map((status) =>
        status.id === 'closed' ? { ...status, hiddenFromBoard: true } : status
      ),
    });
    const merged = mergeWorkflows(hide(cloneDefaultWorkflowSettings()), [
      hide(cloneDefaultWorkflowSettings()),
    ]);
    expect(getBoardStatuses(merged).map((status) => status.id)).not.toContain('closed');
  });

  it('takes the board setting of a project that brings back a globally archived status', () => {
    const global = cloneDefaultWorkflowSettings();
    global.statuses = global.statuses.map((status) =>
      status.id === 'closed' ? { ...status, archived: true } : status
    );
    const custom = cloneDefaultWorkflowSettings();
    custom.statuses = custom.statuses.map((status) =>
      status.id === 'closed' ? { ...status, hiddenFromBoard: true } : status
    );

    const merged = mergeWorkflows(global, [custom]);
    const closed = merged.statuses.find((status) => status.id === 'closed');
    expect(closed?.archived).toBeUndefined();
    expect(closed?.hiddenFromBoard).toBe(true);
  });

  it('keeps portal visibility separate from board visibility', () => {
    const global = cloneDefaultWorkflowSettings();
    global.statuses = global.statuses.map((status) =>
      status.id === 'in_progress' ? { ...status, hiddenFromPortal: true } : status
    );
    const merged = mergeWorkflows(global, [
      {
        ...cloneDefaultWorkflowSettings(),
        statuses: global.statuses.map((status) => ({ ...status })),
      },
    ]);
    expect(getPortalStatuses(merged).map((status) => status.id)).not.toContain('in_progress');
    expect(getBoardStatuses(merged).map((status) => status.id)).toContain('in_progress');
  });
});
