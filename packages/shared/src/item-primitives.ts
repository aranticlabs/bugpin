export const WORKFLOW_COLORS = [
  'slate',
  'sky',
  'blue',
  'indigo',
  'violet',
  'emerald',
  'green',
  'amber',
  'orange',
  'red',
  'rose',
  'pink',
] as const;

export type WorkflowColor = (typeof WORKFLOW_COLORS)[number];

export const WORKFLOW_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export function isWorkflowColor(value: unknown): value is WorkflowColor {
  return typeof value === 'string' && (WORKFLOW_COLORS as readonly string[]).includes(value);
}

export function slugifyItemId(
  label: string,
  existingIds: Iterable<string>,
  reservedIds: Iterable<string> = []
): string {
  const used = new Set(existingIds);
  for (const id of reservedIds) used.add(id);

  const base =
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'item';

  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function findDuplicateIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return [...duplicates];
}
