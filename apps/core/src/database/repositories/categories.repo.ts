import type { CategoryItem, CategoryPreset } from '@shared/categories';
import { getDb } from '../database.js';

type Preset = Pick<CategoryItem, 'id' | 'preset'>;

export const categoriesRepo = {
  lockPreset(id: string | undefined, preset: CategoryPreset | undefined): void {
    if (id === undefined && preset === undefined) return;
    if (!id || !preset) throw new Error('Incomplete category preset');
    const result = getDb().run(
      'INSERT INTO category_preset_locks (id, preset) VALUES (?, ?) ON CONFLICT(id) DO NOTHING',
      [id, preset]
    );
    if (!result.changes && this.lockedPreset(id) !== preset) {
      throw new Error('Category preset conflicts with the first submission');
    }
  },

  lockedPreset(id: string): CategoryPreset | undefined {
    return getDb()
      .query<{ preset: CategoryPreset }, [string]>(
        'SELECT preset FROM category_preset_locks WHERE id = ?'
      )
      .get(id)?.preset;
  },

  // Deleted projects can be restored with the same category IDs.
  presetConstraints(excludeProjectId?: string): Preset[] {
    return getDb()
      .query<Preset, [string | null]>(
        `SELECT id, preset FROM category_preset_locks
         UNION
         SELECT item.value ->> '$.id', item.value ->> '$.preset'
         FROM projects p, json_each(coalesce(
           p.settings -> '$.categories.categories', p.settings -> '$.archivedCategories'
         )) item
         WHERE p.id IS NOT ?`
      )
      .all(excludeProjectId ?? null);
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
