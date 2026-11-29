import { isWorkflowColor, type WorkflowColor } from './item-primitives';

export interface ChannelItem {
  id: string;
  label: string;
  color: WorkflowColor;
  archived?: boolean;
}

export interface ChannelSettings {
  channels: ChannelItem[];
}

export interface ChannelUsageCounts {
  channels: Record<string, number>;
}

const DEFAULT_CHANNELS: ChannelItem[] = [
  { id: 'email', label: 'Email', color: 'sky' },
  { id: 'chat', label: 'Chat', color: 'indigo' },
  { id: 'phone', label: 'Phone', color: 'emerald' },
  { id: 'qa', label: 'QA', color: 'amber' },
  { id: 'other', label: 'Other', color: 'slate' },
];

export const DEFAULT_CHANNEL_SETTINGS: ChannelSettings = {
  channels: DEFAULT_CHANNELS,
};

export function cloneDefaultChannelSettings(): ChannelSettings {
  return {
    channels: DEFAULT_CHANNELS.map((item) => ({ ...item })),
  };
}

export function normalizeChannelSettings(raw: unknown): ChannelSettings {
  const defaults = cloneDefaultChannelSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const input = raw as Partial<ChannelSettings>;

  const channels: ChannelItem[] = Array.isArray(input.channels)
    ? input.channels
        .filter((item): item is ChannelItem => Boolean(item && typeof item.id === 'string'))
        .map((item) => ({
          id: item.id,
          label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id,
          color: isWorkflowColor(item.color) ? item.color : 'slate',
          ...(item.archived ? { archived: true } : {}),
        }))
    : defaults.channels;

  return { channels };
}

export function getVisibleChannels(settings: ChannelSettings): ChannelItem[] {
  return settings.channels.filter((item) => !item.archived);
}

/**
 * Merges a base (global) channel config with per-project overrides into a combined view
 * for cross-project pages.
 */
export function mergeChannels(
  base: ChannelSettings,
  overrides: readonly ChannelSettings[]
): ChannelSettings {
  if (overrides.length === 0) return base;

  const channels = new Map<string, ChannelItem>(base.channels.map((c) => [c.id, { ...c }]));
  for (const override of overrides) {
    for (const channel of override.channels) {
      const existing = channels.get(channel.id);
      if (!existing) channels.set(channel.id, { ...channel });
      else if (existing.archived && !channel.archived) {
        channels.set(channel.id, { ...existing, archived: undefined });
      }
    }
  }

  return { channels: [...channels.values()] };
}
