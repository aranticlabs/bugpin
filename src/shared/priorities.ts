import { isWorkflowColor, type WorkflowColor } from './item-primitives';

export const PRIORITY_ICONS = [
  'triangle-alert',
  'signal-full',
  'signal-high',
  'signal-medium',
  'signal-low',
  'flame',
  'arrow-up',
  'minus',
  'arrow-down',
] as const;

export type PriorityIcon = (typeof PRIORITY_ICONS)[number];

export interface PriorityItem {
  id: string;
  label: string;
  color: WorkflowColor;
  icon: PriorityIcon;
  archived?: boolean;
}

export interface PrioritySettings {
  priorities: PriorityItem[];
  defaultPriorityId: string;
}

export interface PriorityUsageCounts {
  priorities: Record<string, number>;
}

export const DEFAULT_PRIORITIES: PriorityItem[] = [
  { id: 'highest', label: 'Highest', color: 'red', icon: 'triangle-alert' },
  { id: 'high', label: 'High', color: 'orange', icon: 'signal-full' },
  { id: 'medium', label: 'Medium', color: 'amber', icon: 'signal-high' },
  { id: 'low', label: 'Low', color: 'slate', icon: 'signal-medium' },
  { id: 'lowest', label: 'Lowest', color: 'slate', icon: 'signal-low' },
];

export const DEFAULT_PRIORITY_SETTINGS: PrioritySettings = {
  priorities: DEFAULT_PRIORITIES,
  defaultPriorityId: 'medium',
};

function isPriorityIcon(value: unknown): value is PriorityIcon {
  return typeof value === 'string' && (PRIORITY_ICONS as readonly string[]).includes(value);
}

export function cloneDefaultPrioritySettings(): PrioritySettings {
  return {
    priorities: DEFAULT_PRIORITIES.map((item) => ({ ...item })),
    defaultPriorityId: 'medium',
  };
}

export function normalizePrioritySettings(raw: unknown): PrioritySettings {
  const defaults = cloneDefaultPrioritySettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const input = raw as Partial<PrioritySettings>;

  const priorities: PriorityItem[] =
    Array.isArray(input.priorities) && input.priorities.length > 0
      ? input.priorities
          .filter((item): item is PriorityItem => Boolean(item && typeof item.id === 'string'))
          .map((item) => ({
            id: item.id,
            label:
              typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id,
            color: isWorkflowColor(item.color) ? item.color : 'slate',
            icon: isPriorityIcon(item.icon) ? item.icon : 'signal-medium',
            ...(item.archived ? { archived: true } : {}),
          }))
      : defaults.priorities;

  const visiblePriorities = priorities.filter((p) => !p.archived);
  const fallbackPriorityId =
    visiblePriorities.find((p) => p.id === 'medium')?.id ??
    visiblePriorities[Math.floor(visiblePriorities.length / 2)]?.id ??
    priorities[0]?.id ??
    'medium';
  const defaultPriorityId =
    typeof input.defaultPriorityId === 'string' &&
    priorities.some((p) => p.id === input.defaultPriorityId && !p.archived)
      ? input.defaultPriorityId
      : fallbackPriorityId;

  return {
    priorities,
    defaultPriorityId,
  };
}

export function getVisiblePriorities(settings: PrioritySettings): PriorityItem[] {
  return settings.priorities.filter((item) => !item.archived);
}

/** Top 2 visible priorities by order (used for urgent/high-priority dashboard lists) */
export function getUrgentPriorityIds(settings: PrioritySettings): string[] {
  const visible = getVisiblePriorities(settings);
  if (visible.length === 0) return ['highest', 'high'];
  return visible.slice(0, Math.min(2, visible.length)).map((p) => p.id);
}

export function getDefaultPriorityId(settings: PrioritySettings): string {
  if (
    settings.defaultPriorityId &&
    settings.priorities.some((p) => p.id === settings.defaultPriorityId && !p.archived)
  ) {
    return settings.defaultPriorityId;
  }
  const medium = settings.priorities.find((p) => !p.archived && p.id === 'medium');
  if (medium) return medium.id;
  const visible = getVisiblePriorities(settings);
  if (visible.length > 0) return visible[Math.floor(visible.length / 2)]!.id;
  return 'medium';
}

/**
 * Merges a base (global) priority config with per-project overrides into a combined view
 * for cross-project pages (All Projects list/board, dashboard).
 */
export function mergePriorities(
  base: PrioritySettings,
  overrides: readonly PrioritySettings[]
): PrioritySettings {
  if (overrides.length === 0) return base;

  const priorities = new Map<string, PriorityItem>(base.priorities.map((p) => [p.id, { ...p }]));
  for (const override of overrides) {
    for (const priority of override.priorities) {
      const existing = priorities.get(priority.id);
      if (!existing) priorities.set(priority.id, { ...priority });
      else if (existing.archived && !priority.archived) {
        priorities.set(priority.id, { ...existing, archived: undefined });
      }
    }
  }

  return {
    priorities: [...priorities.values()],
    defaultPriorityId: base.defaultPriorityId,
  };
}
