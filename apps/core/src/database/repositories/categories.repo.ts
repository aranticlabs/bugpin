import {
  toCategoryCatalog,
  type CategoryCatalog,
  type CategoryDestinationLock,
  type CategoryItem,
  type CategoryPreset,
  type CategorySettings,
} from '@shared/categories';
import type { ProjectSettings } from '@shared/types';
import { reserveDestinations } from '../category-destinations.js';
import { getDb } from '../database.js';

type Preset = Pick<CategoryItem, 'id' | 'preset'> & { projectName: string | null };

const PROJECT_CATEGORIES = `FROM projects p, json_each(coalesce(
  p.settings -> '$.categories.categories', p.settings -> '$.archivedCategories'
)) item`;

export function readProjectSettings(json: string): ProjectSettings {
  return JSON.parse(json) as ProjectSettings;
}

export function reserveProjectCategories(settings: ProjectSettings): void {
  const { categories, archivedCategories } = settings;
  if (categories) reserveDestinations(getDb(), categories.categories, 'Project categories');
  if (archivedCategories)
    reserveDestinations(getDb(), archivedCategories, 'Archived project categories');
}

export function storeProjectSettings(settings: ProjectSettings): string {
  const { categories, archivedCategories } = settings;
  const stored = {
    ...settings,
    categories: categories && toCategoryCatalog(categories),
    archivedCategories:
      archivedCategories &&
      toCategoryCatalog({ categories: archivedCategories, defaultCategoryId: '' }).categories,
  };
  reserveProjectCategories(stored);
  return JSON.stringify(stored);
}

export function storeSetting(key: string, value: unknown): string {
  if (key !== 'categories') return JSON.stringify(value);
  const catalog = toCategoryCatalog(value as CategoryCatalog | CategorySettings);
  reserveDestinations(getDb(), catalog.categories, 'Global categories');
  return JSON.stringify(catalog);
}

export const categoriesRepo = {
  destinationLocks(): CategoryDestinationLock[] {
    return getDb()
      .query<CategoryDestinationLock, []>('SELECT id, destination FROM category_destination_locks')
      .all();
  },

  lockedDestination(id: string) {
    return getDb()
      .query<CategoryDestinationLock, [string]>(
        'SELECT id, destination FROM category_destination_locks WHERE id = ?'
      )
      .get(id)?.destination;
  },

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

  presetConstraints(excludeProjectId?: string): Preset[] {
    return getDb()
      .query<Preset, [string | null]>(
        `SELECT id, preset, NULL AS projectName FROM category_preset_locks
         UNION ALL
         SELECT item.value ->> '$.id', item.value ->> '$.preset', p.name
         ${PROJECT_CATEGORIES}
         WHERE p.deleted_at IS NULL AND p.id IS NOT ?`
      )
      .all(excludeProjectId ?? null);
  },

  deletedProjectCategoryIds(): Set<string> {
    const rows = getDb()
      .query<{ id: string }, []>(
        `SELECT DISTINCT item.value ->> '$.id' AS id
         ${PROJECT_CATEGORIES} WHERE p.deleted_at IS NOT NULL`
      )
      .all();
    return new Set(rows.map(({ id }) => id));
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
