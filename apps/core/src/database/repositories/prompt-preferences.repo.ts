import { getDb } from '../database.js';
import type { PromptPreferences } from '@shared/prompts';

export const promptPreferencesRepo = {
  update(
    projectId: string,
    visitorKey: string,
    merge: (current: PromptPreferences | null) => PromptPreferences
  ): PromptPreferences {
    const db = getDb();
    return db
      .transaction(() => {
        const row = db
          .query<{ preferences: string }, [string, string]>(
            'SELECT preferences FROM widget_prompt_preferences WHERE project_id = ? AND visitor_key = ?'
          )
          .get(projectId, visitorKey);
        const next = merge(row ? JSON.parse(row.preferences) : null);
        db.run(
          `INSERT INTO widget_prompt_preferences (project_id, visitor_key, preferences)
          VALUES (?, ?, ?)
          ON CONFLICT(project_id, visitor_key) DO UPDATE SET preferences = excluded.preferences`,
          [projectId, visitorKey, JSON.stringify(next)]
        );
        return next;
      })
      .immediate();
  },
};
