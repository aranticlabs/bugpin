import { getDb } from '../database.js';

export const categoriesRepo = {
  lockPreset(id?: string): void {
    if (id) getDb().run('INSERT OR IGNORE INTO category_preset_locks (id) VALUES (?)', [id]);
  },

  lockedIds(): string[] {
    return getDb()
      .query<{ id: string }, []>('SELECT id FROM category_preset_locks')
      .all()
      .map((row) => row.id);
  },

  referencedIds(projectId?: string): Set<string> {
    const scope = projectId ? 'WHERE project_id = ?' : '';
    const rows = getDb()
      .query<{ id: string | null }, string[]>(
        `SELECT category_id AS id FROM reports ${scope}
       UNION SELECT original_category_id AS id FROM reports ${scope}`
      )
      .all(...(projectId ? [projectId, projectId] : []));
    return new Set(rows.flatMap((row) => (row.id ? [row.id] : [])));
  },
};
