import { useCallback, useContext, useMemo } from 'react';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import {
  DEFAULT_CHANNEL_SETTINGS,
  getVisibleChannels,
  mergeChannels,
  type ChannelItem,
  type ChannelSettings,
} from '@shared/channels';
import { api } from '../api/client';

const fallbackQueryClient = new QueryClient();

export const channelsKeys = {
  all: ['settings', 'channels'] as const,
  usage: (projectId?: string) => ['settings', 'channels', 'usage', projectId ?? 'global'] as const,
  project: (projectId: string) => ['project-channels', projectId] as const,
};

export interface ChannelsBundle {
  channels: ChannelSettings;
  projectChannels: Record<string, ChannelSettings>;
}

const DEFAULT_BUNDLE: ChannelsBundle = {
  channels: DEFAULT_CHANNEL_SETTINGS,
  projectChannels: {},
};

export interface UseChannelsResult {
  /** The project's channel settings, or all configs combined when no single project is in scope */
  channels: ChannelSettings;
  isLoading: boolean;
  channelById: Map<string, ChannelItem>;
  visibleChannels: ChannelItem[];
  /** The channel settings a specific project follows */
  channelsForProject: (projectId: string | null | undefined) => ChannelSettings;
}

export function useChannelsBundle(): {
  bundle: ChannelsBundle;
  isLoading: boolean;
  loadFailed: boolean;
  refetch: () => void;
} {
  const contextClient = useContext(QueryClientContext);
  const query = useQuery(
    {
      queryKey: channelsKeys.all,
      queryFn: async () => {
        const data = (await api.get('/settings/channels')).data as Partial<ChannelsBundle>;
        return {
          channels: data.channels ?? DEFAULT_CHANNEL_SETTINGS,
          projectChannels: data.projectChannels ?? {},
        } satisfies ChannelsBundle;
      },
      enabled: Boolean(contextClient),
      staleTime: 60_000,
    },
    contextClient ?? fallbackQueryClient
  );
  return {
    bundle: query.data ?? DEFAULT_BUNDLE,
    isLoading: query.isLoading,
    loadFailed: query.isError && query.data === undefined,
    refetch: () => void query.refetch(),
  };
}

export function useChannels(projectId?: string | null): UseChannelsResult {
  const { bundle, isLoading } = useChannelsBundle();

  const channelsForProject = useCallback(
    (id: string | null | undefined) =>
      (id ? bundle.projectChannels[id] : undefined) ?? bundle.channels,
    [bundle]
  );

  const channels = useMemo(
    () =>
      projectId
        ? channelsForProject(projectId)
        : mergeChannels(bundle.channels, Object.values(bundle.projectChannels)),
    [bundle, projectId, channelsForProject]
  );

  return useMemo(() => {
    const channelById = new Map(channels.channels.map((c) => [c.id, c]));
    return {
      channels,
      isLoading,
      channelById,
      visibleChannels: getVisibleChannels(channels),
      channelsForProject,
    };
  }, [channels, isLoading, channelsForProject]);
}
