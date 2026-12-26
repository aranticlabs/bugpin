import { getDb } from '../database.js';
import {
  priorityRank,
  statusInCategories,
  valueInProjectIds,
  type PriorityScope,
  type SqlFragment,
  type WorkflowScope,
} from '../workflow-sql.js';
import {
  getUrgentPriorityIds,
  type DashboardPerson,
  type ReportHistoryAction,
  type ReportHistoryEntry,
  type ReportPriority,
  type ReportSource,
  type ReportStatus,
} from '@shared/types';

export interface ReportTimelineRow {
  createdAt: string;
  /** When the report reached resolved or closed; null while it is still open */
  doneAt: string | null;
}

export interface AttentionRow {
  id: string;
  title: string;
  projectName: string;
  status: ReportStatus;
  priority: ReportPriority;
  assignee?: DashboardPerson;
  since: string;
  /** Position of the priority in the report's project workflow, 0 for the most urgent */
  priorityRank: number;
}

export interface ActivityRow extends ReportHistoryEntry {
  reportTitle: string;
  reportSource: ReportSource;
  reportCreatedAt: string;
}

export interface ResolutionRow {
  resolvedBy: string;
  resolvedAt: string;
  createdAt: string;
  /** Latest hand-over of the report to the person who resolved it */
  assignedAt: string | null;
  priority: ReportPriority;
}

interface AttentionDbRow {
  id: string;
  title: string;
  project_name: string;
  status: ReportStatus;
  priority: ReportPriority;
  since: string;
  priority_rank: number;
  assignee_id: string | null;
  assignee_name: string | null;
  assignee_avatar_url: string | null;
}

interface ActivityDbRow {
  id: string;
  report_id: string;
  report_title: string;
  report_source: ReportSource;
  report_created_at: string;
  user_id: string | null;
  user_name: string | null;
  action: ReportHistoryAction;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

function done(workflows: WorkflowScope): SqlFragment {
  return statusInCategories(workflows, 'r.status', 'r.project_id', ['resolved', 'closed']);
}

function openStatus(workflows: WorkflowScope): SqlFragment {
  return statusInCategories(workflows, 'r.status', 'r.project_id', ['open']);
}

function urgent(priorities: PriorityScope): SqlFragment {
  return valueInProjectIds(priorities, 'r.priority', 'r.project_id', getUrgentPriorityIds);
}

/** A status change from a done status back to an open one, judged by the report's workflow */
function reopened(workflows: WorkflowScope): SqlFragment {
  const from = statusInCategories(workflows, 'h.old_value', 'r.project_id', ['resolved', 'closed']);
  const to = statusInCategories(workflows, 'h.new_value', 'r.project_id', ['open']);
  return {
    sql: `h.action = 'status_changed' AND ${from.sql} AND ${to.sql}`,
    params: [...from.params, ...to.params],
  };
}

function attentionColumns(priorities: PriorityScope): SqlFragment {
  const rank = priorityRank(priorities, 'r.priority', 'r.project_id');
  return {
    sql: `r.id, r.title, p.name AS project_name, r.status, r.priority,
  ${rank.sql} AS priority_rank,
  u.id AS assignee_id, u.name AS assignee_name, u.avatar_url AS assignee_avatar_url`,
    params: rank.params,
  };
}

const ATTENTION_JOINS = `JOIN projects p ON p.id = r.project_id
  LEFT JOIN users u ON u.id = r.assigned_to`;

// Reports of soft-deleted projects are kept, but the dashboard leaves them out
const LIVE_PROJECT = `EXISTS (
  SELECT 1 FROM projects lp WHERE lp.id = r.project_id AND lp.deleted_at IS NULL
)`;

// Strictly newer than the 257th event bounds the probe even when many events share a
// timestamp. With less history the subquery yields NULL and we use the scoped query.
const ACTIVITY_PROBE_SIZE = 256;
const RECENT_ACTIVITY = `AND h.created_at > (
  SELECT created_at FROM report_history ORDER BY created_at DESC LIMIT 1 OFFSET ${ACTIVITY_PROBE_SIZE}
)`;

function canUseRecentActivity(
  rows: ActivityDbRow[],
  limit: number,
  scopedSql: string,
  params: string[]
): boolean {
  // A tie at the limit can hide more events from a different report beyond the extra row.
  if (rows.length !== limit + 1 || rows[limit].created_at === rows[limit - 1].created_at) {
    return false;
  }
  let hasTies = false;
  for (let i = 1; i < limit; i++) {
    if (rows[i].created_at !== rows[i - 1].created_at) continue;
    if (rows[i].report_id !== rows[i - 1].report_id) return false;
    hasTies = true;
  }
  if (!hasTies) return true;

  // Multi-field edits share a timestamp. The scoped query's report_id index visits
  // each report's events in rowid order, but e.g. the report_action index does not.
  // Fall back for any other plan, including unrecognized SQLite plan descriptions.
  const plan = getDb()
    .query(`EXPLAIN QUERY PLAN ${scopedSql}`)
    .all(...params, limit) as { detail: string }[];
  return plan.some(
    ({ detail }) => detail === 'SEARCH h USING INDEX idx_report_history_report_id (report_id=?)'
  );
}

/** One project id or a list of them, optionally narrowed by category and source */
export type ReportScope =
  string | string[] | { projectIds: string | string[]; categoryId?: string; source?: ReportSource };

function scope(reports: ReportScope): SqlFragment {
  const { projectIds, categoryId, source }: Exclude<ReportScope, string | string[]> =
    typeof reports === 'string' || Array.isArray(reports) ? { projectIds: reports } : reports;
  const fragment: SqlFragment =
    typeof projectIds === 'string'
      ? { sql: `AND r.project_id = ? AND ${LIVE_PROJECT}`, params: [projectIds] }
      : {
          sql: `AND r.project_id IN (SELECT value FROM json_each(?)) AND ${LIVE_PROJECT}`,
          params: [JSON.stringify(projectIds)],
        };
  if (categoryId === 'uncategorized') fragment.sql += ' AND r.category_id IS NULL';
  else if (categoryId) {
    fragment.sql += ' AND r.category_id = ?';
    fragment.params.push(categoryId);
  }
  if (source) {
    fragment.sql += ' AND r.source = ?';
    fragment.params.push(source);
  }
  return fragment;
}

function preferRecentHistory(reports: ReportScope, since: string, isOpen: SqlFragment): boolean {
  const filter =
    typeof reports === 'string' || Array.isArray(reports) ? { projectIds: reports } : reports;
  if (filter.categoryId || filter.source) return false;

  // A project-dependent CASE cannot seek by status. Compare project size instead.
  // Inherited workflows can still share a plain status predicate.
  const sharedOpen = isOpen.sql.includes('r.project_id') ? undefined : isOpen;
  const ids = JSON.stringify(
    Array.isArray(filter.projectIds) ? filter.projectIds : [filter.projectIds]
  );
  const db = getDb();
  const recent = db.query(
    'SELECT COUNT(*) AS count FROM (SELECT 1 FROM report_history WHERE created_at >= ? LIMIT ?)'
  );
  // Start small so a busy workspace does not make a tiny project's probe expensive.
  const maxEvents = 32768;
  for (const cap of [1024, maxEvents]) {
    const { count } = recent.get(since, cap) as { count: number };
    if (count === maxEvents) return false;
    if (count === 0) return true;

    // Leave close calls to SQLite. A history row can require a second lookup by report ID.
    const largerScope = db
      .query(
        `SELECT 1 FROM reports r WHERE r.project_id IN (SELECT value FROM json_each(?))
         ${sharedOpen ? `AND ${sharedOpen.sql}` : ''}
         LIMIT 1 OFFSET ?`
      )
      .get(ids, ...(sharedOpen?.params ?? []), count * 2);
    if (!largerScope) return false;
    if (count < cap) return true;
  }
  return false;
}

function mapAttention(row: AttentionDbRow): AttentionRow {
  return {
    id: row.id,
    title: row.title,
    projectName: row.project_name,
    status: row.status,
    priority: row.priority,
    since: row.since,
    priorityRank: row.priority_rank,
    assignee: row.assignee_id
      ? {
          id: row.assignee_id,
          name: row.assignee_name ?? row.assignee_id,
          avatarUrl: row.assignee_avatar_url ?? undefined,
        }
      : undefined,
  };
}

// Compare the global time range with the selected projects using bounded index probes.
// Only a shared workflow can narrow the project/status index without a per-row CASE.
function preferCompletionIndexes(
  reports: ReportScope,
  since: string,
  sharedDone?: SqlFragment
): boolean {
  const ids = typeof reports === 'string' || Array.isArray(reports) ? reports : reports.projectIds;
  const projectIds = JSON.stringify(Array.isArray(ids) ? ids : [ids]);
  const probe = getDb().query<{ fits: number }, (string | number)[]>(
    `SELECT NOT EXISTS (
       SELECT 1 FROM reports WHERE resolved_at >= ?
       UNION ALL
       SELECT 1 FROM reports WHERE closed_at >= ?
       LIMIT 1 OFFSET ?
     ) AS fits WHERE EXISTS (
       SELECT 1 FROM reports r WHERE r.project_id IN (SELECT value FROM json_each(?))
       ${sharedDone ? `AND ${sharedDone.sql}` : ''}
       LIMIT 1 OFFSET ?
     )`
  );
  // Start small so quiet windows and narrow projects stay cheap. The source index can
  // be much more selective than project/status, so keep its original conservative cap.
  const filtered = typeof reports === 'object' && 'source' in reports && reports.source;
  for (const limit of filtered ? [256] : [256, 2048, 8192, 24576]) {
    const row = probe.get(since, since, limit, projectIds, ...(sharedDone?.params ?? []), limit);
    if (!row) return false;
    if (row.fits) return true;
  }
  return false;
}

export const dashboardRepo = {
  /**
   * Reports created or finished since the given time. Split into one branch per timestamp so
   * each can use its own index instead of scanning every report.
   */
  listTimeline(reports: ReportScope, since: string, workflows: WorkflowScope): ReportTimelineRow[] {
    const project = scope(reports);
    const isDone = done(workflows);
    const byTime = preferCompletionIndexes(
      reports,
      since,
      workflows.byProject.size ? undefined : isDone
    );
    const select = `SELECT r.id, r.intake_at AS createdAt,
      CASE WHEN ${isDone.sql} THEN COALESCE(r.resolved_at, r.closed_at) END AS doneAt`;
    const completionSource = (column: 'resolved_at' | 'closed_at') =>
      byTime
        ? `reports r INDEXED BY idx_reports_${column} WHERE r.intake_at IS NOT NULL AND ${isDone.sql}`
        : `actionable_reports r WHERE ${isDone.sql}`;
    const rows = getDb()
      .query(
        `${select} FROM actionable_reports r WHERE r.intake_at >= ? ${project.sql}
         UNION
         ${select} FROM ${completionSource('resolved_at')} AND r.resolved_at >= ? ${project.sql}
         UNION
         ${select} FROM ${completionSource('closed_at')} AND r.resolved_at IS NULL AND r.closed_at >= ? ${project.sql}`
      )
      .all(
        ...isDone.params,
        since,
        ...project.params,
        ...isDone.params,
        ...isDone.params,
        since,
        ...project.params,
        ...isDone.params,
        ...isDone.params,
        since,
        ...project.params
      ) as (ReportTimelineRow & { id: string })[];
    return rows.map(({ createdAt, doneAt }) => ({ createdAt, doneAt }));
  },

  countOpenByPriority(
    reports: ReportScope,
    workflows: WorkflowScope
  ): { priority: ReportPriority; count: number }[] {
    const project = scope(reports);
    const isOpen = openStatus(workflows);
    return getDb()
      .query(
        `SELECT r.priority AS priority, COUNT(*) AS count FROM actionable_reports r
         WHERE ${isOpen.sql} ${project.sql} GROUP BY r.priority`
      )
      .all(...isOpen.params, ...project.params) as { priority: ReportPriority; count: number }[];
  },

  /** Most urgent first, so a limit never drops a higher priority report for an older one */
  listReopened(
    reports: ReportScope,
    since: string,
    limit: number,
    workflows: WorkflowScope,
    priorities: PriorityScope
  ): AttentionRow[] {
    const project = scope(reports);
    const columns = attentionColumns(priorities);
    const wasReopened = reopened(workflows);
    const isOpen = openStatus(workflows);
    // CROSS JOIN keeps the recent history range ahead of the report lookup in SQLite.
    const join = preferRecentHistory(reports, since, isOpen) ? 'CROSS JOIN' : 'JOIN';
    const rows = getDb()
      .query(
        `SELECT ${columns.sql}, MAX(h.created_at) AS since
         FROM report_history h
         ${join} actionable_reports r ON r.id = h.report_id
         ${ATTENTION_JOINS}
         WHERE ${wasReopened.sql}
           AND h.created_at >= ? AND ${isOpen.sql} ${project.sql}
         GROUP BY r.id
         ORDER BY priority_rank ASC, since ASC
         LIMIT ?`
      )
      .all(
        ...columns.params,
        ...wasReopened.params,
        since,
        ...isOpen.params,
        ...project.params,
        limit
      ) as AttentionDbRow[];
    return rows.map(mapAttention);
  },

  listUnassignedUrgent(
    reports: ReportScope,
    limit: number,
    workflows: WorkflowScope,
    priorities: PriorityScope
  ): AttentionRow[] {
    const project = scope(reports);
    const columns = attentionColumns(priorities);
    const isOpen = openStatus(workflows);
    const isUrgent = urgent(priorities);
    const rows = getDb()
      .query(
        `SELECT ${columns.sql}, r.intake_at AS since
         FROM actionable_reports r
         ${ATTENTION_JOINS}
         WHERE ${isOpen.sql} AND r.assigned_to IS NULL AND ${isUrgent.sql}
           ${project.sql}
         ORDER BY priority_rank ASC, r.intake_at ASC
         LIMIT ?`
      )
      .all(
        ...columns.params,
        ...isOpen.params,
        ...isUrgent.params,
        ...project.params,
        limit
      ) as AttentionDbRow[];
    return rows.map(mapAttention);
  },

  listStale(
    reports: ReportScope,
    updatedBefore: string,
    limit: number,
    workflows: WorkflowScope,
    priorities: PriorityScope
  ): AttentionRow[] {
    const project = scope(reports);
    const columns = attentionColumns(priorities);
    const isOpen = openStatus(workflows);
    const rows = getDb()
      .query(
        `SELECT ${columns.sql}, r.updated_at AS since
         FROM actionable_reports r
         ${ATTENTION_JOINS}
         WHERE ${isOpen.sql} AND r.updated_at < ? ${project.sql}
         ORDER BY priority_rank ASC, r.updated_at ASC
         LIMIT ?`
      )
      .all(
        ...columns.params,
        ...isOpen.params,
        updatedBefore,
        ...project.params,
        limit
      ) as AttentionDbRow[];
    return rows.map(mapAttention);
  },

  /** Same rules as the three attention lists, counted without their limits */
  countNeedsAttention(
    reports: ReportScope,
    reopenedSince: string,
    updatedBefore: string,
    workflows: WorkflowScope,
    priorities: PriorityScope
  ): number {
    const project = scope(reports);
    const isOpen = openStatus(workflows);
    const isUrgent = urgent(priorities);
    const wasReopened = reopened(workflows);
    const row = getDb()
      .query(
        `SELECT COUNT(*) AS count FROM actionable_reports r
         WHERE ${isOpen.sql} ${project.sql} AND (
           (r.assigned_to IS NULL AND ${isUrgent.sql})
           OR r.updated_at < ?
           OR EXISTS (
             SELECT 1 FROM report_history h
             WHERE h.report_id = r.id AND ${wasReopened.sql}
               AND h.created_at >= ?
           )
         )`
      )
      .get(
        ...isOpen.params,
        ...project.params,
        ...isUrgent.params,
        updatedBefore,
        ...wasReopened.params,
        reopenedSince
      ) as { count: number };
    return row.count;
  },

  listActivity(reports: ReportScope, limit: number): ActivityRow[] {
    const ids =
      typeof reports === 'object' && 'projectIds' in reports ? reports.projectIds : reports;
    if (Array.isArray(ids) && ids.length === 0) return [];

    const project = scope(reports);
    // CROSS JOIN keeps history first so SQLite can stop in idx_report_history_recent order.
    const sql = (recent: boolean) =>
      `SELECT h.id, h.report_id, r.title AS report_title, r.source AS report_source,
           r.intake_at AS report_created_at, h.user_id, u.name AS user_name,
           h.action, h.old_value, h.new_value, h.created_at
         FROM report_history h
         ${recent ? 'CROSS JOIN' : 'JOIN'} actionable_reports r ON r.id = h.report_id
         LEFT JOIN users u ON u.id = h.user_id
         WHERE (r.promoted_at IS NULL OR h.created_at >= r.promoted_at) ${project.sql}
           ${recent ? RECENT_ACTIVITY : ''}
         ORDER BY h.created_at DESC${recent ? ', h.rowid ASC' : ''}
         LIMIT ?`;

    const scopedSql = sql(false);
    const recent =
      limit > 0 && limit < ACTIVITY_PROBE_SIZE
        ? (getDb()
            .query(sql(true))
            .all(...project.params, limit + 1) as ActivityDbRow[])
        : null;
    const rows =
      recent && canUseRecentActivity(recent, limit, scopedSql, project.params)
        ? recent.slice(0, limit)
        : (getDb()
            .query(scopedSql)
            .all(...project.params, limit) as ActivityDbRow[]);
    return rows.map((row) => ({
      id: row.id,
      reportId: row.report_id,
      reportTitle: row.report_title,
      reportSource: row.report_source,
      reportCreatedAt: row.report_created_at,
      userId: row.user_id ?? undefined,
      userName: row.user_name ?? undefined,
      action: row.action,
      oldValue: row.old_value ?? undefined,
      newValue: row.new_value ?? undefined,
      createdAt: row.created_at,
    }));
  },

  /** Reports resolved by anyone since the given time, with when they were handed to the resolver */
  listResolutions(since: string): ResolutionRow[] {
    return getDb()
      .query(
        `SELECT r.resolved_by AS resolvedBy, r.resolved_at AS resolvedAt,
           r.intake_at AS createdAt, r.priority AS priority,
           (SELECT MAX(a.created_at) FROM report_history a
            WHERE a.report_id = r.id AND a.action = 'assignee_changed'
              AND a.new_value = r.resolved_by AND a.created_at <= r.resolved_at) AS assignedAt
         FROM actionable_reports r
         WHERE r.resolved_by IS NOT NULL AND r.resolved_at IS NOT NULL AND r.resolved_at >= ?`
      )
      .all(since) as ResolutionRow[];
  },

  /** Open reports assigned to the user, with the oldest time one of them was handed over */
  summarizeAssigned(
    userId: string,
    workflows: WorkflowScope
  ): { count: number; oldestAssignedAt: string | null } {
    const isOpen = openStatus(workflows);
    return getDb()
      .query(
        `SELECT COUNT(*) AS count, MIN(COALESCE(
           (SELECT MAX(a.created_at) FROM report_history a
            WHERE a.report_id = r.id AND a.action = 'assignee_changed' AND a.new_value = ?),
           r.intake_at
         )) AS oldestAssignedAt
         FROM actionable_reports r
         WHERE ${isOpen.sql} AND r.assigned_to = ? AND ${LIVE_PROJECT}`
      )
      .get(userId, ...isOpen.params, userId) as {
      count: number;
      oldestAssignedAt: string | null;
    };
  },
};
