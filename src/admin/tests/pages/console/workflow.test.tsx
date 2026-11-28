import { describe, it, expect, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import {
  cloneDefaultWorkflowSettings,
  EMPTY_WORKFLOW_LAYOUT,
  type WorkflowSettings,
} from '@shared/workflow';
import { fireEvent, renderWithProviders, screen, userEvent, waitFor, within } from '../../utils';
import { Workflow } from '../../../pages/console/Workflow';
import { WorkflowEditor } from '../../../components/workflow/WorkflowEditor';
import { server } from '../../mocks/server';
import { mockSettingsServer } from './settingsServer';
import { mockWorkflowServer } from './workflowServer';

// Clicks go through fireEvent: user-event's mousedown has no `view` in jsdom, which the
// diagram's drag handler cannot process.
function getNode(container: HTMLElement, statusId: string): HTMLElement {
  const node = container.querySelector<HTMLElement>(`.react-flow__node[data-id="${statusId}"]`);
  if (!node) throw new Error(`Diagram node ${statusId} not rendered`);
  return node;
}

async function findDiagramNode(container: HTMLElement, statusId: string): Promise<HTMLElement> {
  await screen.findByTestId('workflow-diagram-canvas');
  return waitFor(() => getNode(container, statusId));
}

async function optionNames(trigger: HTMLElement, user: ReturnType<typeof userEvent.setup>) {
  await user.click(trigger);
  const listbox = await screen.findByRole('listbox');
  const names = within(listbox)
    .getAllByRole('option')
    .map((option) => option.textContent ?? '');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
  return names;
}

describe('Workflow settings page', () => {
  it('renders the interactive flow diagram and all tabs, and saves a new channel', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    renderWithProviders(<Workflow />);

    expect(await screen.findByTestId('workflow-diagram-canvas')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Diagram' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Statuses' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Priorities' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Channels' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Board Buckets' })).not.toBeInTheDocument();

    // Switch to Channels tab and add a custom channel
    await user.click(screen.getByRole('tab', { name: 'Channels' }));
    expect(await screen.findByText('Email')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /add channel/i }));
    await user.type(screen.getByLabelText('Label'), 'Slack');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('Slack')).toBeInTheDocument();

    // Save changes via the floating save bar
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(api.puts.length).toBe(1);
    });
    const sent = api.puts[0] as { workflow?: { channels?: { id: string; label: string }[] } };
    expect(sent.workflow?.channels?.some((c) => c.id === 'slack' && c.label === 'Slack')).toBe(
      true
    );
  });

  it('provides a reorder handle for each workflow item and disables it for a single item', async () => {
    const user = userEvent.setup();
    const workflow = cloneDefaultWorkflowSettings();
    workflow.channels = workflow.channels.slice(0, 1);
    mockSettingsServer({ workflow });
    mockWorkflowServer(workflow);
    renderWithProviders(<Workflow />);

    const lists = [
      ['Statuses', workflow.statuses],
      ['Priorities', workflow.priorities],
      ['Channels', workflow.channels],
    ] as const;
    for (const [tab, items] of lists) {
      await user.click(await screen.findByRole('tab', { name: tab }));
      const rows = within(screen.getByRole('tabpanel')).getAllByRole('listitem');
      expect(rows).toHaveLength(items.length);
      items.forEach((item, index) => {
        const handle = within(rows[index]!).getByRole('button', { name: `Reorder ${item.label}` });
        if (items.length === 1) expect(handle).toBeDisabled();
        else expect(handle).toBeEnabled();
      });
    }
  });

  it('hides a status from the board with its On board switch and saves it', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    renderWithProviders(<Workflow />);

    await user.click(await screen.findByRole('tab', { name: 'Statuses' }));
    expect(screen.getByText('Counts as')).toBeInTheDocument();
    const openRow = screen
      .getByRole('switch', { name: 'Show In Progress on the board' })
      .closest('li')!;
    expect(within(openRow).getByText('Open')).toBeInTheDocument();
    const closedSwitch = screen.getByRole('switch', { name: 'Show Closed on the board' });
    expect(closedSwitch).toBeChecked();
    await user.click(closedSwitch);
    expect(closedSwitch).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as {
      workflow?: { statuses?: { id: string; hiddenFromBoard?: boolean }[] };
    };
    expect(sent.workflow?.statuses?.find((s) => s.id === 'closed')?.hiddenFromBoard).toBe(true);
    expect(sent.workflow?.statuses?.find((s) => s.id === 'open')?.hiddenFromBoard).toBeUndefined();
  });

  it('hides a status from the Reporter Portal on its own, without touching the board', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    renderWithProviders(<Workflow />);

    await user.click(await screen.findByRole('tab', { name: 'Statuses' }));
    await user.click(
      screen.getByRole('switch', { name: 'Show In Progress in the Reporter Portal' })
    );
    expect(screen.getByRole('switch', { name: 'Show In Progress on the board' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as {
      workflow?: {
        statuses?: { id: string; hiddenFromBoard?: boolean; hiddenFromPortal?: boolean }[];
      };
    };
    const inProgress = sent.workflow?.statuses?.find((s) => s.id === 'in_progress');
    expect(inProgress?.hiddenFromPortal).toBe(true);
    expect(inProgress?.hiddenFromBoard).toBeUndefined();
  });

  it('adds a directed transition from the Diagram tab and saves it', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    renderWithProviders(<Workflow />);

    expect(await screen.findByTestId('workflow-diagram-canvas')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /add transition/i }));
    await user.click(screen.getByLabelText('From Status'));
    await user.click(await screen.findByRole('option', { name: 'Open' }));
    await user.click(screen.getByLabelText('To Status'));
    await user.click(await screen.findByRole('option', { name: 'In Progress' }));
    await user.type(screen.getByLabelText('Label (optional)'), 'Start Work');

    const dialogButtons = screen.getAllByRole('button', { name: /add transition/i });
    await user.click(dialogButtons[dialogButtons.length - 1]!);

    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(api.puts.length).toBe(1);
    });
    const sent = api.puts[0] as {
      workflow?: { transitions?: { from: string; to: string; label?: string }[] };
    };
    expect(
      sent.workflow?.transitions?.some(
        (t) => t.from === 'open' && t.to === 'in_progress' && t.label === 'Start Work'
      )
    ).toBe(true);
  });

  it('auto-saves visual layout changes without showing the unsaved changes save bar', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    const workflowApi = mockWorkflowServer();
    renderWithProviders(<Workflow />);

    expect(await screen.findByTestId('workflow-diagram-canvas')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /auto-arrange/i }));

    await waitFor(() => {
      expect(workflowApi.layoutPuts.length).toBe(1);
    });
    expect(workflowApi.layoutPuts[0]?.statusPositions?.open).toEqual({ x: 260, y: 110 });
    expect(api.puts.length).toBe(0);
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument();
  });
});

describe('Workflow flow diagram', () => {
  it('opens the inspector on keyboard selection and saves arrow-key moves', async () => {
    mockSettingsServer();
    const workflowApi = mockWorkflowServer();
    const { container } = renderWithProviders(<Workflow />);

    const node = await findDiagramNode(container, 'open');
    node.focus();
    fireEvent.keyDown(node, { key: 'Enter' });

    const inspector = await screen.findByRole('region', { name: 'Status inspector' });
    expect(within(inspector).getByText('Initial status')).toBeInTheDocument();

    fireEvent.keyDown(getNode(container, 'open'), { key: 'ArrowRight' });
    fireEvent.keyDown(getNode(container, 'open'), { key: 'ArrowRight' });

    await waitFor(() => {
      expect(workflowApi.layoutPuts.length).toBe(1);
    });
    expect(workflowApi.layoutPuts[0]?.statusPositions).toEqual({ open: { x: 270, y: 110 } });
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument();
  });

  it('keeps an unsaved status in place when another status is moved', async () => {
    const user = userEvent.setup();
    mockSettingsServer();
    const workflowApi = mockWorkflowServer();
    const { container } = renderWithProviders(<Workflow />);
    await findDiagramNode(container, 'open');

    await user.click(screen.getByRole('button', { name: /add status/i }));
    await user.type(screen.getByLabelText('Label'), 'QA');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    const added = await waitFor(() => getNode(container, 'qa'));
    await waitFor(() => expect(workflowApi.layoutPuts.length).toBe(1));
    const placedAt = added.style.transform;

    // Moving a saved status stores its position and makes the page read the layout again,
    // which does not contain the unsaved status.
    const readsBefore = workflowApi.counts.bundleGets;
    const closed = getNode(container, 'closed');
    closed.focus();
    fireEvent.keyDown(closed, { key: 'Enter' });
    fireEvent.keyDown(getNode(container, 'closed'), { key: 'ArrowDown' });
    await waitFor(() => expect(workflowApi.layoutPuts.length).toBe(2));
    await waitFor(() => expect(workflowApi.counts.bundleGets).toBeGreaterThan(readsBefore));
    // Nothing visible changes when the fresh layout arrives, so give it time to be applied.
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(getNode(container, 'qa').style.transform).toBe(placedAt);
  });

  it('closes the inspector with Escape', async () => {
    const user = userEvent.setup();
    mockSettingsServer();
    mockWorkflowServer();
    const { container } = renderWithProviders(<Workflow />);

    fireEvent.click(await findDiagramNode(container, 'in_progress'));
    expect(await screen.findByRole('region', { name: 'Status inspector' })).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Status inspector' })).not.toBeInTheDocument();
    });
  });

  it('lists only valid targets in the Add Transition dialog', async () => {
    const user = userEvent.setup();
    const workflow: WorkflowSettings = cloneDefaultWorkflowSettings();
    workflow.statuses.push({
      id: 'on_hold',
      label: 'On Hold',
      category: 'open',
      color: 'amber',
      icon: 'pause',
      archived: true,
    });
    workflow.transitions.push({ id: 'open_to_in_progress', from: 'open', to: 'in_progress' });
    mockSettingsServer({ workflow });
    mockWorkflowServer(workflow);
    renderWithProviders(<Workflow />);

    await screen.findByTestId('workflow-diagram-canvas');
    await user.click(screen.getByRole('button', { name: /add transition/i }));
    const dialog = await screen.findByRole('dialog');

    const fromOptions = await optionNames(within(dialog).getByLabelText('From Status'), user);
    expect(fromOptions).toEqual([
      'Any status (global)',
      'Open',
      'In Progress',
      'Resolved',
      'Closed',
    ]);

    await user.click(within(dialog).getByLabelText('From Status'));
    await user.click(await screen.findByRole('option', { name: 'Open' }));

    const toOptions = await optionNames(within(dialog).getByLabelText('To Status'), user);
    expect(toOptions).toEqual(['Resolved', 'Closed']);
  });

  it('connects from the status inspector without copying the target name into the label', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    const { container } = renderWithProviders(<Workflow />);

    fireEvent.click(await findDiagramNode(container, 'open'));
    const inspector = await screen.findByRole('region', { name: 'Status inspector' });

    await user.click(within(inspector).getByLabelText('Connect from here'));
    await user.click(await screen.findByRole('option', { name: 'Resolved' }));
    await user.click(within(inspector).getByRole('button', { name: 'Connect' }));

    const transitionInspector = await screen.findByRole('region', {
      name: 'Transition inspector',
    });
    expect(within(transitionInspector).getByText('Open → Resolved')).toBeInTheDocument();
    expect(within(transitionInspector).getByLabelText('Transition Label')).toHaveValue('');

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => {
      expect(api.puts.length).toBe(1);
    });
    const sent = api.puts[0] as {
      workflow?: { transitions?: { from: string; to: string; label?: string }[] };
    };
    const added = sent.workflow?.transitions?.find((t) => t.from === 'open' && t.to === 'resolved');
    expect(added).toBeDefined();
    expect(added?.label).toBeUndefined();
  });
});

function workflowWithUsage(usage: {
  statuses?: Record<string, number>;
  priorities?: Record<string, number>;
}) {
  server.use(
    http.get('/api/settings/workflow/usage', () =>
      HttpResponse.json({
        success: true,
        usage: { statuses: {}, priorities: {}, channels: {}, ...usage },
      })
    )
  );
}

describe('Workflow settings page loading and saving', () => {
  it('offers a retry instead of the default workflow when the workflow cannot be loaded', async () => {
    const user = userEvent.setup();
    mockSettingsServer();
    server.use(
      http.get('/api/settings/workflow', () =>
        HttpResponse.json({ success: false }, { status: 400 })
      )
    );
    renderWithProviders(<Workflow />);

    expect(await screen.findByText(/Couldn.t load the workflow/)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Statuses' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflow-diagram-canvas')).not.toBeInTheDocument();

    mockWorkflowServer();
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByTestId('workflow-diagram-canvas')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn.t load the workflow/)).not.toBeInTheDocument();
  });

  it('clears the unsaved changes bar after saving even when the follow-up read fails', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    const reads = { count: 0 };
    server.use(
      http.get('/api/settings/workflow', () => {
        reads.count += 1;
        if (reads.count > 1) return HttpResponse.json({ success: false }, { status: 400 });
        return HttpResponse.json({
          success: true,
          workflow: cloneDefaultWorkflowSettings(),
          layout: EMPTY_WORKFLOW_LAYOUT,
          projectWorkflows: {},
        });
      })
    );
    renderWithProviders(<Workflow />);

    await user.click(await screen.findByRole('tab', { name: 'Channels' }));
    await user.click(await screen.findByRole('button', { name: /add channel/i }));
    await user.type(screen.getByLabelText('Label'), 'Slack');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(api.puts.length).toBe(1));
    await waitFor(() => expect(reads.count).toBeGreaterThan(1));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
    );
    expect(screen.getByText('Slack')).toBeInTheDocument();
  });
});

describe('Workflow editor saved workflow changes', () => {
  function renderEditor(saved: WorkflowSettings) {
    mockWorkflowServer(saved);
    const props = {
      layout: EMPTY_WORKFLOW_LAYOUT,
      onSave: vi.fn(async (draft: WorkflowSettings) => draft),
      onSaveLayout: vi.fn(),
    };
    const view = renderWithProviders(<WorkflowEditor saved={saved} {...props} />);
    return {
      rerenderWith: (next: WorkflowSettings) =>
        view.rerender(<WorkflowEditor saved={next} {...props} />),
    };
  }

  function renamed(workflow: WorkflowSettings, id: string, label: string): WorkflowSettings {
    return {
      ...workflow,
      statuses: workflow.statuses.map((status) =>
        status.id === id ? { ...status, label } : status
      ),
    };
  }

  it('takes a newer saved workflow without showing the save bar when the draft has no edits', async () => {
    const user = userEvent.setup();
    const saved = cloneDefaultWorkflowSettings();
    const { rerenderWith } = renderEditor(saved);
    await user.click(await screen.findByRole('tab', { name: 'Statuses' }));

    rerenderWith(renamed(saved, 'closed', 'Won’t Fix'));

    expect(await screen.findByText('Won’t Fix')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument();
  });

  it('keeps unsaved edits when a newer saved workflow arrives', async () => {
    const user = userEvent.setup();
    const saved = cloneDefaultWorkflowSettings();
    const { rerenderWith } = renderEditor(saved);
    await user.click(await screen.findByRole('tab', { name: 'Statuses' }));
    await user.click(screen.getByRole('switch', { name: 'Show Closed on the board' }));

    rerenderWith(renamed(saved, 'open', 'Backlog'));

    expect(screen.getByRole('switch', { name: 'Show Closed on the board' })).not.toBeChecked();
    expect(screen.queryByText('Backlog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });

  it('does not count a saved workflow that differs only in key order as a change', async () => {
    const user = userEvent.setup();
    const saved = cloneDefaultWorkflowSettings();
    const { rerenderWith } = renderEditor(saved);
    await user.click(await screen.findByRole('tab', { name: 'Statuses' }));
    await user.click(screen.getByRole('switch', { name: 'Show Closed on the board' }));
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();

    // The same content as the edited draft, with every object's keys in another order.
    const { statuses, transitions, ...rest } = saved;
    rerenderWith({
      transitions,
      statuses: statuses.map((status) => {
        const { id, ...others } = status;
        return status.id === 'closed'
          ? ({ hiddenFromBoard: true, ...others, id } as typeof status)
          : ({ ...others, id } as typeof status);
      }),
      ...rest,
    });

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
    );
  });
});

describe('Workflow editor archiving', () => {
  it('moves the default priority to the first active one when it is archived', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    renderWithProviders(<Workflow />);

    await user.click(await screen.findByRole('tab', { name: 'Priorities' }));
    await user.click(screen.getByRole('button', { name: 'Archive Medium' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as { workflow?: WorkflowSettings };
    expect(sent.workflow?.priorities.find((p) => p.id === 'medium')?.archived).toBe(true);
    expect(sent.workflow?.defaultPriorityId).toBe('highest');
  });

  it('reassigns the default priority when a used priority is archived from the delete dialog', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    workflowWithUsage({ priorities: { medium: 4 } });
    renderWithProviders(<Workflow />);

    await user.click(await screen.findByRole('tab', { name: 'Priorities' }));
    await user.click(screen.getByRole('button', { name: 'Delete Medium' }));
    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as { workflow?: WorkflowSettings };
    expect(sent.workflow?.priorities.find((p) => p.id === 'medium')?.archived).toBe(true);
    expect(sent.workflow?.defaultPriorityId).toBe('highest');
  });

  it('reassigns the initial status when a used status is archived from the delete dialog', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockWorkflowServer();
    workflowWithUsage({ statuses: { open: 3 } });
    renderWithProviders(<Workflow />);

    await user.click(await screen.findByRole('tab', { name: 'Statuses' }));
    await user.click(screen.getByRole('button', { name: 'Delete Open' }));
    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as { workflow?: WorkflowSettings };
    expect(sent.workflow?.statuses.find((s) => s.id === 'open')?.archived).toBe(true);
    expect(sent.workflow?.initialStatusId).toBe('in_progress');
  });
});
