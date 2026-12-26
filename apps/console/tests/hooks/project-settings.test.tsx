import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_CHANNEL_SETTINGS } from '@shared/channels';
import { DEFAULT_PRIORITY_SETTINGS } from '@shared/priorities';
import { DEFAULT_WORKFLOW_SETTINGS, EMPTY_WORKFLOW_LAYOUT } from '@shared/workflow';
import { channelsKeys, useChannels } from '../../src/hooks/useChannels';
import { prioritiesKeys, usePriorities } from '../../src/hooks/usePriorities';
import { useWorkflow, workflowKeys } from '../../src/hooks/useWorkflow';
import { createTestQueryClient } from '../utils';

it('only reads all project settings when switching to a cross-project view', () => {
  const client = createTestQueryClient();
  // Track full scans while allowing direct reads by project ID.
  const enumerate = vi.fn(Reflect.ownKeys);
  const overrides = <T,>(custom: T) => new Proxy({ custom }, { ownKeys: enumerate });

  const workflow = {
    statuses: [{ ...DEFAULT_WORKFLOW_SETTINGS.statuses[0], id: 'triage', label: 'Triage' }],
    initialStatusId: 'triage',
    transitions: [],
  };
  const priorities = {
    priorities: [{ ...DEFAULT_PRIORITY_SETTINGS.priorities[0], id: 'urgent', label: 'Urgent' }],
    defaultPriorityId: 'urgent',
  };
  const channels = {
    channels: [{ ...DEFAULT_CHANNEL_SETTINGS.channels[0], id: 'forum', label: 'Forum' }],
  };
  client.setQueryData(workflowKeys.all, {
    workflow: DEFAULT_WORKFLOW_SETTINGS,
    layout: EMPTY_WORKFLOW_LAYOUT,
    projectWorkflows: overrides(workflow),
  });
  client.setQueryData(prioritiesKeys.all, {
    priorities: DEFAULT_PRIORITY_SETTINGS,
    projectPriorities: overrides(priorities),
  });
  client.setQueryData(channelsKeys.all, {
    channels: DEFAULT_CHANNEL_SETTINGS,
    projectChannels: overrides(channels),
  });

  const { result, rerender } = renderHook(
    (projectId: string | null) => ({
      workflow: useWorkflow(projectId),
      priorities: usePriorities(projectId),
      channels: useChannels(projectId),
    }),
    {
      initialProps: 'custom' as string | null,
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );

  expect(result.current.workflow.workflow).toBe(workflow);
  expect(result.current.priorities.priorities).toBe(priorities);
  expect(result.current.channels.channels).toBe(channels);
  expect(result.current.workflow.openStatusIds).toEqual(['triage']);

  rerender('inherited');
  expect(result.current.workflow.workflow).toBe(DEFAULT_WORKFLOW_SETTINGS);
  expect(result.current.priorities.priorities).toBe(DEFAULT_PRIORITY_SETTINGS);
  expect(result.current.channels.channels).toBe(DEFAULT_CHANNEL_SETTINGS);
  expect(result.current.workflow.openStatusIds).not.toContain('triage');
  expect(enumerate).not.toHaveBeenCalled();

  rerender(null);
  const { visibleStatuses, openStatusIds } = result.current.workflow;
  expect(visibleStatuses.map((s) => s.id)).toEqual(expect.arrayContaining(['open', 'triage']));
  expect(openStatusIds).toEqual(expect.arrayContaining(['open', 'triage']));
  expect(result.current.priorities.visiblePriorities.map((p) => p.id)).toEqual(
    expect.arrayContaining(['medium', 'urgent'])
  );
  expect(result.current.channels.visibleChannels.map((c) => c.id)).toEqual(
    expect.arrayContaining(['email', 'forum'])
  );

  enumerate.mockClear();
  rerender('custom');
  expect(result.current.workflow.workflow).toBe(workflow);
  expect(result.current.priorities.priorities).toBe(priorities);
  expect(result.current.channels.channels).toBe(channels);
  expect(enumerate).not.toHaveBeenCalled();
});
