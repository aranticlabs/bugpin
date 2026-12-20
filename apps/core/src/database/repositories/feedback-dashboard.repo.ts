import { getDb } from '../database.js';
import type { FeedbackEntry, FeedbackFilters, FeedbackTab } from '@shared/feedback';

export interface FeedbackScope extends FeedbackFilters {
  projectIds: string[];
}

export interface FeedbackMetricRow {
  id: string;
  createdAt: string;
  originalCategoryId: string | null;
  preset: string | null;
  destination: 'reports' | 'feedback';
  rating: number | null;
  hasMessage: number;
}

interface Selection {
  sql: string;
  params: string[];
}

function invitationColumns() {
  const columns = getDb().query<{ name: string }, []>('PRAGMA table_info(reports)').all();
  return {
    id: columns.some((column) => column.name === 'invitation_id') ? 'r.invitation_id' : 'NULL',
    question: columns.some((column) => column.name === 'invitation_question')
      ? 'r.invitation_question'
      : 'NULL',
  };
}

function selection(
  scope: FeedbackScope,
  invitation: ReturnType<typeof invitationColumns>
): Selection {
  const clauses = ['p.deleted_at IS NULL', 'r.project_id IN (SELECT value FROM json_each(?))'];
  const params = [JSON.stringify(scope.projectIds)];
  if (scope.source) {
    clauses.push('r.source = ?');
    params.push(scope.source);
  }
  if (scope.categoryId) {
    clauses.push("COALESCE(r.original_category_id, 'uncategorized') = ?");
    params.push(scope.categoryId);
  }
  if (scope.invitation)
    clauses.push(
      `(${invitation.question} IS NOT NULL) = ${scope.invitation === 'invited' ? 1 : 0}`
    );
  if (scope.invitationId) {
    clauses.push(`${invitation.id} = ?`);
    params.push(scope.invitationId);
    if (scope.invitationProjectId) {
      clauses.push('r.project_id = ?');
      params.push(scope.invitationProjectId);
    }
  }
  return {
    sql: `FROM reports r JOIN projects p ON p.id = r.project_id WHERE ${clauses.join(' AND ')}`,
    params,
  };
}

function page(
  where: Selection,
  invitation: ReturnType<typeof invitationColumns>,
  limit: number,
  offset = 0
) {
  const db = getDb();
  const total =
    db
      .query<{ total: number }, string[]>(`SELECT COUNT(*) AS total ${where.sql}`)
      .get(...where.params)?.total ?? 0;
  const entries = db
    .query<FeedbackEntry, (string | number)[]>(
      `SELECT r.id, r.title, r.project_id AS projectId, p.name AS projectName,
    r.created_at AS createdAt, r.source, substr(r.original_description,1,500) AS message, r.rating,
    CASE WHEN r.original_destination = 'reports' THEN NULL WHEN r.promoted_at IS NOT NULL THEN 'promoted'
      WHEN r.reviewed_at IS NOT NULL THEN 'reviewed' ELSE 'new' END AS review,
    r.category_id AS categoryId, r.original_category_id AS originalCategoryId,
    r.original_category_label AS originalCategoryLabel, ${invitation.id} AS invitationId, ${invitation.question} AS invitationQuestion
    ${where.sql} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`
    )
    .all(...where.params, limit, offset);
  return { entries, total, pageSize: limit };
}

const HISTORICAL =
  " AND (r.original_destination = 'feedback' OR r.rating IS NOT NULL OR r.original_category_preset IN ('feedback', 'rating', 'feature-request'))";

export const feedbackDashboardRepo = {
  list(
    scope: FeedbackScope,
    tab: FeedbackTab,
    pageNumber: number,
    includePromoted: boolean,
    onlyNew: boolean,
    featureCategories: Record<string, string[]>
  ) {
    const invitation = invitationColumns();
    const where = selection(scope, invitation);
    if (tab === 'feedback') {
      where.sql += " AND r.original_destination = 'feedback'";
      if (!includePromoted || onlyNew) where.sql += ' AND r.promoted_at IS NULL';
      if (onlyNew) where.sql += ' AND r.reviewed_at IS NULL';
    } else if (tab === 'ratings') {
      where.sql += ' AND r.rating IS NOT NULL';
    } else {
      where.sql +=
        ' AND EXISTS (SELECT 1 FROM json_each(?) categories, json_each(categories.value) category WHERE categories.key=r.project_id AND category.value=r.category_id)';
      where.params.push(JSON.stringify(featureCategories));
    }
    const size = 25;
    return page(where, invitation, size, (pageNumber - 1) * size);
  },

  metrics(scope: FeedbackScope, since: string, until?: string) {
    const invitation = invitationColumns();
    const where = selection(scope, invitation);
    where.params.push(since);
    if (until) where.params.push(until);
    return getDb()
      .query<FeedbackMetricRow, string[]>(
        `SELECT r.id, r.created_at AS createdAt, r.original_category_id AS originalCategoryId,
      r.original_category_preset AS preset, r.original_destination AS destination,r.rating,
      length(trim(COALESCE(r.original_description,''), char(9,10,11,12,13,32))) > 0 AS hasMessage
      ${where.sql} ${HISTORICAL} AND r.created_at >= ? ${until ? 'AND r.created_at < ?' : ''}
      ORDER BY r.created_at DESC, r.id DESC`
      )
      .all(...where.params);
  },

  options(projectIds: string[]) {
    const invitation = invitationColumns();
    const where = selection({ projectIds }, invitation);
    const invitations = getDb()
      .query<{ id: string; projectId: string; projectName: string }, string[]>(
        `
      SELECT DISTINCT r.project_id AS projectId, p.name AS projectName, ${invitation.id} AS id
      ${where.sql} ${HISTORICAL} AND ${invitation.id} IS NOT NULL ORDER BY p.name,id`
      )
      .all(...where.params);
    const categories = getDb()
      .query<{ id: string; projectId: string; label: string | null }, string[]>(
        `
      SELECT DISTINCT r.project_id AS projectId, COALESCE(r.original_category_id,'uncategorized') AS id,
      r.original_category_label AS label ${where.sql} ${HISTORICAL} ORDER BY p.name, id`
      )
      .all(...where.params);
    return { invitations, categories };
  },

  recent(scope: FeedbackScope, ids: string[]) {
    if (!ids.length) return [];
    const invitation = invitationColumns();
    const where = selection(scope, invitation);
    where.sql += ' AND r.id IN (SELECT value FROM json_each(?))';
    where.params.push(JSON.stringify(ids));
    return page(where, invitation, ids.length).entries;
  },

  needsReview(projectIds: string[]) {
    const invitation = invitationColumns();
    const where = selection({ projectIds }, invitation);
    where.sql +=
      " AND r.original_destination='feedback' AND r.promoted_at IS NULL AND r.reviewed_at IS NULL";
    return page(where, invitation, 5);
  },
};
