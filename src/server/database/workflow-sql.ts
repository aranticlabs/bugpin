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
 * The workflows reports are evaluated against: each project in `byProject` follows its own
 * workflow, every other project follows `fallback`.
 */
export interface WorkflowScope {
  fallback: WorkflowSettings;
  byProject: ReadonlyMap<string, WorkflowSettings>;
}

export const DEFAULT_WORKFLOW_SCOPE: WorkflowScope = {
  fallback: DEFAULT_WORKFLOW_SETTINGS,
  byProject: new Map(),
};

export function workflowForProject(scope: WorkflowScope, projectId: string): WorkflowSettings {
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
 * Builds one expression that applies each project's own workflow. Projects whose workflow
 * yields the same expression as the fallback share the ELSE branch, so a workspace without
 * custom workflows gets a plain expression with no CASE at all.
 */
function perProject(
  scope: WorkflowScope,
  projectColumn: string,
  build: (workflow: WorkflowSettings) => SqlFragment
): SqlFragment {
  const fallback = build(scope.fallback);
  const fallbackKey = JSON.stringify(fallback);
  const groups = new Map<string, { fragment: SqlFragment; projectIds: string[] }>();

  for (const [projectId, workflow] of scope.byProject) {
    if (workflow === scope.fallback) continue;
    const fragment = build(workflow);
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

/** True when the column holds one of the IDs the project's workflow yields */
export function valueInWorkflowIds(
  scope: WorkflowScope,
  column: string,
  projectColumn: string,
  idsOf: (workflow: WorkflowSettings) => readonly string[]
): SqlFragment {
  return perProject(scope, projectColumn, (workflow) => inList(column, idsOf(workflow)));
}

/** Position of the priority in its project's workflow, 0 for the most urgent */
export function priorityRank(
  scope: WorkflowScope,
  priorityColumn: string,
  projectColumn: string
): SqlFragment {
  return perProject(scope, projectColumn, (workflow) => {
    const ids = safeIds(workflow.priorities.map((priority) => priority.id));
    if (ids.length === 0) return { sql: '0', params: [] };
    const cases = ids.map((_, index) => `WHEN ? THEN ${index}`).join(' ');
    return { sql: `CASE ${priorityColumn} ${cases} ELSE ${ids.length} END`, params: ids };
  });
}
