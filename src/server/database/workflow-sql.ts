import { DEFAULT_PRIORITY_SETTINGS, type PrioritySettings } from '@shared/priorities';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  WORKFLOW_ID_PATTERN,
  statusIdsByCategory,
  type StatusCategory,
  type WorkflowSettings,
} from '@shared/workflow';

export interface SqlFragment {
  sql: string;
  params: string[];
}

/**
 * Per-project configuration map: each project in `byProject` uses its own value, every other
 * project falls back to `fallback`.
 */
export interface ProjectScope<T> {
  fallback: T;
  byProject: ReadonlyMap<string, T>;
}

export type WorkflowScope = ProjectScope<WorkflowSettings>;
export type PriorityScope = ProjectScope<PrioritySettings>;

export const DEFAULT_WORKFLOW_SCOPE: WorkflowScope = {
  fallback: DEFAULT_WORKFLOW_SETTINGS,
  byProject: new Map(),
};

export const DEFAULT_PRIORITY_SCOPE: PriorityScope = {
  fallback: DEFAULT_PRIORITY_SETTINGS,
  byProject: new Map(),
};

export function forProject<T>(scope: ProjectScope<T>, projectId: string): T {
  return scope.byProject.get(projectId) ?? scope.fallback;
}

function safeIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].filter((id) => WORKFLOW_ID_PATTERN.test(id));
}

function placeholders(values: readonly unknown[]): string {
  return values.map(() => '?').join(', ');
}

function inList(column: string, ids: readonly string[]): SqlFragment {
  const safe = safeIds(ids);
  if (safe.length === 0) return { sql: '0', params: [] };
  return { sql: `${column} IN (${placeholders(safe)})`, params: safe };
}

/**
 * Builds one expression that applies each project's own setting. Projects whose setting yields
 * the same expression as the fallback share the ELSE branch, so a workspace without overrides
 * gets a plain expression with no CASE at all.
 */
function perProject<T>(
  scope: ProjectScope<T>,
  projectColumn: string,
  build: (value: T) => SqlFragment
): SqlFragment {
  const fallback = build(scope.fallback);
  const fallbackKey = JSON.stringify(fallback);
  const groups = new Map<string, { fragment: SqlFragment; projectIds: string[] }>();

  for (const [projectId, value] of scope.byProject) {
    if (value === scope.fallback) continue;
    const fragment = build(value);
    const key = JSON.stringify(fragment);
    if (key === fallbackKey) continue;
    const group = groups.get(key);
    if (group) group.projectIds.push(projectId);
    else groups.set(key, { fragment, projectIds: [projectId] });
  }

  if (groups.size === 0) return { sql: `(${fallback.sql})`, params: fallback.params };

  const branches: string[] = [];
  const params: string[] = [];
  for (const { fragment, projectIds } of groups.values()) {
    branches.push(`WHEN ${projectColumn} IN (${placeholders(projectIds)}) THEN (${fragment.sql})`);
    params.push(...projectIds, ...fragment.params);
  }
  params.push(...fallback.params);
  return { sql: `(CASE ${branches.join(' ')} ELSE (${fallback.sql}) END)`, params };
}

/** True when the status column holds a status of one of the categories in its project's workflow */
export function statusInCategories(
  scope: WorkflowScope,
  statusColumn: string,
  projectColumn: string,
  categories: readonly StatusCategory[]
): SqlFragment {
  return perProject(scope, projectColumn, (workflow) => {
    const grouped = statusIdsByCategory(workflow);
    return inList(
      statusColumn,
      categories.flatMap((category) => grouped[category])
    );
  });
}

/** True when the column holds one of the IDs the project's setting yields */
export function valueInProjectIds<T>(
  scope: ProjectScope<T>,
  column: string,
  projectColumn: string,
  idsOf: (value: T) => readonly string[]
): SqlFragment {
  return perProject(scope, projectColumn, (value) => inList(column, idsOf(value)));
}

/** Position of the priority in its project's priority order, 0 for the most urgent */
export function priorityRank(
  scope: PriorityScope,
  priorityColumn: string,
  projectColumn: string
): SqlFragment {
  return perProject(scope, projectColumn, (config) => {
    const ids = safeIds(config.priorities.map((priority) => priority.id));
    if (ids.length === 0) return { sql: '0', params: [] };
    const cases = ids.map((_, index) => `WHEN ? THEN ${index}`).join(' ');
    return { sql: `CASE ${priorityColumn} ${cases} ELSE ${ids.length} END`, params: ids };
  });
}
