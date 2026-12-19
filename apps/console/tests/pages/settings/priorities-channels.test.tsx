import { describe, it, expect, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { cloneDefaultChannelSettings, type ChannelSettings } from '@shared/channels';
import { cloneDefaultPrioritySettings, type PrioritySettings } from '@shared/priorities';
import { renderWithProviders, screen, userEvent, waitFor, within } from '../../utils';
import { PrioritiesChannels } from '../../../src/pages/settings/PrioritiesChannels';
import { PrioritiesEditor } from '../../../src/components/priorities/PrioritiesEditor';
import { ChannelsEditor } from '../../../src/components/channels/ChannelsEditor';
import { server } from '../../mocks/server';
import { mockSettingsServer } from './settingsServer';
import { mockChannelsServer, mockPrioritiesServer } from './workflowServer';

function prioritiesWithUsage(priorities: Record<string, number>) {
  server.use(
    http.get('/api/v2/settings/priorities/usage', () =>
      HttpResponse.json({
        success: true,
        usage: { priorities },
      })
    )
  );
}

describe('Report Settings settings page', () => {
  it('shows priorities and channels on their own page and saves a new channel independently', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    renderWithProviders(<PrioritiesChannels />);

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Priorities', 'Channels', 'Categories']);
    expect(screen.queryByTestId('workflow-diagram-canvas')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Channels' }));
    expect(await screen.findByText('Email')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /add channel/i }));
    await user.type(screen.getByLabelText('Label'), 'Slack');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('Slack')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(api.puts.length).toBe(1);
    });
    const sent = api.puts[0] as { channels?: ChannelSettings; workflow?: unknown };
    expect(sent.workflow).toBeUndefined();
    expect(sent.channels?.channels?.some((c) => c.id === 'slack' && c.label === 'Slack')).toBe(
      true
    );
  });

  it('opens directly on the Channels tab when ?tab=channels is set', async () => {
    mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    renderWithProviders(<PrioritiesChannels />, {
      initialEntries: ['/settings/priorities-channels?tab=channels'],
    });

    const channelsTab = await screen.findByRole('tab', { name: 'Channels' });
    expect(channelsTab).toHaveAttribute('data-state', 'active');
    expect(await screen.findByText('Email')).toBeVisible();
  });

  it('keeps unsaved priority and channel drafts when switching between tabs', async () => {
    const user = userEvent.setup();
    mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    renderWithProviders(<PrioritiesChannels />);

    await user.click(await screen.findByRole('button', { name: /add priority/i }));
    await user.type(screen.getByLabelText('Label'), 'Blocker');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText('Blocker')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();

    // Switch to Channels: save bar stays visible, and a channel edit can be made too
    await user.click(screen.getByRole('tab', { name: 'Channels' }));
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /add channel/i }));
    await user.type(screen.getByLabelText('Label'), 'Slack');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText('Slack')).toBeInTheDocument();

    // Return to Priorities: the unsaved Blocker priority is still there
    await user.click(screen.getByRole('tab', { name: 'Priorities' }));
    expect(screen.getByText('Blocker')).toBeInTheDocument();

    // Return to Channels: the unsaved Slack channel is still there
    await user.click(screen.getByRole('tab', { name: 'Channels' }));
    expect(screen.getByText('Slack')).toBeInTheDocument();
  });

  it('provides a reorder handle for each item and disables it for a single item', async () => {
    const priorities = cloneDefaultPrioritySettings();
    const channels = cloneDefaultChannelSettings();
    channels.channels = channels.channels.slice(0, 1);

    mockPrioritiesServer(priorities);
    mockChannelsServer(channels);

    const prioView = renderWithProviders(
      <PrioritiesEditor saved={priorities} onSave={vi.fn(async (draft) => draft)} />
    );
    const priorityRows = await screen.findAllByRole('listitem');
    expect(priorityRows).toHaveLength(priorities.priorities.length);
    priorities.priorities.forEach((item, index) => {
      expect(
        within(priorityRows[index]!).getByRole('button', { name: `Reorder ${item.label}` })
      ).toBeEnabled();
    });
    prioView.unmount();

    renderWithProviders(<ChannelsEditor saved={channels} onSave={vi.fn(async (draft) => draft)} />);
    const channelRows = await screen.findAllByRole('listitem');
    expect(channelRows).toHaveLength(1);
    expect(
      within(channelRows[0]!).getByRole('button', {
        name: `Reorder ${channels.channels[0]!.label}`,
      })
    ).toBeDisabled();
  });

  it('clears the unsaved changes bar after saving channels even when the follow-up read fails', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    const reads = { count: 0 };
    server.use(
      http.get('/api/v2/settings/channels', () => {
        reads.count += 1;
        if (reads.count > 1) return HttpResponse.json({ success: false }, { status: 400 });
        return HttpResponse.json({
          success: true,
          channels: cloneDefaultChannelSettings(),
          projectChannels: {},
        });
      })
    );
    renderWithProviders(<PrioritiesChannels />);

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

  it('shows a checking state while usage is loading and a fallback error state when it fails', async () => {
    const user = userEvent.setup();
    let releaseUsage!: () => void;
    const pendingUsage = new Promise<void>((resolve) => {
      releaseUsage = resolve;
    });
    mockPrioritiesServer();
    server.use(
      http.get('/api/v2/settings/priorities/usage', async () => {
        await pendingUsage;
        return HttpResponse.json({ success: false }, { status: 400 });
      })
    );
    renderWithProviders(
      <PrioritiesEditor
        saved={cloneDefaultPrioritySettings()}
        onSave={vi.fn(async (draft) => draft)}
      />
    );

    await user.click(await screen.findByRole('button', { name: 'Delete Low' }));
    expect(await screen.findByText(/Checking whether any reports use it/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.queryByText(/No reports use it/i)).not.toBeInTheDocument();

    releaseUsage();
    expect(
      await screen.findByText(/Could not check whether any reports use it/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
    expect(screen.queryByText(/No reports use it/i)).not.toBeInTheDocument();
  });
});

describe('Priorities archiving', () => {
  it('moves the default priority to the first active one when it is archived', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    renderWithProviders(<PrioritiesChannels />);

    await user.click(await screen.findByRole('button', { name: 'Archive Medium' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as { priorities?: PrioritySettings };
    expect(sent.priorities?.priorities.find((p) => p.id === 'medium')?.archived).toBe(true);
    expect(sent.priorities?.defaultPriorityId).toBe('highest');
  });

  it('reassigns the default priority when a used priority is archived from the delete dialog', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    prioritiesWithUsage({ medium: 4 });
    renderWithProviders(<PrioritiesChannels />);

    await user.click(await screen.findByRole('button', { name: 'Delete Medium' }));
    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as { priorities?: PrioritySettings };
    expect(sent.priorities?.priorities.find((p) => p.id === 'medium')?.archived).toBe(true);
    expect(sent.priorities?.defaultPriorityId).toBe('highest');
  });
});

describe('Priorities editor default priority dialog toggle', () => {
  it('sets an existing priority as default from the Edit Priority dialog', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    renderWithProviders(<PrioritiesChannels />);

    await user.click(await screen.findByRole('button', { name: 'Edit High' }));
    const dialog = await screen.findByRole('dialog');
    const toggle = within(dialog).getByRole('switch', { name: 'Default priority' });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeEnabled();

    await user.click(toggle);
    expect(toggle).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as { priorities?: PrioritySettings };
    expect(sent.priorities?.defaultPriorityId).toBe('high');
  });

  it('sets a newly added priority as default from the Add Priority dialog', async () => {
    const user = userEvent.setup();
    const api = mockSettingsServer();
    mockPrioritiesServer();
    mockChannelsServer();
    renderWithProviders(<PrioritiesChannels />);

    await user.click(await screen.findByRole('button', { name: /add priority/i }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Label'), 'Critical');
    await user.click(within(dialog).getByRole('switch', { name: 'Default priority' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(api.puts.length).toBe(1));
    const sent = api.puts[0] as { priorities?: PrioritySettings };
    expect(sent.priorities?.defaultPriorityId).toBe('critical');
    expect(
      sent.priorities?.priorities.some((p) => p.id === 'critical' && p.label === 'Critical')
    ).toBe(true);
  });

  it('shows the toggle as checked and disabled for the current default priority, and unchecked and disabled for archived priorities', async () => {
    const user = userEvent.setup();
    const priorities = cloneDefaultPrioritySettings();
    priorities.priorities = priorities.priorities.map((p) =>
      p.id === 'low' ? { ...p, archived: true } : p
    );
    mockSettingsServer({ priorities });
    mockPrioritiesServer(priorities);
    mockChannelsServer();
    renderWithProviders(<PrioritiesChannels />);

    await user.click(await screen.findByRole('button', { name: 'Edit Medium' }));
    const defaultDialog = await screen.findByRole('dialog');
    const defaultToggle = within(defaultDialog).getByRole('switch', { name: 'Default priority' });
    expect(defaultToggle).toBeChecked();
    expect(defaultToggle).toBeDisabled();
    await user.click(within(defaultDialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Edit Low' }));
    const archivedDialog = await screen.findByRole('dialog');
    const archivedToggle = within(archivedDialog).getByRole('switch', {
      name: 'Default priority',
    });
    expect(archivedToggle).not.toBeChecked();
    expect(archivedToggle).toBeDisabled();
  });
});
