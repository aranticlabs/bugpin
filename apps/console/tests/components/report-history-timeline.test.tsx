import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReportHistoryTimeline } from '../../src/components/report/ReportHistoryTimeline';
import { workflowKeys, type WorkflowBundle } from '../../src/hooks/useWorkflow';
import { formatDateTime } from '../../src/lib/format';
import type { ReportHistoryEntry } from '@shared/types';
import { EMPTY_WORKFLOW_LAYOUT, cloneDefaultWorkflowSettings } from '@shared/workflow';

function entry(overrides: Partial<ReportHistoryEntry>): ReportHistoryEntry {
  return {
    id: overrides.action ?? 'entry',
    reportId: 'report-1',
    userName: 'Anna Staff',
    action: 'created',
    createdAt: '2026-11-01T10:00:00Z',
    ...overrides,
  };
}

describe('ReportHistoryTimeline', () => {
  it('shows the same local date and tooltip for each entry, including invalid dates', () => {
    const entries = [
      entry({ id: 'utc', createdAt: '2026-03-08T06:59:00Z' }),
      entry({ id: 'offset', createdAt: '2026-03-08T03:01:00-04:00' }),
      entry({ id: 'invalid', createdAt: 'not a date' }),
    ];
    const { container } = render(<ReportHistoryTimeline entries={entries} isLoading={false} />);

    const timestamps = Array.from(container.querySelectorAll('p[title]'));
    const expected = entries.map((item) => formatDateTime(item.createdAt)).reverse();
    expect(timestamps.map((item) => item.textContent)).toEqual(expected);
    expect(timestamps.map((item) => item.getAttribute('title'))).toEqual(expected);
  });

  it.each<[Partial<ReportHistoryEntry>, string]>([
    [
      { action: 'owner_assigned', newValue: 'rptr_jane', newDisplay: 'jane@example.com' },
      'Anna Staff assigned reporter jane@example.com',
    ],
    [{ action: 'owner_assigned', newValue: 'rptr_jane' }, 'Anna Staff assigned reporter rptr_jane'],
    [
      { action: 'owner_removed', oldValue: 'rptr_jane', oldDisplay: 'jane@example.com' },
      'Anna Staff removed reporter jane@example.com',
    ],
    [{ action: 'owner_removed', oldValue: 'rptr_jane' }, 'Anna Staff removed reporter rptr_jane'],
    [
      { action: 'claimable_set', newValue: 'contact@example.com' },
      'Anna Staff made this report claimable by contact@example.com',
    ],
    [{ action: 'message_hidden' }, 'Anna Staff hid a message from the reporter'],
    [
      { action: 'message_unhidden', userName: undefined },
      'System unhid a message for the reporter',
    ],
  ])('describes %o', (overrides, text) => {
    render(<ReportHistoryTimeline entries={[entry(overrides)]} isLoading={false} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows the workflow step and the reason of a status change', () => {
    const change = entry({
      action: 'status_changed',
      oldValue: 'resolved',
      newValue: 'open',
      details: { transitionId: 'resolved_to_open', label: 'Reopen', reason: 'Still broken' },
    });
    const unnamed = entry({
      id: 'unnamed',
      action: 'status_changed',
      oldValue: 'open',
      newValue: 'closed',
      details: { transitionId: 'open_to_closed' },
    });
    render(<ReportHistoryTimeline entries={[change, unnamed]} isLoading={false} />);
    expect(screen.getByText('Anna Staff used "Reopen": Resolved → Open')).toBeInTheDocument();
    expect(screen.getByText('Reason: Still broken')).toBeInTheDocument();
    expect(screen.getByText('Anna Staff changed status from Open to Closed')).toBeInTheDocument();
  });

  it("names statuses the way the report's own project workflow does", () => {
    const custom = cloneDefaultWorkflowSettings();
    custom.statuses = custom.statuses.map((status) =>
      status.id === 'open' ? { ...status, label: 'Submitted' } : status
    );
    const client = new QueryClient();
    client.setQueryData<WorkflowBundle>(workflowKeys.all, {
      workflow: cloneDefaultWorkflowSettings(),
      layout: EMPTY_WORKFLOW_LAYOUT,
      projectWorkflows: { 'project-1': custom },
    });
    const change = entry({
      action: 'status_changed',
      oldValue: 'in_progress',
      newValue: 'open',
    });
    render(
      <QueryClientProvider client={client}>
        <ReportHistoryTimeline entries={[change]} isLoading={false} projectId="project-1" />
      </QueryClientProvider>
    );
    expect(screen.getByText(/Submitted/)).toBeInTheDocument();
  });
});
