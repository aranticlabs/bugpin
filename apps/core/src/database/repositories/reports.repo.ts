import { resolveCorrespondenceLanguage } from '@shared/widget-profiles';
import type { CategoryPreset } from '@shared/categories';
import { categoriesRepo } from './categories.repo.js';
import { getDb, transaction } from '../database.js';
import { readReportAnnotations } from '../report-annotations.js';
import { DEFAULT_WORKFLOW_SCOPE, statusInCategories, type WorkflowScope } from '../workflow-sql.js';
import { generateReportId } from '../../utils/id.js';
import type { CreateReportData } from './interfaces.js';
import type {
  Report,
  Submission,
  ReportSource,
  ReportAssignee,
  ReportBoardScope,
  ReportFilter,
  ReportViewCounts,
  ReportStatus,
  ReportPriority,
  ReportMetadata,
  GitHubSyncStatus,
  LocaleCode,
  StatusCategory,
} from '@shared/types';
import { normalizeLocale } from '../../utils/locale.js';
import {
  UNASSIGNED_FILTER,
  WORKFLOW_ID_PATTERN,
  type ChannelUsageCounts,
  type PriorityUsageCounts,
  type ReportSortKey,
  type WorkflowUsageCounts,
} from '@shared/types';

export interface WorkflowSortOrder {
  statuses?: readonly string[];
  priorities?: readonly string[];
}

function buildStatusRankCase(statuses?: readonly string[]): string {
  const safe = (statuses ?? ['open', 'in_progress', 'resolved', 'closed']).filter((id) =>
    WORKFLOW_ID_PATTERN.test(id)
  );
  if (safe.length === 0) return '0';
  const cases = safe.map((id, index) => `WHEN '${id}' THEN ${index}`).join(' ');
  return `CASE reports.status ${cases} ELSE ${safe.length} END`;
}

function buildPriorityRankCase(priorities?: readonly string[]): string {
  // Priorities are ordered highest-urgency (index 0) to lowest-urgency (last).
  // Assign higher numeric rank to more urgent priorities so DESC puts most urgent first.
  const safe = (priorities ?? ['highest', 'high', 'medium', 'low', 'lowest']).filter((id) =>
    WORKFLOW_ID_PATTERN.test(id)
  );
  if (safe.length === 0) return '0';
  const lastIndex = safe.length - 1;
  const cases = safe.map((id, index) => `WHEN '${id}' THEN ${lastIndex - index}`).join(' ');
  return `CASE reports.priority ${cases} ELSE -1 END`;
}

interface SortTerm {
  expression: string;
  direction: 'ASC' | 'DESC';
  caseInsensitive?: boolean;
}

// Parentheses keep comparisons such as `(name IS NULL) > ?` from parsing as `name IS (NULL > ?)`.
function sortExpression(term: SortTerm): string {
  return term.caseInsensitive ? `(${term.expression}) COLLATE NOCASE` : `(${term.expression})`;
}

// Status follows the workflow, and priority ranks lowest to highest, so descending puts
// the most urgent first. Missing projects and unassigned reports always sort last. Every sort
// ends with the same tie-breakers, so the order is total and cursors can resume it.
function reportSortTerms(
  key: ReportSortKey,
  direction: 'ASC' | 'DESC',
  workflowOrder?: WorkflowSortOrder
): SortTerm[] {
  const primary: SortTerm[] = (() => {
    switch (key) {
      case 'createdAt':
        return [{ expression: 'reports.intake_at', direction }];
      case 'updatedAt':
        return [{ expression: 'reports.updated_at', direction }];
      case 'title':
        return [{ expression: 'reports.title', direction, caseInsensitive: true }];
      case 'project':
        return [
          { expression: 'projects.name IS NULL', direction: 'ASC' },
          { expression: "COALESCE(projects.name, '')", direction, caseInsensitive: true },
        ];
      case 'status':
        return [
          {
            expression: buildStatusRankCase(workflowOrder?.statuses),
            direction,
          },
        ];
      case 'priority':
        return [
          {
            expression: buildPriorityRankCase(workflowOrder?.priorities),
            direction,
          },
        ];
      case 'assignee':
        return [
          { expression: 'users.name IS NULL', direction: 'ASC' },
          { expression: "COALESCE(users.name, '')", direction, caseInsensitive: true },
        ];
      case 'position':
        return [{ expression: 'reports.board_position', direction }];
    }
  })();
  return [
    ...primary,
    { expression: 'reports.intake_at', direction: 'DESC' },
    { expression: 'reports.id', direction: 'ASC' },
  ];
}

function orderByClause(terms: SortTerm[]): string {
  return terms.map((term) => `${sortExpression(term)} ${term.direction}`).join(', ');
}

type SortValue = string | number;

// Rows after a cursor: the first term that differs decides, as in a lexicographic comparison.
function afterCursorCondition(
  terms: SortTerm[],
  values: SortValue[]
): { sql: string; params: SortValue[] } {
  const clauses: string[] = [];
  const params: SortValue[] = [];
  terms.forEach((term, index) => {
    const parts = terms.slice(0, index).map((earlier) => `${sortExpression(earlier)} = ?`);
    parts.push(`${sortExpression(term)} ${term.direction === 'ASC' ? '>' : '<'} ?`);
    clauses.push(`(${parts.join(' AND ')})`);
    params.push(...values.slice(0, index + 1));
  });
  return { sql: `(${clauses.join(' OR ')})`, params };
}

interface ReportCursor {
  sortBy: ReportSortKey;
  sortOrder: 'asc' | 'desc';
  values: SortValue[];
}

/** Thrown when a list cursor is malformed or belongs to a different sort */
export class InvalidReportCursorError extends Error {
  constructor() {
    super('Invalid cursor');
    this.name = 'InvalidReportCursorError';
  }
}

function encodeCursor(cursor: ReportCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(
  value: string,
  sortBy: ReportSortKey,
  sortOrder: 'asc' | 'desc',
  termCount: number
): SortValue[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    throw new InvalidReportCursorError();
  }
  if (typeof parsed !== 'object' || parsed === null) throw new InvalidReportCursorError();
  const cursor = parsed as Partial<ReportCursor>;
  const values = cursor.values;
  if (
    cursor.sortBy !== sortBy ||
    cursor.sortOrder !== sortOrder ||
    !Array.isArray(values) ||
    values.length !== termCount ||
    !values.every((item) => typeof item === 'string' || typeof item === 'number')
  ) {
    throw new InvalidReportCursorError();
  }
  return values;
}

const NEW_REPORTER_ACTIVITY =
  'reports.last_reporter_activity_at IS NOT NULL AND (reports.reporter_activity_seen_at IS NULL OR julianday(reports.last_reporter_activity_at) > julianday(reports.reporter_activity_seen_at))';

const UNSYNCED_REPORTS_BY_PROJECT =
  'FROM actionable_reports WHERE project_id = ? AND github_sync_status IS NULL';

type ReportConditionFilter = Pick<
  ReportFilter,
  | 'projectId'
  | 'categoryId'
  | 'reporterId'
  | 'reporterActivity'
  | 'channel'
  | 'source'
  | 'status'
  | 'statusCategory'
  | 'priority'
  | 'assignedTo'
  | 'search'
  | 'createdAfter'
  | 'createdBefore'
>;

/** WHERE conditions and the full-text join for a report filter */
function reportConditions(
  filter: ReportConditionFilter,
  workflows: WorkflowScope = DEFAULT_WORKFLOW_SCOPE
): {
  join: string;
  conditions: string[];
  params: SortValue[];
} {
  const conditions: string[] = [];
  const params: SortValue[] = [];

  if (filter.reporterActivity === 'new') conditions.push(NEW_REPORTER_ACTIVITY);
  if (filter.projectId) {
    conditions.push('reports.project_id = ?');
    params.push(filter.projectId);
  }
  if (filter.categoryId === 'uncategorized') conditions.push('reports.category_id IS NULL');
  else if (filter.categoryId) {
    conditions.push('reports.category_id = ?');
    params.push(filter.categoryId);
  }
  if (filter.reporterId) {
    conditions.push('reports.reporter_id = ?');
    params.push(filter.reporterId);
  }

  if (filter.channel) {
    conditions.push(
      "reports.source = 'manual' AND json_extract(reports.metadata, '$.manualContext.channel') = ?"
    );
    params.push(filter.channel);
  }

  if (filter.source) {
    conditions.push('reports.source = ?');
    params.push(filter.source);
  }

  if (filter.status && filter.status.length > 0) {
    conditions.push(`reports.status IN (${filter.status.map(() => '?').join(', ')})`);
    params.push(...filter.status);
  }

  if (filter.statusCategory) {
    const inCategory = statusInCategories(workflows, 'reports.status', 'reports.project_id', [
      filter.statusCategory,
    ]);
    conditions.push(inCategory.sql);
    params.push(...inCategory.params);
  }

  if (filter.priority && filter.priority.length > 0) {
    conditions.push(`reports.priority IN (${filter.priority.map(() => '?').join(', ')})`);
    params.push(...filter.priority);
  }

  if (filter.assignedTo === UNASSIGNED_FILTER) {
    conditions.push('reports.assigned_to IS NULL');
  } else if (filter.assignedTo) {
    conditions.push('reports.assigned_to = ?');
    params.push(filter.assignedTo);
  }

  if (filter.createdAfter) {
    conditions.push('reports.intake_at >= ?');
    params.push(filter.createdAfter);
  }

  if (filter.createdBefore) {
    conditions.push('reports.intake_at <= ?');
    params.push(filter.createdBefore);
  }

  let join = '';
  if (filter.search) {
    join = 'INNER JOIN reports_fts ON reports.rowid = reports_fts.rowid';
    conditions.push('reports_fts MATCH ?');
    params.push(filter.search);
  }

  return { join, conditions, params };
}

function whereClause(conditions: string[]): string {
  return conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
}

// Reports that were not placed by hand go to the top of their board column.
const TOP_OF_COLUMN = `(SELECT COALESCE(MIN(board_position), 0) - 1 FROM reports WHERE status = ?)`;

// Database Row Type

interface ReportRow {
  id: string;
  project_id: string;
  source: ReportSource;
  title: string;
  description: string | null;
  status: ReportStatus | null;
  priority: ReportPriority | null;
  category_id: string | null;
  original_category_id: string | null;
  original_category_label: string | null;
  original_category_preset: Report['originalCategoryPreset'] | null;
  original_destination: 'reports' | 'feedback';
  rating: Report['rating'] | null;
  intake_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  promoted_at: string | null;
  promoted_by: string | null;
  annotations: string | null;
  metadata: string;
  reporter_email: string | null;
  reporter_name: string | null;
  reporter_locale: string;
  invitation_id: string | null;
  invitation_question: string | null;
  reporter_id: string | null;
  claimable_email: string | null;
  original_title: string | null;
  original_description: string | null;
  original_description_backfilled: number;
  owner_seen_at: string | null;
  last_reporter_activity_at: string | null;
  reporter_activity_seen_at: string | null;
  assigned_to: string | null;
  custom_fields: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  closed_at: string | null;
  forwarded_to: string | null;
  // GitHub sync fields
  github_sync_status: GitHubSyncStatus | null;
  github_sync_error: string | null;
  github_issue_number: number | null;
  github_issue_url: string | null;
  github_synced_at: string | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  assignee_email?: string | null;
  assignee_avatar_url?: string | null;
}

// Row to Entity Mapping

function mapRowLocale(row: ReportRow): LocaleCode {
  const submission = normalizeLocale(row.reporter_locale);
  if (submission) return submission;
  const defaults = getDb()
    .query<{ project: string | null; global: string | null }, [string]>(
      `SELECT json_extract(settings, '$.correspondenceLanguage') AS project,
        (SELECT json_extract(value, '$') FROM settings WHERE key = 'correspondence_language') AS global
       FROM projects WHERE id = ?`
    )
    .get(row.project_id);
  return resolveCorrespondenceLanguage(defaults ?? {});
}

function mapRowToReport(row: ReportRow & { project_name?: string }): Report {
  const report = mapRowToSubmission(row);
  if (report.status === null) throw new Error('Expected an actionable report');
  return report;
}

function mapRowToSubmission(row: ReportRow & { project_name?: string }): Submission {
  const assignee: ReportAssignee | undefined = row.assignee_id
    ? {
        id: row.assignee_id,
        name: row.assignee_name ?? row.assignee_email ?? row.assignee_id,
        email: row.assignee_email ?? '',
        avatarUrl: row.assignee_avatar_url ?? undefined,
      }
    : undefined;

  const submission = {
    categoryId: row.category_id ?? undefined,
    originalCategoryId: row.original_category_id ?? undefined,
    originalCategoryLabel: row.original_category_label ?? undefined,
    originalCategoryPreset: row.original_category_preset ?? undefined,
    originalDestination: row.original_destination,
    rating: row.rating ?? undefined,
    intakeAt: row.intake_at ?? undefined,
    reviewedAt: row.reviewed_at ?? undefined,
    reviewedBy: row.reviewed_by ?? undefined,
    promotedAt: row.promoted_at ?? undefined,
    promotedBy: row.promoted_by ?? undefined,
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name ?? undefined,
    source: row.source ?? 'widget',
    title: row.title,
    description: row.description ?? undefined,
    annotations: readReportAnnotations(row.annotations),
    metadata: JSON.parse(row.metadata) as ReportMetadata,
    reporterEmail: row.reporter_email ?? undefined,
    reporterName: row.reporter_name ?? undefined,
    reporterLocale: mapRowLocale(row),
    invitationId: row.invitation_id ?? undefined,
    invitationQuestion: row.invitation_question ?? undefined,
    reporterId: row.reporter_id ?? undefined,
    claimableEmail: row.claimable_email ?? undefined,
    originalTitle: row.original_title ?? undefined,
    originalDescription: row.original_description ?? undefined,
    originalDescriptionBackfilled: row.original_description_backfilled === 1,
    ownerSeenAt: row.owner_seen_at ?? undefined,
    lastReporterActivityAt: row.last_reporter_activity_at ?? undefined,
    reporterActivitySeenAt: row.reporter_activity_seen_at ?? undefined,
    hasNewReporterActivity: Boolean(
      row.last_reporter_activity_at &&
      (!row.reporter_activity_seen_at ||
        Date.parse(row.last_reporter_activity_at) > Date.parse(row.reporter_activity_seen_at))
    ),
    assignedTo: row.assigned_to ?? undefined,
    assignee,
    customFields: row.custom_fields ? JSON.parse(row.custom_fields) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? undefined,
    resolvedBy: row.resolved_by ?? undefined,
    closedAt: row.closed_at ?? undefined,
    forwardedTo: row.forwarded_to ? JSON.parse(row.forwarded_to) : undefined,
    // GitHub sync fields
    githubSyncStatus: row.github_sync_status ?? undefined,
    githubSyncError: row.github_sync_error ?? undefined,
    githubIssueNumber: row.github_issue_number ?? undefined,
    githubIssueUrl: row.github_issue_url ?? undefined,
    githubSyncedAt: row.github_synced_at ?? undefined,
  };
  if (row.status === null)
    return { ...submission, originalDestination: 'feedback', status: null, priority: row.priority };
  if (row.priority === null) throw new Error('Missing workflow priority');
  return { ...submission, status: row.status, priority: row.priority };
}

// Repository

export { CreateReportData };

export const reportsRepo = {
  /**
   * Create a new report
   * Note: reports_count is automatically updated via database trigger
   */
  async create(data: CreateReportData): Promise<Submission> {
    const id = generateReportId();
    transaction(() => this.insert(id, data));
    const report = await this.findById(id);
    if (!report) throw new Error('Failed to create report');
    return report;
  },

  insert(id: string, data: CreateReportData, now = new Date().toISOString()): void {
    const db = getDb();
    const feedback = data.originalDestination === 'feedback';
    const status = feedback ? null : (data.status ?? 'open');

    db.run(
      `INSERT INTO reports (
        id, project_id, source, title, description, status, priority,
        annotations, metadata, reporter_email, reporter_name, reporter_locale, assigned_to,
        submission_id, created_at, updated_at, original_title, original_description, claimable_email,
        category_id, original_category_id, original_category_label, original_category_preset,
        original_destination, rating, reviewed_at, reporter_id, owner_seen_at,
        last_reporter_activity_at, invitation_id, invitation_question, board_position
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ${TOP_OF_COLUMN}
      )`,
      [
        id,
        data.projectId,
        data.source ?? 'widget',
        data.title,
        data.description ?? null,
        status,
        data.priority ?? (feedback ? null : 'medium'),
        data.annotations ? JSON.stringify(data.annotations) : null,
        JSON.stringify(data.metadata),
        data.reporterEmail ?? null,
        data.reporterName ?? null,
        data.reporterLocale ?? 'en',
        feedback ? null : (data.assignedTo ?? null),
        data.submissionId ?? null,
        now,
        now,
        data.title,
        data.description ?? null,
        data.claimableEmail ?? null,
        data.categoryId ?? null,
        data.originalCategoryId ?? null,
        data.originalCategoryLabel ?? null,
        data.originalCategoryPreset ?? null,
        data.originalDestination ?? 'reports',
        data.rating ?? null,
        data.reviewedAt ?? null,
        data.reporterId ?? null,
        data.source === 'portal' ? now : null,
        data.source === 'portal' ? now : null,
        data.invitationId ?? null,
        data.invitationQuestion ?? null,
        status,
      ]
    );
    categoriesRepo.lockPreset(data.originalCategoryId, data.originalCategoryPreset);
  },

  reclassify(id: string, categoryId: string, preset: CategoryPreset): void {
    getDb().run('UPDATE reports SET category_id = ?, updated_at = ? WHERE id = ?', [
      categoryId,
      new Date().toISOString(),
      id,
    ]);
    categoriesRepo.lockPreset(categoryId, preset);
  },

  promote(
    id: string,
    input: {
      promotedBy: string;
      status: ReportStatus;
      priority: ReportPriority;
      assignedTo?: string;
      title: string;
      description?: string;
      categoryId?: string;
    }
  ): boolean {
    const now = new Date().toISOString();
    return (
      getDb().run(
        `UPDATE reports SET promoted_by = ?, promoted_at = ?, updated_at = ?, status = ?, priority = ?,
        assigned_to = ?, title = ?, description = COALESCE(?, description),
        category_id = COALESCE(?, category_id), board_position = ${TOP_OF_COLUMN}
       WHERE id = ? AND original_destination = 'feedback' AND promoted_at IS NULL`,
        [
          input.promotedBy,
          now,
          now,
          input.status,
          input.priority,
          input.assignedTo ?? null,
          input.title,
          input.description ?? null,
          input.categoryId ?? null,
          input.status,
          id,
        ]
      ).changes === 1
    );
  },

  isActionable(id: string): boolean {
    return getDb().query('SELECT 1 FROM actionable_reports WHERE id = ?').get(id) !== null;
  },

  firstReportOutsideProject(ids: string[], projectId: string): { projectId: string | null } | null {
    return getDb()
      .query<{ projectId: string | null }, [string, string]>(
        `SELECT r.project_id AS projectId
         FROM json_each(?) AS requested
         LEFT JOIN actionable_reports AS r ON r.id = requested.value
         WHERE r.project_id IS NOT ?
         ORDER BY requested.key LIMIT 1`
      )
      .get(JSON.stringify(ids), projectId);
  },

  /** A submission ID is unique within its project, across all sources. */
  findIdBySubmission(
    projectId: string,
    submissionId: string,
    source?: ReportSource
  ): string | null {
    const row = getDb()
      .query(
        'SELECT id FROM reports WHERE project_id = ? AND submission_id = ? AND (? IS NULL OR source = ?)'
      )
      .get(projectId, submissionId, source ?? null, source ?? null) as { id: string } | null;
    return row?.id ?? null;
  },

  /**
   * Find a report by ID synchronously (for use inside SQLite transactions)
   */
  findByIdSync(id: string): Submission | null {
    const db = getDb();
    const row = db
      .query(
        `SELECT reports.*,
                users.id as assignee_id,
                users.name as assignee_name,
                users.email as assignee_email,
                users.avatar_url as assignee_avatar_url
         FROM reports
         LEFT JOIN users ON users.id = reports.assigned_to
         WHERE reports.id = ?`
      )
      .get(id) as ReportRow | null;
    return row ? mapRowToSubmission(row) : null;
  },

  /**
   * Find a report by ID
   */
  async findById(id: string): Promise<Submission | null> {
    return this.findByIdSync(id);
  },

  /**
   * Find reports with filtering and pagination. A cursor (`after`) resumes after the last report
   * of an earlier page, so pages stay consistent while reports move between requests.
   */
  async find(
    filter: ReportFilter & { projectIds?: string[] },
    workflowOrder?: WorkflowSortOrder,
    workflows?: WorkflowScope
  ): Promise<{ data: Report[]; total: number; nextCursor: string | null }> {
    const db = getDb();
    const { join, conditions, params } = reportConditions(filter, workflows);
    if (filter.projectIds) {
      conditions.push('reports.project_id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(filter.projectIds));
    }

    // Migration 027 guarantees that a non-null status implies an actionable report.
    // Both status lists and workflow categories match only non-null statuses, so
    // indexes can count them without checking intake_at. Feedback can have a priority.
    const hasStatusFilter = Boolean(filter.status?.length || filter.statusCategory);
    const countSource = hasStatusFilter ? 'reports' : 'actionable_reports reports';
    const countQuery = `SELECT COUNT(*) as count FROM ${countSource} ${join} ${whereClause(conditions)}`;
    const countResult = db.query(countQuery).get(...params) as { count: number };
    const total = countResult.count;

    const sortBy = filter.sortBy ?? 'createdAt';
    const sortOrder = filter.sortOrder === 'asc' ? 'asc' : 'desc';
    const terms = reportSortTerms(sortBy, sortOrder === 'asc' ? 'ASC' : 'DESC', workflowOrder);

    const pageConditions = [...conditions];
    const pageParams = [...params];
    if (filter.after) {
      const after = afterCursorCondition(
        terms,
        decodeCursor(filter.after, sortBy, sortOrder, terms.length)
      );
      pageConditions.push(after.sql);
      pageParams.push(...after.params);
    }

    const limit = Math.min(100, Math.max(1, filter.limit ?? 20));
    const offset = filter.after ? 0 : (Math.max(1, filter.page ?? 1) - 1) * limit;
    const sortKeyColumns = terms
      .map((term, index) => `${term.expression} AS sort_key_${index}`)
      .join(', ');

    const orderBy = orderByClause(terms);
    type PageRow = ReportRow & {
      project_name: string;
      [sortKey: `sort_key_${number}`]: SortValue;
    };
    const readPage = (source = 'actionable_reports', sourceParams: SortValue[] = []) => {
      const dataQuery = `
        SELECT reports.*,
               projects.name as project_name,
               users.id as assignee_id,
               users.name as assignee_name,
               users.email as assignee_email,
               users.avatar_url as assignee_avatar_url,
               ${sortKeyColumns}
        FROM ${source} reports
        LEFT JOIN projects ON reports.project_id = projects.id
        LEFT JOIN users ON users.id = reports.assigned_to
        ${join}
        ${whereClause(pageConditions)}
        ORDER BY ${orderBy}
        LIMIT ? OFFSET ?
      `;
      return db
        .query<PageRow, SortValue[]>(dataQuery)
        .all(...sourceParams, ...pageParams, limit + 1, offset);
    };

    // Try the first page in intake order when at least one in eight candidates
    // might match. The same ID tie-breaker keeps this a prefix of the full order.
    // If even the extra row needed for the cursor is missing, retry without the cap.
    const candidateLimit = 8 * (limit + 1);
    let rows: PageRow[] | undefined;
    if (
      hasStatusFilter &&
      sortBy === 'createdAt' &&
      !filter.after &&
      offset === 0 &&
      !join &&
      total > candidateLimit
    ) {
      const project = filter.projectId ? 'WHERE reports.project_id = ?' : '';
      rows = readPage(
        `(SELECT * FROM actionable_reports reports ${project} ORDER BY ${orderBy} LIMIT ?)`,
        filter.projectId ? [filter.projectId, candidateLimit] : [candidateLimit]
      );
    }
    if (!rows || rows.length <= limit) rows = readPage();

    const pageRows = rows.slice(0, limit);
    const last = pageRows.at(-1);
    const nextCursor =
      rows.length > limit && last
        ? encodeCursor({
            sortBy,
            sortOrder,
            values: terms.map((_, index) => last[`sort_key_${index}`]),
          })
        : null;

    return {
      data: pageRows.map(mapRowToReport),
      total,
      nextCursor,
    };
  },

  /**
   * Update a report
   */
  async update(
    id: string,
    updates: Partial<Report>,
    acknowledgeActivity = false
  ): Promise<Submission | null> {
    this.applyUpdate(id, updates, acknowledgeActivity);
    return this.findById(id);
  },

  /** Writes report changes without reading the report back, so it can run inside a transaction */
  applyUpdate(
    id: string,
    updates: Partial<Report>,
    acknowledgeActivity = false,
    statusCategory?: StatusCategory,
    previousCategory?: StatusCategory
  ): void {
    const db = getDb();
    const now = new Date().toISOString();
    const sets: string[] = ['updated_at = ?'];
    const params: (string | null)[] = [now];

    if (updates.title !== undefined) {
      sets.push('title = ?');
      params.push(updates.title);
    }

    if (updates.description !== undefined) {
      sets.push('description = ?');
      params.push(updates.description ?? null);
    }

    if (updates.status !== undefined) {
      if (acknowledgeActivity) {
        sets.push(
          'reporter_activity_seen_at = CASE WHEN status != ? THEN last_reporter_activity_at ELSE reporter_activity_seen_at END'
        );
        params.push(updates.status);
      }
      // SET expressions read the row as it was, so `status` here is the previous status.
      sets.push(
        `board_position = CASE WHEN status = ? THEN board_position ELSE ${TOP_OF_COLUMN} END`
      );
      params.push(updates.status, updates.status);
      sets.push('status = ?');
      params.push(updates.status);

      const category =
        statusCategory ??
        (updates.status === 'resolved'
          ? 'resolved'
          : updates.status === 'closed'
            ? 'closed'
            : 'open');

      // Status timestamps and the resolver change only when entering a category, so moving
      // between two resolved-category (or closed-category) statuses preserves them.
      if (category === 'resolved') {
        if (previousCategory === 'resolved') {
          sets.push('resolved_at = COALESCE(resolved_at, ?)');
          params.push(now);
          if (updates.resolvedBy) {
            sets.push('resolved_by = COALESCE(resolved_by, ?)');
            params.push(updates.resolvedBy);
          }
        } else {
          sets.push('resolved_at = CASE WHEN status = ? THEN resolved_at ELSE ? END');
          params.push(updates.status, now);
          if (updates.resolvedBy) {
            sets.push('resolved_by = CASE WHEN status = ? THEN resolved_by ELSE ? END');
            params.push(updates.status, updates.resolvedBy);
          }
        }
      } else if (category === 'closed') {
        if (previousCategory === 'closed') {
          sets.push('closed_at = COALESCE(closed_at, ?)');
          params.push(now);
        } else {
          sets.push('closed_at = CASE WHEN status = ? THEN closed_at ELSE ? END');
          params.push(updates.status, now);
        }
      } else {
        // Reopen - clear resolved/closed timestamps
        sets.push('resolved_at = NULL, resolved_by = NULL, closed_at = NULL');
      }
    }

    if (updates.priority !== undefined) {
      sets.push('priority = ?');
      params.push(updates.priority);
    }

    if (Object.prototype.hasOwnProperty.call(updates, 'assignedTo')) {
      sets.push('assigned_to = ?');
      params.push((updates as { assignedTo?: string | null }).assignedTo ?? null);
    }

    if (updates.annotations !== undefined) {
      sets.push('annotations = ?');
      params.push(updates.annotations ? JSON.stringify(updates.annotations) : null);
    }

    if (updates.forwardedTo !== undefined) {
      sets.push('forwarded_to = ?');
      params.push(updates.forwardedTo ? JSON.stringify(updates.forwardedTo) : null);
    }

    params.push(id);

    db.run(`UPDATE reports SET ${sets.join(', ')} WHERE id = ?`, params);
  },

  /** Board column and position of each given report that exists */
  boardPlacements(ids: string[]): Map<string, { status: ReportStatus; position: number }> {
    if (ids.length === 0) return new Map();
    const rows = getDb()
      .query(
        `SELECT id, status, board_position FROM actionable_reports WHERE id IN (${ids.map(() => '?').join(', ')})`
      )
      .all(...ids) as { id: string; status: ReportStatus; board_position: number }[];
    return new Map(
      rows.map((row) => [row.id, { status: row.status, position: row.board_position }])
    );
  },

  /**
   * Position of the nearest other report in a status column after or before a position, or of
   * the column's first or last report.
   */
  adjacentBoardPosition(
    status: ReportStatus,
    excludeId: string,
    bound: { after: number } | { before: number } | 'first' | 'last'
  ): number | undefined {
    const [condition, order, params]: [string, 'ASC' | 'DESC', number[]] =
      bound === 'first'
        ? ['', 'ASC', []]
        : bound === 'last'
          ? ['', 'DESC', []]
          : 'after' in bound
            ? ['AND board_position > ?', 'ASC', [bound.after]]
            : ['AND board_position < ?', 'DESC', [bound.before]];
    const row = getDb()
      .query(
        `SELECT board_position FROM actionable_reports WHERE status = ? AND id != ? ${condition}
         ORDER BY board_position ${order} LIMIT 1`
      )
      .get(status, excludeId, ...params) as { board_position: number } | null;
    return row?.board_position;
  },

  setBoardPosition(id: string, position: number): void {
    getDb().run('UPDATE reports SET board_position = ? WHERE id = ?', [position, id]);
  },

  /** Check both indexed ranges, ignoring feedback with NULL status. */
  hasOtherBoardColumns(status: ReportStatus): boolean {
    return !!getDb()
      .query('SELECT 1 FROM reports WHERE status < ? OR status > ? LIMIT 1')
      .get(status, status);
  },

  /** Renumbering can change the relative order of ties on a descending board. */
  untiedBoardColumnSize(status: ReportStatus): number | undefined {
    // Group in (status, board_position) index order without building a DISTINCT table.
    const row = getDb()
      .query(
        `SELECT COUNT(*) AS size FROM (
           SELECT COUNT(*) AS copies FROM reports WHERE status = ? GROUP BY board_position
         ) HAVING MAX(copies) = 1`
      )
      .get(status) as { size: number } | null;
    return row?.size;
  },

  /** Rewrites a column's positions as 0, 1, 2, ... in their current order */
  renumberBoardColumn(status: ReportStatus): void {
    getDb().run(
      `UPDATE reports
       SET board_position = ranked.position
       FROM (
         SELECT id, ROW_NUMBER() OVER (ORDER BY board_position, intake_at DESC, id) - 1 AS position
         FROM actionable_reports
         WHERE status = ?
       ) AS ranked
       WHERE reports.id = ranked.id AND reports.board_position <> ranked.position`,
      [status]
    );
  },

  /**
   * Makes the given sort the hand-made order of the reports in a scope. The scoped reports of
   * each column trade places among the positions they already hold, so reports outside the
   * scope keep their positions and their order relative to each other.
   */
  adoptBoardOrder(
    sortBy: ReportSortKey,
    sortOrder: 'asc' | 'desc',
    scope: ReportBoardScope,
    workflowOrder?: WorkflowSortOrder,
    workflows?: WorkflowScope
  ): void {
    const { join, conditions, params } = reportConditions(scope, workflows);
    const orderBy = orderByClause(
      reportSortTerms(sortBy, sortOrder === 'asc' ? 'ASC' : 'DESC', workflowOrder)
    );
    getDb().run(
      `WITH scoped AS (
         SELECT reports.id AS id,
                reports.status AS status,
                reports.board_position AS board_position,
                ROW_NUMBER() OVER (PARTITION BY reports.status ORDER BY ${orderBy}) AS sorted_rank,
                ROW_NUMBER() OVER (
                  PARTITION BY reports.status
                  ORDER BY reports.board_position, reports.intake_at DESC, reports.id
                ) AS slot_rank
         FROM actionable_reports reports
         LEFT JOIN projects ON reports.project_id = projects.id
         LEFT JOIN users ON users.id = reports.assigned_to
         ${join}
         ${whereClause(conditions)}
       ),
       placed AS (
         SELECT sorted.id AS id, slot.board_position AS position
         FROM scoped AS sorted
         JOIN scoped AS slot ON slot.status = sorted.status AND slot.slot_rank = sorted.sorted_rank
       )
       UPDATE reports
       SET board_position = placed.position
       FROM placed
       WHERE reports.id = placed.id AND reports.board_position <> placed.position`,
      params
    );
  },

  /** Runs synchronous repository writes as one transaction that rolls back when `work` throws */
  transaction<T>(work: () => T): T {
    return transaction(work);
  },

  /**
   * Delete a report
   * Note: reports_count is automatically updated via database trigger
   */
  async delete(id: string): Promise<boolean> {
    const db = getDb();
    const result = db.run('DELETE FROM reports WHERE id = ?', [id]);
    return result.changes > 0;
  },

  /**
   * Bulk update reports
   */
  async bulkUpdate(ids: string[], updates: Partial<Report>): Promise<number> {
    let count = 0;

    for (const id of ids) {
      const result = await this.update(id, updates);
      if (result) {
        count++;
      }
    }

    return count;
  },

  getViewCounts(userId: string, workflows: WorkflowScope): ReportViewCounts {
    const open = statusInCategories(workflows, 'status', 'project_id', ['open']);
    // Only actionable reports have a status (migration 027). Match the open rows
    // against rowids from the assignee index so both filters avoid reading report bodies.
    return getDb()
      .query<ReportViewCounts, string[]>(
        `SELECT COUNT(*) FILTER (WHERE rowid IN (
                  SELECT rowid FROM reports WHERE assigned_to = ?
                )) AS assignedToMe,
                COUNT(*) FILTER (WHERE rowid IN (
                  SELECT rowid FROM reports WHERE assigned_to IS NULL
                )) AS unassigned,
                COUNT(*) AS open
         FROM reports
         WHERE ${open.sql}`
      )
      .get(userId, ...open.params)!;
  },

  countReporterActivity(): number {
    return getDb()
      .query<{ count: number }, []>(
        `SELECT COUNT(*) AS count FROM actionable_reports reports WHERE ${NEW_REPORTER_ACTIVITY}`
      )
      .get()!.count;
  },

  acknowledgeReporterActivity(id: string, displayedAt: string): void {
    getDb().run(
      `UPDATE reports SET reporter_activity_seen_at = ? WHERE id = ?
      AND julianday(?) <= julianday(last_reporter_activity_at)
      AND (reporter_activity_seen_at IS NULL OR julianday(?) > julianday(reporter_activity_seen_at))`,
      [displayedAt, id, displayedAt, displayedAt]
    );
  },

  /**
   * Count reports for a project
   */
  async countByProject(projectId: string): Promise<number> {
    const db = getDb();
    const result = db
      .query('SELECT COUNT(*) as count FROM actionable_reports WHERE project_id = ?')
      .get(projectId) as { count: number };
    return result.count;
  },

  countByProjectAndStatus(): { projectId: string; status: ReportStatus; count: number }[] {
    // Migration 027 requires status exactly when intake_at is set. Filtering on status
    // lets SQLite answer this query entirely from idx_reports_project_status.
    return getDb()
      .query(
        `SELECT project_id AS projectId, status, COUNT(*) AS count
         FROM reports WHERE status IS NOT NULL
         GROUP BY project_id, status`
      )
      .all() as { projectId: string; status: ReportStatus; count: number }[];
  },

  async latestCreatedAtPerProject(): Promise<Record<string, string>> {
    const rows = getDb()
      .query(
        'SELECT project_id, MAX(intake_at) as latest FROM actionable_reports GROUP BY project_id'
      )
      .all() as { project_id: string; latest: string }[];
    return Object.fromEntries(rows.map((row) => [row.project_id, row.latest]));
  },

  /**
   * Get report statistics
   */
  async getStats(projectId?: string): Promise<{
    total: number;
    byStatus: Record<ReportStatus, number>;
    byPriority: Record<ReportPriority, number>;
  }> {
    // Migration 027 enforces that only actionable reports have a non-null status.
    // Group by project even for global stats to follow the covering index order.
    const params = projectId ? [projectId] : [];
    const rows = getDb()
      .query<{ status: ReportStatus; priority: ReportPriority; count: number }, string[]>(
        `SELECT status, priority, COUNT(*) AS count
         FROM reports
         WHERE status IS NOT NULL ${projectId ? 'AND project_id = ?' : ''}
         GROUP BY project_id, priority, status`
      )
      .iterate(...params);

    let total = 0;
    const statuses = new Map<ReportStatus, number>();
    const priorities = new Map<ReportPriority, number>();
    for (const { status, priority, count } of rows) {
      total += count;
      statuses.set(status, (statuses.get(status) ?? 0) + count);
      priorities.set(priority, (priorities.get(priority) ?? 0) + count);
    }

    return {
      total,
      byStatus: {
        open: 0,
        in_progress: 0,
        resolved: 0,
        closed: 0,
        ...Object.fromEntries(statuses),
      },
      byPriority: {
        lowest: 0,
        low: 0,
        medium: 0,
        high: 0,
        highest: 0,
        ...Object.fromEntries(priorities),
      },
    };
  },

  /**
   * Find the IDs of every report
   */
  async findAllIds(): Promise<string[]> {
    const db = getDb();
    const rows = db.query('SELECT id FROM reports').all() as { id: string }[];
    return rows.map((row) => row.id);
  },

  /** Report counts grouped by status, optionally scoped by project */
  getWorkflowUsageCounts(scope?: {
    projectId?: string;
    excludeProjectIds?: readonly string[];
  }): WorkflowUsageCounts {
    // Migration 027 makes a non-null status equivalent to actionable_reports membership.
    // Filtering on status lets SQLite count from the indexes without computing intake_at.
    let sql: string;
    let params: readonly string[];
    if (!scope?.projectId && scope?.excludeProjectIds?.length) {
      // Check exclusions once per project/status pair, keeping the scan on (project_id, status).
      params = scope.excludeProjectIds;
      sql = `WITH counts AS MATERIALIZED (
               SELECT project_id, status, COUNT(*) AS total FROM reports
               WHERE status IS NOT NULL GROUP BY project_id, status
             )
             SELECT status AS id, SUM(total) AS count FROM counts
             WHERE project_id NOT IN (${params.map(() => '?').join(', ')})
             GROUP BY status`;
    } else {
      params = scope?.projectId ? [scope.projectId] : [];
      sql = `SELECT status AS id, COUNT(*) AS count FROM reports
             WHERE status IS NOT NULL ${scope?.projectId ? 'AND project_id = ?' : ''}
             GROUP BY status`;
    }
    const statusRows = getDb()
      .query(sql)
      .all(...params) as { id: string; count: number }[];
    const statuses: Record<string, number> = {};
    for (const row of statusRows) statuses[row.id] = row.count;
    return { statuses };
  },

  /** Report counts grouped by priority, optionally scoped by project */
  getPriorityUsageCounts(scope?: {
    projectId?: string;
    excludeProjectIds?: readonly string[];
  }): PriorityUsageCounts {
    const db = getDb();
    const conditions: string[] = [];
    const params: string[] = [];
    if (scope?.projectId) {
      conditions.push('project_id = ?');
      params.push(scope.projectId);
    } else if (scope?.excludeProjectIds && scope.excludeProjectIds.length > 0) {
      const placeholders = scope.excludeProjectIds.map(() => '?').join(', ');
      conditions.push(`project_id NOT IN (${placeholders})`);
      params.push(...scope.excludeProjectIds);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const priorityRows = db
      .query(
        `SELECT priority AS id, COUNT(*) AS count FROM reports ${where} GROUP BY priority HAVING priority IS NOT NULL`
      )
      .all(...params) as { id: string; count: number }[];
    const priorities: Record<string, number> = {};
    for (const row of priorityRows) priorities[row.id] = row.count;
    return { priorities };
  },

  /** Report counts grouped by manual channel, optionally scoped by project */
  getChannelUsageCounts(scope?: {
    projectId?: string;
    excludeProjectIds?: readonly string[];
  }): ChannelUsageCounts {
    const db = getDb();
    const conditions: string[] = [];
    const params: string[] = [];
    if (scope?.projectId) {
      conditions.push('project_id = ?');
      params.push(scope.projectId);
    } else if (scope?.excludeProjectIds && scope.excludeProjectIds.length > 0) {
      const placeholders = scope.excludeProjectIds.map(() => '?').join(', ');
      conditions.push(`project_id NOT IN (${placeholders})`);
      params.push(...scope.excludeProjectIds);
    }
    const channelWhere =
      conditions.length > 0
        ? `WHERE ${conditions.join(' AND ')} AND source = 'manual'`
        : `WHERE source = 'manual'`;
    const channelRows = db
      .query(
        `SELECT json_extract(metadata, '$.manualContext.channel') AS id, COUNT(*) AS count
         FROM reports ${channelWhere}
         AND json_extract(metadata, '$.manualContext.channel') IS NOT NULL
         GROUP BY id`
      )
      .all(...params) as { id: string; count: number }[];
    const channels: Record<string, number> = {};
    for (const row of channelRows) {
      if (row.id) channels[row.id] = row.count;
    }
    return { channels };
  },

  /**
   * Find report IDs older than a specified number of days
   */
  async findIdsOlderThan(days: number): Promise<string[]> {
    const db = getDb();
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);
    const cutoffIso = cutoffDate.toISOString();

    const rows = db.query('SELECT id FROM reports WHERE created_at < ?').all(cutoffIso) as {
      id: string;
    }[];

    return rows.map((row) => row.id);
  },

  /**
   * Update GitHub sync status for a report
   */
  async updateGitHubSyncStatus(
    id: string,
    data: {
      status: GitHubSyncStatus;
      error?: string | null;
      issueNumber?: number | null;
      issueUrl?: string | null;
    }
  ): Promise<Report | null> {
    const db = getDb();
    const now = new Date().toISOString();

    db.run(
      `UPDATE reports SET
        github_sync_status = ?,
        github_sync_error = ?,
        github_issue_number = COALESCE(?, github_issue_number),
        github_issue_url = COALESCE(?, github_issue_url),
        github_synced_at = CASE WHEN ? = 'synced' THEN ? ELSE github_synced_at END,
        updated_at = ?
      WHERE id = ?`,
      [
        data.status,
        data.error ?? null,
        data.issueNumber ?? null,
        data.issueUrl ?? null,
        data.status,
        now,
        now,
        id,
      ]
    );

    const updated = this.findByIdSync(id);
    return updated?.status === null ? null : updated;
  },

  /**
   * Find reports by GitHub sync status
   */
  async findByGitHubSyncStatus(status: GitHubSyncStatus, projectId?: string): Promise<Report[]> {
    const db = getDb();

    let query = 'SELECT * FROM actionable_reports WHERE github_sync_status = ?';
    const params: (string | GitHubSyncStatus)[] = [status];

    if (projectId) {
      query += ' AND project_id = ?';
      params.push(projectId);
    }

    const rows = db.query(query).all(...params) as ReportRow[];
    return rows.map(mapRowToReport);
  },

  async countUnsyncedByProject(projectId: string): Promise<number> {
    return getDb()
      .query<{ count: number }, [string]>(`SELECT COUNT(*) AS count ${UNSYNCED_REPORTS_BY_PROJECT}`)
      .get(projectId)!.count;
  },

  async findUnsyncedIdsByProject(projectId: string): Promise<string[]> {
    const rows = getDb()
      .query<{ id: string }, [string]>(`SELECT id ${UNSYNCED_REPORTS_BY_PROJECT}`)
      .all(projectId);

    return rows.map((row) => row.id);
  },

  /**
   * Find reports with GitHub issue numbers for a project
   */
  async findSyncedByProject(projectId: string): Promise<Report[]> {
    const db = getDb();

    const rows = db
      .query(
        'SELECT * FROM actionable_reports WHERE project_id = ? AND github_issue_number IS NOT NULL ORDER BY intake_at DESC'
      )
      .all(projectId) as ReportRow[];

    return rows.map(mapRowToReport);
  },

  /**
   * Find report by GitHub issue number
   */
  async findByGitHubIssueNumber(projectId: string, issueNumber: number): Promise<Report | null> {
    const db = getDb();

    const row = db
      .query('SELECT * FROM actionable_reports WHERE project_id = ? AND github_issue_number = ?')
      .get(projectId, issueNumber) as ReportRow | null;

    return row ? mapRowToReport(row) : null;
  },

  /**
   * Mark report as pending sync
   */
  async markPendingSync(id: string): Promise<void> {
    const db = getDb();
    db.run('UPDATE reports SET github_sync_status = ?, updated_at = ? WHERE id = ?', [
      'pending',
      new Date().toISOString(),
      id,
    ]);
  },

  markPendingSyncBatch(ids: string[]): void {
    const db = getDb();
    const update = db.query(
      'UPDATE reports SET github_sync_status = ?, updated_at = ? WHERE id = ? RETURNING id'
    );
    const now = new Date().toISOString();
    db.transaction(() => {
      for (const id of ids) {
        if (!update.get('pending', now, id)) {
          throw new Error('Report no longer exists');
        }
      }
    })();
  },

  /**
   * Clear GitHub sync status (for manual mode)
   */
  async clearGitHubSyncStatus(id: string): Promise<void> {
    const db = getDb();
    db.run(
      `UPDATE reports SET
        github_sync_status = NULL,
        github_sync_error = NULL,
        github_issue_number = NULL,
        github_issue_url = NULL,
        github_synced_at = NULL,
        updated_at = ?
      WHERE id = ?`,
      [new Date().toISOString(), id]
    );
  },
};
