import { readProjectSettings } from './categories.repo.js';
import { getDb, transaction } from '../database.js';
import type {
  CategoryCatalog,
  FileType,
  MessageAuthorKind,
  ReportAnnotations,
  Report,
  ReportStatus,
} from '@shared/types';
import type { PortalReportSort } from '@shared/portal-types';
import type { PortalReportCursor } from '../../utils/portal-schemas.js';
import { portalSetting } from '../reporter-portal-sql.js';
import { readReportAnnotations } from '../report-annotations.js';

const enabledProject = `p.deleted_at IS NULL AND p.is_active = 1 AND ${portalSetting('p', 'enabled')} = 1`;
const visibleReport = `r.reporter_id = ? AND ${enabledProject}`;
const projectJoin = 'JOIN projects p ON p.id = r.project_id';
const reportTables = `reports r ${projectJoin}`;
const reporterTable = 'reports r INDEXED BY idx_reports_reporter';
const reporterTables = `${reporterTable} ${projectJoin}`;
const smallScopeLimit = 256;
const statusProbeLimit = 10_000;
const directJoinLimit = 256;
const unread = `EXISTS (SELECT 1 FROM report_messages m WHERE m.report_id = r.id
  AND m.author_kind = 'staff' AND m.hidden_at IS NULL
  AND (r.owner_seen_at IS NULL OR julianday(m.created_at) > julianday(r.owner_seen_at)))`;

/** Whose reports a portal request may read: one reporter's own, or every reporter-facing report for the read-only team view */
export type PortalScope = { kind: 'reporter'; reporterId: string } | { kind: 'operator' };

const operatorReport = '(r.reporter_id IS NOT NULL OR r.claimable_email IS NOT NULL)';

function scoped(scope: PortalScope): { where: string; params: string[] } {
  return scope.kind === 'reporter'
    ? { where: visibleReport, params: [scope.reporterId] }
    : { where: `${operatorReport} AND ${enabledProject}`, params: [] };
}

function projectSource(scope: PortalScope) {
  if (scope.kind === 'reporter') {
    // CROSS JOIN keeps SQLite on the reporter's IDs first, even with many unrelated projects.
    return {
      from: `(SELECT DISTINCT project_id FROM reports WHERE reporter_id = ?) owned
        CROSS JOIN projects p ON p.id = owned.project_id`,
      where: enabledProject,
      params: [scope.reporterId],
    };
  }

  // INDEXED BY requires these names in portal-schema.ts and database.ts. Keep the
  // upgrade parity test in sync if the operator lookup or those indexes change.
  // The claimable index lacks project_id. A modest queue is cheaper to fetch directly
  // than to probe hundreds of projects when all claims belong to just one of them.
  const directClaimLimit = 1024;
  const probeLimit = 256;
  const claimable = `FROM reports INDEXED BY idx_reports_claimable
    WHERE reporter_id IS NULL AND claimable_email IS NOT NULL`;
  const manyClaims = getDb()
    .query(`SELECT 1 ${claimable} LIMIT 1 OFFSET ${directClaimLimit}`)
    .get();
  const claimableProjects = manyClaims
    ? `SELECT DISTINCT project_id FROM reports INDEXED BY idx_reports_project_status
        WHERE rowid IN (SELECT rowid ${claimable})`
    : `SELECT project_id ${claimable}`;
  const membership = `p.id IN (
    SELECT project_id FROM reports INDEXED BY idx_reports_reporter WHERE reporter_id IS NOT NULL
    UNION ALL
    ${claimableProjects}
  )`;
  // A match proves visibility, and a complete scan of a small project can rule it out.
  // Only an inconclusive sample needs the full membership set, built once by SQLite.
  const visible = manyClaims
    ? `COALESCE((
        SELECT CASE WHEN MAX(${operatorReport}) THEN 1 WHEN COUNT(*) < ${probeLimit} THEN 0 END
        FROM (SELECT reporter_id, claimable_email FROM reports WHERE project_id = p.id LIMIT ${probeLimit}) r
      ), ${membership})`
    : membership;
  return { from: 'projects p', where: `${enabledProject} AND ${visible}`, params: [] };
}

// The team view has no reader of its own, so it never reports or clears unread state.
function summaryColumns(scope: PortalScope): string {
  return `r.id, r.title, r.rating, r.status, r.category_id AS categoryId, p.id AS projectId, p.name AS projectName,
  r.created_at AS createdAt, r.updated_at AS updatedAt, r.reporter_id AS ownerId,
  ${scope.kind === 'reporter' ? unread : '0'} AS unread`;
}

const visibleMessage = 'm.report_id = r.id AND m.hidden_at IS NULL';
const listColumns = `(SELECT COUNT(*) FROM report_messages m WHERE ${visibleMessage}) AS replyCount,
  lm.author_kind AS latestAuthorKind, lm.author_name AS latestAuthorName,
  lm.reporter_id AS latestReporterId, substr(lm.body, 1, 160) AS latestBody,
  lm.created_at AS latestCreatedAt,
  (SELECT COUNT(*) FROM files f WHERE f.message_id = lm.id AND f.report_id = r.id) AS latestFileCount`;
const latestMessage = `LEFT JOIN report_messages lm ON lm.id = (SELECT m.id FROM report_messages m
  WHERE ${visibleMessage} ORDER BY julianday(m.created_at) DESC, m.id DESC LIMIT 1)`;

// Ownership history stores a reporter ID or the previous claimable email.
const handedOver = `EXISTS (SELECT 1 FROM report_history h WHERE h.report_id = r.id
  AND h.action IN ('owner_assigned', 'owner_removed', 'claimable_set')
  AND h.old_value IS NOT NULL
  AND h.old_value IS NOT CASE
    WHEN instr(h.old_value, '@') > 0 THEN COALESCE(owner.email, r.claimable_email)
    ELSE r.reporter_id
  END)`;

const sortColumn: Record<PortalReportSort, { column: string; descending: boolean }> = {
  updated: { column: 'r.updated_at', descending: true },
  newest: { column: 'r.created_at', descending: true },
  oldest: { column: 'r.created_at', descending: false },
};

/** Escapes LIKE wildcards so a search term matches literally */
function containsPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

interface SummaryRow {
  categoryId: string | null;
  rating: Report['rating'] | null;
  id: string;
  title: string;
  status: ReportStatus;
  projectId: string;
  projectName: string;
  createdAt: string;
  updatedAt: string;
  ownerId: string | null;
  unread: number;
}

export interface ListRow extends SummaryRow {
  replyCount: number;
  latestAuthorKind: MessageAuthorKind | null;
  latestAuthorName: string | null;
  latestReporterId: string | null;
  latestBody: string | null;
  latestCreatedAt: string | null;
  latestFileCount: number;
}

interface DetailRow extends Omit<SummaryRow, 'status'> {
  status: string | null;
  categories: CategoryCatalog | null;
  description: string | null;
  metadata: string | null;
  annotations?: ReportAnnotations;
  handedOver: number;
  assigneeName: string | null;
  allowNewReports: number | null;
  notifyReporter: number | null;
  messagingEnabled: number | null;
}

interface ProjectRow {
  categories: CategoryCatalog | null;
  priorities: string | null;
  id: string;
  name: string;
  allowNewReports: number | null;
  maxImageMb: number | null;
  maxVideoMb: number | null;
}

interface MessageRow {
  id: string;
  authorKind: MessageAuthorKind;
  authorName: string;
  reporterId: string | null;
  body: string;
  createdAt: string;
}

export interface PortalFileRow {
  id: string;
  type: FileType;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  messageId: string | null;
}

const fileColumns = `f.id, f.type, f.mime_type AS mimeType, f.size_bytes AS sizeBytes,
  f.width, f.height, f.message_id AS messageId`;

function listTables(
  scope: PortalScope,
  input: { projectId?: string; status?: ReportStatus }
): string {
  if (scope.kind !== 'reporter' || (!input.projectId && !input.status)) return reportTables;

  // Avoid a global status or project scan for a handful of owned reports.
  const largeScope = getDb()
    .query<{ found: number }, string[]>(
      `SELECT 1 AS found FROM ${reporterTable} WHERE r.reporter_id = ?
       ${input.projectId ? 'AND r.project_id = ?' : ''} LIMIT 1 OFFSET ${smallScopeLimit}`
    )
    .get(scope.reporterId, ...(input.projectId ? [input.projectId] : []));
  if (!largeScope) return reporterTables;
  if (input.projectId || !input.status) return reportTables;

  // For a status across projects, compare the two covering index ranges. Stop at the
  // status size or the probe cap so rare statuses stay cheap even for a large owner.
  const moreOwned = getDb()
    .query<{ found: number }, [string, string]>(
      `SELECT 1 AS found FROM ${reporterTable} WHERE r.reporter_id = ?
       LIMIT 1 OFFSET (
         SELECT COUNT(*) FROM (SELECT 1 FROM reports WHERE status = ? LIMIT ${statusProbeLimit})
       )`
    )
    .get(scope.reporterId, input.status);
  return moreOwned ? reportTables : reporterTables;
}

function listFilter(
  scope: PortalScope,
  input: { projectId?: string; q?: string }
): { where: string[]; params: (string | number)[] } {
  const visible = scoped(scope);
  const where = [visible.where, 'r.intake_at IS NOT NULL'];
  const params: (string | number)[] = [...visible.params];
  if (input.projectId) {
    where.push('p.id = ?');
    params.push(input.projectId);
  }
  if (input.q) {
    const pattern = containsPattern(input.q);
    where.push(
      "(r.title LIKE ? ESCAPE '\\' OR COALESCE(r.original_description, '') LIKE ? ESCAPE '\\')"
    );
    params.push(pattern, pattern);
  }
  return { where, params };
}

type StoredCatalog<T> = Omit<T, 'categories'> & { categories: string | null };

function portalCatalog(json: string | null): CategoryCatalog | null {
  return json ? (JSON.parse(json) as CategoryCatalog) : null;
}

export const portalReportsRepo = {
  visibleScope(reporterId: string): { id: string; projectId: string }[] {
    return getDb()
      .query<{ id: string; projectId: string }, [string]>(
        `SELECT r.id, r.project_id AS projectId FROM ${reportTables} WHERE ${visibleReport}`
      )
      .all(reporterId);
  },

  eventOwner(reportId: string): { reporterId: string; projectId: string } | null {
    return getDb()
      .query<{ reporterId: string; projectId: string }, [string]>(
        `SELECT r.reporter_id AS reporterId, p.id AS projectId FROM ${reportTables}
       WHERE r.id = ? AND r.reporter_id IS NOT NULL AND ${enabledProject}`
      )
      .get(reportId);
  },

  submissionContext(projectId: string, reporterId: string) {
    const row = getDb()
      .query<
        {
          settings: string;
          email: string;
          displayName: string;
          locale: string;
          assignedTo: string | null;
        },
        [string, string]
      >(
        `SELECT p.settings, a.email, a.display_name AS displayName, a.locale, u.id AS assignedTo
      FROM projects p JOIN reporters a ON a.id = ? AND a.suspended_at IS NULL
      LEFT JOIN users u ON u.id = json_extract(p.settings, '$.defaultAssigneeUserId') AND u.is_active = 1
        AND (u.invitation_sent_at IS NULL OR u.invitation_accepted_at IS NOT NULL)
      WHERE p.id = ? AND ${enabledProject} AND ${portalSetting('p', 'allowNewReports')} = 1
      AND EXISTS (SELECT 1 FROM reports r WHERE r.project_id = p.id AND r.reporter_id = a.id)`
      )
      .get(reporterId, projectId);
    return row ? { ...row, settings: readProjectSettings(row.settings) } : null;
  },

  projects(scope: PortalScope): ProjectRow[] {
    const { from, where, params } = projectSource(scope);
    return getDb()
      .query<StoredCatalog<ProjectRow>, string[]>(
        `SELECT p.id, p.name,
      ${portalSetting('p', 'allowNewReports')} AS allowNewReports,
      json_extract(p.settings, '$.categories') AS categories,
      json_extract(p.settings, '$.priorities') AS priorities,
      json_extract(p.settings, '$.uploadLimits.maxImageUploadSizeMb') AS maxImageMb,
      json_extract(p.settings, '$.uploadLimits.maxVideoUploadSizeMb') AS maxVideoMb
      FROM ${from} WHERE ${where} ORDER BY p.name, p.id`
      )
      .all(...params)
      .map((row) => ({ ...row, categories: portalCatalog(row.categories) }));
  },

  feedback(reporterId: string, limit: number, cursor?: PortalReportCursor) {
    return getDb()
      .query<
        {
          id: string;
          projectName: string;
          createdAt: string;
          message: string | null;
          rating: number | null;
          promoted: number;
          unread: number;
        },
        (string | number)[]
      >(
        `SELECT r.id, p.name AS projectName, r.created_at AS createdAt,
        r.original_description AS message, r.rating, r.promoted_at IS NOT NULL AS promoted,
        ${unread} AS unread FROM ${reportTables}
       WHERE ${visibleReport} AND r.original_destination = 'feedback'
       ${cursor ? 'AND (julianday(r.created_at), r.id) < (julianday(?), ?)' : ''}
       ORDER BY julianday(r.created_at) DESC, r.id DESC LIMIT ?`
      )
      .all(reporterId, ...(cursor ? [cursor.at, cursor.id] : []), limit + 1);
  },

  list(
    scope: PortalScope,
    input: {
      projectId?: string;
      status?: ReportStatus;
      q?: string;
      sort: PortalReportSort;
      cursor?: PortalReportCursor;
      limit: number;
    }
  ): { rows: ListRow[]; total: number; unreadCount: number } {
    const tables = listTables(scope, input);
    const { where, params } = listFilter(scope, input);
    if (input.status) {
      where.push('r.status = ?');
      params.push(input.status);
    }
    const counts = getDb()
      .query<{ total: number; unreadCount: number }, (string | number)[]>(
        `SELECT COUNT(*) AS total,
      ${scope.kind === 'reporter' ? `COALESCE(SUM(${unread}), 0)` : '0'} AS unreadCount
      FROM ${tables} WHERE ${where.join(' AND ')}`
      )
      .get(...params)!;
    const { column, descending } = sortColumn[input.sort];
    if (input.cursor) {
      where.push(
        `(julianday(${column}) ${descending ? '<' : '>'} julianday(?) OR (julianday(${column}) = julianday(?) AND r.id > ?))`
      );
      params.push(input.cursor.at, input.cursor.at, input.cursor.id);
    }
    const order = `ORDER BY julianday(${column}) ${descending ? 'DESC' : 'ASC'}, r.id ASC`;
    const page = `WHERE ${where.join(' AND ')} ${order} LIMIT ?`;
    const select = `SELECT ${summaryColumns(scope)}, ${listColumns}`;
    // On large lists SQLite otherwise looks up the latest reply for every match before sorting.
    // Keep the direct join for small lists and explicitly restore page order after the lookup.
    const sql =
      counts.total <= directJoinLimit
        ? `${select} FROM ${tables} ${latestMessage} ${page}`
        : `WITH page AS MATERIALIZED (SELECT r.rowid AS reportRowid FROM ${tables} ${page})
           ${select} FROM page CROSS JOIN reports r ON r.rowid = page.reportRowid
           ${projectJoin} ${latestMessage} ${order}`;
    const rows = getDb()
      .query<ListRow, (string | number)[]>(sql)
      .all(...params, input.limit + 1);
    return { rows, ...counts };
  },

  statusCounts(
    scope: PortalScope,
    input: { projectId?: string; q?: string }
  ): { status: ReportStatus; count: number }[] {
    const { where, params } = listFilter(scope, input);
    return getDb()
      .query<{ status: ReportStatus; count: number }, (string | number)[]>(
        `SELECT r.status, COUNT(*) AS count FROM ${listTables(scope, input)}
      WHERE ${where.join(' AND ')} GROUP BY r.status`
      )
      .all(...params);
  },

  detail(reportId: string, scope: PortalScope): DetailRow | null {
    const { where, params } = scoped(scope);
    const row = getDb()
      .query<
        Omit<StoredCatalog<DetailRow>, 'annotations'> & { annotations: string | null },
        string[]
      >(
        `SELECT ${summaryColumns(scope)},
      json_extract(p.settings, '$.categories') AS categories,
      r.original_description AS description, r.metadata, r.annotations, ${handedOver} AS handedOver,
      u.name AS assigneeName,
      ${portalSetting('p', 'allowNewReports')} AS allowNewReports,
      json_extract(p.settings, '$.notifyReporter') AS notifyReporter,
      json_extract(p.settings, '$.reporterNotifications.messagingEnabled') AS messagingEnabled
      FROM ${reportTables} LEFT JOIN users u ON u.id = r.assigned_to
      LEFT JOIN reporters owner ON owner.id = r.reporter_id
      WHERE ${where} AND r.id = ?`
      )
      .get(...params, reportId);
    return (
      row && {
        ...row,
        categories: portalCatalog(row.categories),
        annotations: readReportAnnotations(row.annotations),
      }
    );
  },

  messages(reportId: string): MessageRow[] {
    return getDb()
      .query<MessageRow, [string]>(
        `SELECT id, author_kind AS authorKind, author_name AS authorName,
      reporter_id AS reporterId, body, created_at AS createdAt FROM report_messages
      WHERE report_id = ? AND hidden_at IS NULL ORDER BY julianday(created_at), id`
      )
      .all(reportId);
  },

  files(reportId: string): PortalFileRow[] {
    return getDb()
      .query<PortalFileRow, [string]>(
        `SELECT ${fileColumns} FROM files f
      LEFT JOIN report_messages m ON m.id = f.message_id AND m.report_id = f.report_id
      WHERE f.report_id = ? AND (f.message_id IS NULL OR (m.id IS NOT NULL AND m.hidden_at IS NULL))
      ORDER BY julianday(f.created_at), f.id`
      )
      .all(reportId);
  },

  file(
    reportId: string,
    fileId: string,
    scope: PortalScope
  ): (PortalFileRow & { path: string; filename: string }) | null {
    const { where, params } = scoped(scope);
    return getDb()
      .query<PortalFileRow & { path: string; filename: string }, string[]>(
        `SELECT ${fileColumns}, f.path, f.filename FROM ${reportTables}
      JOIN files f ON f.report_id = r.id
      LEFT JOIN report_messages m ON m.id = f.message_id AND m.report_id = r.id
      WHERE ${where} AND r.id = ? AND f.id = ?
      AND (f.message_id IS NULL OR (m.id IS NOT NULL AND m.hidden_at IS NULL))`
      )
      .get(...params, reportId, fileId);
  },

  markSeen(reportId: string, now: string): void {
    getDb().run('UPDATE reports SET owner_seen_at = ? WHERE id = ?', [now, reportId]);
  },

  transaction<T>(work: () => T): T {
    return transaction(work);
  },
};
