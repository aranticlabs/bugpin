import { getDb } from '../database.js';

const pending =
  "r.original_destination = 'feedback' AND r.promoted_at IS NULL AND p.deleted_at IS NULL";
const tables = 'reports r JOIN projects p ON p.id = r.project_id';

export const feedbackReviewRepo = {
  outstanding(projectId?: string) {
    // Unpromoted feedback has NULL workflow status (migration 027), which is indexed.
    return getDb()
      .query<{ projectId: string; count: number }, string[]>(
        `SELECT r.project_id AS projectId, COUNT(*) AS count FROM ${tables}
         WHERE ${pending} AND r.status IS NULL AND r.reviewed_at IS NULL ${projectId ? 'AND r.project_id = ?' : ''}
         GROUP BY r.project_id`
      )
      .all(...(projectId ? [projectId] : []));
  },

  pending(ids: string[]) {
    return getDb()
      .query<{ id: string; projectId: string }, string[]>(
        `SELECT r.id, r.project_id AS projectId FROM ${tables}
         WHERE ${pending} AND r.id IN (${ids.map(() => '?').join(',')})`
      )
      .all(...ids);
  },

  setReviewed(id: string, reviewer: string | null): boolean {
    const at = reviewer ? new Date().toISOString() : null;
    return (
      getDb().run(
        `UPDATE reports SET reviewed_at = ?, reviewed_by = ?
       WHERE id = ? AND original_destination = 'feedback' AND promoted_at IS NULL
       AND reviewed_at IS ${reviewer ? '' : 'NOT '}NULL`,
        [at, reviewer, id]
      ).changes === 1
    );
  },
};
