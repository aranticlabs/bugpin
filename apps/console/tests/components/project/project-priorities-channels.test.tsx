import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { defaultCategorySettings } from '@shared/categories';
import { DEFAULT_CHANNEL_SETTINGS, type ChannelSettings } from '@shared/channels';
import { DEFAULT_PRIORITY_SETTINGS, type PrioritySettings } from '@shared/priorities';
import { server } from '../../mocks/server';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';
import { ProjectPrioritiesChannels } from '../../../src/components/project/ProjectPrioritiesChannels';

function mockProjectPrioritiesChannels({
  customPriorities = false,
  customChannels = false,
}: {
  customPriorities?: boolean;
  customChannels?: boolean;
} = {}) {
  const calls = {
    priorityPuts: [] as PrioritySettings[],
    priorityDeletes: 0,
    channelPuts: [] as ChannelSettings[],
    channelDeletes: 0,
  };
  let isCustomPriorities = customPriorities;
  let isCustomChannels = customChannels;
  let priorities: PrioritySettings = DEFAULT_PRIORITY_SETTINGS;
  let channels: ChannelSettings = DEFAULT_CHANNEL_SETTINGS;

  server.use(
    http.get('/api/v2/projects/prj_1/priorities', () =>
      HttpResponse.json({
        success: true,
        priorities,
        isCustom: isCustomPriorities,
        globalPriorities: DEFAULT_PRIORITY_SETTINGS,
      })
    ),
    http.put('/api/v2/projects/prj_1/priorities', async ({ request }) => {
      priorities = (await request.json()) as PrioritySettings;
      calls.priorityPuts.push(priorities);
      isCustomPriorities = true;
      return HttpResponse.json({ success: true, priorities, isCustom: isCustomPriorities });
    }),
    http.delete('/api/v2/projects/prj_1/priorities', () => {
      calls.priorityDeletes += 1;
      isCustomPriorities = false;
      priorities = DEFAULT_PRIORITY_SETTINGS;
      return HttpResponse.json({ success: true, priorities, isCustom: isCustomPriorities });
    }),
    http.get('/api/v2/settings/priorities/usage', () =>
      HttpResponse.json({ success: true, usage: { priorities: {} } })
    ),
    http.get('/api/v2/projects/prj_1/categories', () =>
      HttpResponse.json({ categories: defaultCategorySettings(), lockedIds: [], isCustom: false })
    ),
    http.get('/api/v2/projects/prj_1/channels', () =>
      HttpResponse.json({
        success: true,
        channels,
        isCustom: isCustomChannels,
        globalChannels: DEFAULT_CHANNEL_SETTINGS,
      })
    ),
    http.put('/api/v2/projects/prj_1/channels', async ({ request }) => {
      channels = (await request.json()) as ChannelSettings;
      calls.channelPuts.push(channels);
      isCustomChannels = true;
      return HttpResponse.json({ success: true, channels, isCustom: isCustomChannels });
    }),
    http.delete('/api/v2/projects/prj_1/channels', () => {
      calls.channelDeletes += 1;
      isCustomChannels = false;
      channels = DEFAULT_CHANNEL_SETTINGS;
      return HttpResponse.json({ success: true, channels, isCustom: isCustomChannels });
    }),
    http.get('/api/v2/settings/channels/usage', () =>
      HttpResponse.json({ success: true, usage: { channels: {} } })
    )
  );

  return calls;
}

describe('Project priorities and channels tab', () => {
  it('customizes priorities independently of channels', async () => {
    const user = userEvent.setup();
    const calls = mockProjectPrioritiesChannels();
    renderWithProviders(<ProjectPrioritiesChannels projectId="prj_1" />);

    expect(await screen.findByText(/Inherits the global priorities/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /custom priorities/i }));

    await waitFor(() => expect(calls.priorityPuts).toHaveLength(1));
    expect(calls.channelPuts).toHaveLength(0);
    expect(await screen.findByRole('button', { name: /reset to defaults/i })).toBeInTheDocument();

    // Channels tab still inherits global channels and links directly to the global Channels tab
    await user.click(screen.getByRole('tab', { name: 'Channels' }));
    expect(await screen.findByText(/Inherits the global channels/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /custom channels/i })).not.toBeChecked();
    expect(screen.getByRole('link', { name: /^report settings$/i })).toHaveAttribute(
      'href',
      '/settings/priorities-channels?tab=channels'
    );
  });

  it('preserves unsaved priority edits when switching to the Channels tab and back', async () => {
    const user = userEvent.setup();
    mockProjectPrioritiesChannels({ customPriorities: true, customChannels: true });
    renderWithProviders(<ProjectPrioritiesChannels projectId="prj_1" />);

    await user.click(await screen.findByRole('button', { name: /add priority/i }));
    await user.type(screen.getByLabelText('Label'), 'Blocker');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText('Blocker')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Channels' }));
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Priorities' }));
    expect(screen.getByText('Blocker')).toBeInTheDocument();
  });

  it('asks for confirmation before reverting custom channels to global', async () => {
    const user = userEvent.setup();
    const calls = mockProjectPrioritiesChannels({ customChannels: true });
    renderWithProviders(<ProjectPrioritiesChannels projectId="prj_1" />);

    await user.click(await screen.findByRole('tab', { name: 'Channels' }));
    await user.click(await screen.findByRole('switch', { name: /custom channels/i }));
    expect(await screen.findByText('Use the global channels again?')).toBeInTheDocument();
    expect(calls.channelDeletes).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Use global channels' }));
    await waitFor(() => expect(calls.channelDeletes).toBe(1));
    expect(await screen.findByText(/Inherits the global channels/)).toBeInTheDocument();
  });
});
