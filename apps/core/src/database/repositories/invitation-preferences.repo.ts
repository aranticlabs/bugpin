import { getDb } from '../database.js';
import type { InvitationPreferences } from '@shared/widget-invitations';

export const invitationPreferencesRepo = {
  update(
    projectId: string,
    visitorKey: string,
    merge: (current: InvitationPreferences | null) => InvitationPreferences
  ): InvitationPreferences {
    const db = getDb();
    return db
      .transaction(() => {
        const row = db
          .query<{ preferences: string }, [string, string]>(
            'SELECT preferences FROM widget_invitation_preferences WHERE project_id = ? AND visitor_key = ?'
          )
          .get(projectId, visitorKey);
        const next = merge(row ? JSON.parse(row.preferences) : null);
        db.run(
          `INSERT INTO widget_invitation_preferences (project_id, visitor_key, preferences)
          VALUES (?, ?, ?)
          ON CONFLICT(project_id, visitor_key) DO UPDATE SET preferences = excluded.preferences`,
          [projectId, visitorKey, JSON.stringify(next)]
        );
        return next;
      })
      .immediate();
  },
};
