import { getDb } from '../database.js';
import type {
  FeedbackEntry,
  FeedbackFacets,
  FeedbackFilters,
  FeedbackListFilters,
  FeedbackRatingFilter,
  FeedbackTab,
} from '@shared/feedback';
import type { ReportSource } from '@shared/types';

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
  source: ReportSource;
}

interface Selection {
  sql: string;
  params: string[];
}

function selection(scope: FeedbackScope): Selection {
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
    clauses.push(`(r.invitation_question IS NOT NULL) = ${scope.invitation === 'invited' ? 1 : 0}`);
  if (scope.invitationId) {
    clauses.push('r.invitation_id = ?');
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

const REVIEW = `CASE WHEN r.original_destination = 'reports' THEN NULL WHEN r.promoted_at IS NOT NULL THEN 'promoted'
      WHEN r.reviewed_at IS NOT NULL THEN 'reviewed' ELSE 'new' END`;

type Facet = 'status' | 'rating' | 'category' | 'source';

interface ListQuery {
  projectIds: string[];
  tab: FeedbackTab;
  filters: FeedbackListFilters;
  featureCategories: Record<string, string[]>;
}

/** Builds the list selection; `skip` leaves one filter out so its facet counts every value. */
function listSelection({ projectIds, tab, filters, featureCategories }: ListQuery, skip?: Facet) {
  const where = selection({ projectIds });
  if (tab === 'feedback') {
    where.sql += " AND r.original_destination = 'feedback'";
  } else if (tab === 'ratings') {
    where.sql += ' AND r.rating IS NOT NULL';
  } else {
    where.sql +=
      ' AND EXISTS (SELECT 1 FROM json_each(?) categories, json_each(categories.value) category WHERE categories.key=r.project_id AND category.value=r.category_id)';
    where.params.push(JSON.stringify(featureCategories));
  }
  if (filters.search) {
    where.sql +=
      " AND (instr(lower(r.title), lower(?)) > 0 OR instr(lower(COALESCE(r.original_description, '')), lower(?)) > 0)";
    where.params.push(filters.search, filters.search);
  }
  if (skip !== 'status' && filters.status !== 'all') {
    where.sql += ` AND (${REVIEW}) = ?`;
    where.params.push(filters.status);
  }
  if (skip !== 'rating' && filters.rating) {
    if (filters.rating === 'none') where.sql += ' AND r.rating IS NULL';
    else {
      where.sql += ' AND r.rating = CAST(? AS INTEGER)';
      where.params.push(filters.rating);
    }
  }
  if (skip !== 'category' && filters.categoryId) {
    where.sql += " AND COALESCE(r.category_id, 'uncategorized') = ?";
    where.params.push(filters.categoryId);
  }
  if (skip !== 'source' && filters.source) {
    where.sql += ' AND r.source = ?';
    where.params.push(filters.source);
  }
  return where;
}

interface FacetRow {
  value: string | number | null;
  projectId: string;
  count: number;
}

function facets(query: ListQuery): FeedbackFacets {
  const group = (skip: Facet, column: string) => {
    const where = listSelection(query, skip);
    return getDb()
      .query<FacetRow, string[]>(
        `SELECT ${column} AS value, MIN(r.project_id) AS projectId, COUNT(*) AS count ${where.sql} GROUP BY value`
      )
      .all(...where.params);
  };
  const status: FeedbackFacets['status'] = { all: 0, new: 0, reviewed: 0, promoted: 0 };
  for (const row of group('status', REVIEW)) {
    status.all += row.count;
    if (row.value === 'new' || row.value === 'reviewed' || row.value === 'promoted')
      status[row.value] += row.count;
  }
  const ratings: FeedbackFacets['ratings'] = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, none: 0 };
  for (const row of group('rating', 'r.rating')) {
    const key = (row.value === null ? 'none' : String(row.value)) as FeedbackRatingFilter;
    if (key in ratings) ratings[key] += row.count;
  }
  return {
    status,
    ratings,
    categories: group('category', "COALESCE(r.category_id, 'uncategorized')")
      .map((row) => ({ id: String(row.value), projectId: row.projectId, count: row.count }))
      .sort((a, b) => b.count - a.count),
    sources: group('source', 'r.source')
      .map((row) => ({ source: row.value as ReportSource, count: row.count }))
      .sort((a, b) => b.count - a.count),
  };
}

function page(where: Selection, limit: number, offset = 0) {
  const db = getDb();
  const total =
    db
      .query<{ total: number }, string[]>(`SELECT COUNT(*) AS total ${where.sql}`)
      .get(...where.params)?.total ?? 0;
  const entries = db
    .query<FeedbackEntry, (string | number)[]>(
      `SELECT r.id, r.title, r.project_id AS projectId, p.name AS projectName,
    r.created_at AS createdAt, r.source, substr(r.original_description,1,500) AS message, r.rating,
    ${REVIEW} AS review,
    r.category_id AS categoryId, r.original_category_id AS originalCategoryId,
    r.original_category_label AS originalCategoryLabel, r.invitation_id AS invitationId, r.invitation_question AS invitationQuestion
    ${where.sql} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`
    )
    .all(...where.params, limit, offset);
  return { entries, total, pageSize: limit };
}

const HISTORICAL =
  " AND (r.original_destination = 'feedback' OR r.rating IS NOT NULL OR r.original_category_preset IN ('feedback', 'rating', 'feature-request'))";

export const feedbackDashboardRepo = {
  list(
    projectIds: string[],
    tab: FeedbackTab,
    filters: FeedbackListFilters,
    pageNumber: number,
    featureCategories: Record<string, string[]>
  ) {
    const query = { projectIds, tab, filters, featureCategories };
    const size = 25;
    return {
      ...page(listSelection(query), size, (pageNumber - 1) * size),
      facets: facets(query),
    };
  },

  metrics(scope: FeedbackScope, since: string, until?: string) {
    const where = selection(scope);
    where.params.push(since);
    if (until) where.params.push(until);
    return getDb()
      .query<FeedbackMetricRow, string[]>(
        `SELECT r.id, r.created_at AS createdAt, r.original_category_id AS originalCategoryId,
      r.original_category_preset AS preset, r.original_destination AS destination,r.rating,
      length(trim(COALESCE(r.original_description,''), char(9,10,11,12,13,32))) > 0 AS hasMessage,
      r.source
      ${where.sql} ${HISTORICAL} AND r.created_at >= ? ${until ? 'AND r.created_at < ?' : ''}
      ORDER BY r.created_at DESC, r.id DESC`
      )
      .all(...where.params);
  },

  options(projectIds: string[]) {
    const where = selection({ projectIds });
    const invitations = getDb()
      .query<{ id: string; projectId: string; projectName: string }, string[]>(
        `
      SELECT DISTINCT r.project_id AS projectId, p.name AS projectName, r.invitation_id AS id
      ${where.sql} ${HISTORICAL} AND r.invitation_id IS NOT NULL ORDER BY p.name,id`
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
    const where = selection(scope);
    where.sql += ' AND r.id IN (SELECT value FROM json_each(?))';
    where.params.push(JSON.stringify(ids));
    return page(where, ids.length).entries;
  },

  outstanding(projectIds: string[]) {
    const where = selection({ projectIds });
    return (
      getDb()
        .query<{ total: number }, string[]>(
          `SELECT COUNT(*) AS total ${where.sql} AND r.original_destination='feedback' AND r.promoted_at IS NULL AND r.reviewed_at IS NULL`
        )
        .get(...where.params)?.total ?? 0
    );
  },
};
