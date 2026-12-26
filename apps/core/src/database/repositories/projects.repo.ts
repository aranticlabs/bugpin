import { isRetiredWidgetSetting } from '../../utils/retired-widget-settings.js';
import { MAX_VIDEO_UPLOAD_LIMIT_MB } from '../../utils/request-limits.js';
import { getEEProjectLicenseService } from '../../utils/ee.js';
import { ProjectLicenseError } from '../../utils/project-license.js';
import { getDb } from '../database.js';
import { generateId, generateApiKey } from '../../utils/id.js';
import { hashApiKey } from '../../utils/crypto.js';
import type { CreateProjectData, ProjectDefaultAssignee } from './interfaces.js';
import type { Project, ProjectSettings } from '@shared/types';
import {
  readProjectSettings,
  reserveProjectCategories,
  storeProjectSettings,
} from './categories.repo.js';
import { portalSetting } from '../reporter-portal-sql.js';

// Database Row Type

interface ProjectRow {
  id: string;
  name: string;
  widget_profile_id: string | null;
  api_key_hash: string;
  api_key_prefix: string;
  api_key: string;
  settings: string;
  reports_count: number;
  is_active: number;
  position: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

// Row to Entity Mapping

function parseProjectSettings(json: string): ProjectSettings {
  const settings = readProjectSettings(json);
  const next: ProjectSettings = Object.fromEntries(
    Object.entries(settings).filter(([key]) => !isRetiredWidgetSetting(key))
  );
  if (next.uploadLimits?.maxVideoUploadSizeMb != null) {
    next.uploadLimits = {
      ...next.uploadLimits,
      maxVideoUploadSizeMb: Math.min(
        next.uploadLimits.maxVideoUploadSizeMb,
        MAX_VIDEO_UPLOAD_LIMIT_MB
      ),
    };
  }
  return next;
}

function mapRowToProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    widgetProfileId: row.widget_profile_id ?? null,
    apiKey: row.api_key || row.api_key_prefix, // Full key if available, otherwise prefix for legacy projects
    settings: parseProjectSettings(row.settings),
    reportsCount: row.reports_count,
    isActive: row.is_active === 1,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? undefined,
  };
}

function reserveProject(id: string) {
  const reservation = getEEProjectLicenseService()?.reserveProject(id);
  if (reservation && !reservation.success) {
    throw new ProjectLicenseError(reservation.error, reservation.code ?? 'PROJECT_LIMIT_REACHED');
  }
}

// Repository

export { CreateProjectData };

export const projectsRepo = {
  /** Whether a project, including a deactivated one unless `activeOnly` is set, enables the Reporter Portal */
  hasEnabledReporterPortal({ activeOnly = false }: { activeOnly?: boolean } = {}): boolean {
    return (
      getDb()
        .query(
          `SELECT 1 FROM projects WHERE deleted_at IS NULL ${activeOnly ? 'AND is_active = 1' : ''}
      AND ${portalSetting('projects', 'enabled')} = 1 LIMIT 1`
        )
        .get() !== null
    );
  },

  /**
   * Create a new project
   * New projects are inserted at position 0 (top of the list)
   */
  async create(data: CreateProjectData, id = generateId('proj')): Promise<Project> {
    const db = getDb();
    const apiKey = generateApiKey();
    const apiKeyHash = hashApiKey(apiKey);
    const apiKeyPrefix = apiKey.substring(0, 12);
    const now = new Date().toISOString();

    db.transaction(() => {
      reserveProject(id);

      // Shift all existing projects down by 1 position
      db.run(
        'UPDATE projects SET position = position + 1, updated_at = ? WHERE deleted_at IS NULL',
        [now]
      );

      db.run(
        `INSERT INTO projects (id, name, api_key_hash, api_key_prefix, api_key, settings, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          id,
          data.name,
          apiKeyHash,
          apiKeyPrefix,
          apiKey,
          storeProjectSettings(data.settings ?? {}),
          now,
          now,
        ]
      );
    })();

    const project = await this.findById(id);
    if (!project) {
      throw new Error('Failed to create project');
    }
    return project;
  },

  /**
   * Find a project by ID
   */
  async findById(id: string): Promise<Project | null> {
    const db = getDb();
    const row = db
      .query('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(id) as ProjectRow | null;
    return row ? mapRowToProject(row) : null;
  },

  /** Match findAll's position index order. Rowid breaks ties for override precedence. */
  async findByIds(ids: readonly string[]): Promise<Project[]> {
    if (ids.length === 0) return [];
    const rows = getDb()
      .query<ProjectRow, [string]>(
        `SELECT * FROM projects
         WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))
         ORDER BY position ASC, rowid ASC`
      )
      .all(JSON.stringify(ids));
    return rows.map(mapRowToProject);
  },

  /**
   * Find a project by API key
   * The incoming key is hashed and compared against stored hashes
   */
  async findByApiKey(apiKey: string): Promise<Project | null> {
    const db = getDb();
    const apiKeyHash = hashApiKey(apiKey);
    const row = db
      .query('SELECT * FROM projects WHERE api_key_hash = ? AND deleted_at IS NULL')
      .get(apiKeyHash) as ProjectRow | null;
    return row ? mapRowToProject(row) : null;
  },

  /** Client bundles only need potential overrides. Keep NULL and malformed settings visible to the parser. */
  async findNonDefaultSettings(): Promise<Pick<Project, 'id' | 'settings'>[]> {
    const rows = getDb()
      .query<Pick<ProjectRow, 'id' | 'settings'>, []>(
        `SELECT id, settings FROM projects
         WHERE deleted_at IS NULL AND settings IS NOT '{}'
         ORDER BY position ASC`
      )
      .all();
    return rows.map(({ id, settings }) => ({ id, settings: parseProjectSettings(settings) }));
  },

  /**
   * Find all projects
   */
  async findAll(includeDeleted = false): Promise<Project[]> {
    const db = getDb();
    const whereClause = includeDeleted ? '' : 'WHERE deleted_at IS NULL';
    const rows = db
      .query(`SELECT * FROM projects ${whereClause} ORDER BY position ASC`)
      .all() as ProjectRow[];
    return rows.map(mapRowToProject);
  },

  findDefaultAssignees(): ProjectDefaultAssignee[] {
    // Skip the stored default, but keep the same JSON parsing as findAll for overrides.
    const rows = getDb()
      .query<Pick<ProjectRow, 'id' | 'name' | 'settings'>, []>(
        `SELECT id, name, settings FROM projects
         WHERE deleted_at IS NULL AND settings IS NOT '{}'
         ORDER BY position ASC`
      )
      .all();
    const assignees: ProjectDefaultAssignee[] = [];
    for (const { id, name, settings } of rows) {
      const userId = readProjectSettings(settings).defaultAssigneeUserId;
      if (typeof userId === 'string' && userId) assignees.push({ id, name, userId });
    }
    return assignees;
  },

  /**
   * Update a project
   */
  async update(
    id: string,
    updates: Partial<Pick<Project, 'name' | 'settings' | 'isActive'>>
  ): Promise<Project | null> {
    const db = getDb();
    const now = new Date().toISOString();
    const sets: string[] = ['updated_at = ?'];
    const params: (string | number | null)[] = [now];

    if (updates.name !== undefined) {
      sets.push('name = ?');
      params.push(updates.name);
    }

    if (updates.isActive !== undefined) {
      sets.push('is_active = ?');
      params.push(updates.isActive ? 1 : 0);
    }

    db.transaction(() => {
      if (updates.settings !== undefined) {
        if (!db.query('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL').get(id)) return;
        sets.push('settings = ?');
        params.push(storeProjectSettings(updates.settings));
      }
      params.push(id);
      db.run(`UPDATE projects SET ${sets.join(', ')} WHERE id = ? AND deleted_at IS NULL`, params);
    }).immediate();

    return this.findById(id);
  },

  /**
   * Replaces the stored settings of a project with `update(current)` in one transaction, so the
   * change is based on the latest stored settings. Returns null when the project does not exist.
   */
  mutateSettings(
    id: string,
    update: (current: ProjectSettings) => ProjectSettings
  ): ProjectSettings | null {
    const db = getDb();
    return db.transaction(() => {
      const row = db
        .query('SELECT settings FROM projects WHERE id = ? AND deleted_at IS NULL')
        .get(id) as { settings: string } | null;
      if (!row) return null;
      const next = update(readProjectSettings(row.settings));
      db.run('UPDATE projects SET settings = ?, updated_at = ? WHERE id = ?', [
        storeProjectSettings(next),
        new Date().toISOString(),
        id,
      ]);
      return next;
    })();
  },

  /**
   * Soft delete a project
   */
  async delete(id: string): Promise<boolean> {
    const db = getDb();
    const now = new Date().toISOString();
    const result = db.run(
      'UPDATE projects SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
      [now, id]
    );
    return result.changes > 0;
  },

  findDeleted(id: string): Project | null {
    const row = getDb()
      .query<ProjectRow, [string]>('SELECT * FROM projects WHERE id = ? AND deleted_at IS NOT NULL')
      .get(id);
    return row ? mapRowToProject(row) : null;
  },

  restore(id: string): Project | null {
    const db = getDb();
    return db
      .transaction(() => {
        const project = this.findDeleted(id);
        if (!project) return null;
        reserveProject(id);
        reserveProjectCategories(project.settings);
        const row = db
          .query<ProjectRow, [string, string]>(
            'UPDATE projects SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL RETURNING *'
          )
          .get(new Date().toISOString(), id);
        return row ? mapRowToProject(row) : null;
      })
      .immediate();
  },

  /**
   * Regenerate API key for a project
   */
  async regenerateApiKey(id: string): Promise<Project | null> {
    const db = getDb();
    const newApiKey = generateApiKey();
    const apiKeyHash = hashApiKey(newApiKey);
    const apiKeyPrefix = newApiKey.substring(0, 12);
    const now = new Date().toISOString();

    const result = db.run(
      'UPDATE projects SET api_key_hash = ?, api_key_prefix = ?, api_key = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      [apiKeyHash, apiKeyPrefix, newApiKey, now, id]
    );

    if (result.changes > 0) {
      return this.findById(id);
    }
    return null;
  },

  /**
   * Count all projects
   */
  async count(): Promise<number> {
    const db = getDb();
    const result = db
      .query('SELECT COUNT(*) as count FROM projects WHERE deleted_at IS NULL')
      .get() as { count: number };
    return result.count;
  },

  /**
   * Reorder projects based on array of IDs
   * Position is assigned based on index in the array (0, 1, 2, ...)
   */
  async reorder(projectIds: string[]): Promise<void> {
    const db = getDb();
    const now = new Date().toISOString();

    // Update positions in a transaction-like manner using a prepared statement
    const stmt = db.prepare(
      'UPDATE projects SET position = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
    );

    for (let i = 0; i < projectIds.length; i++) {
      stmt.run(i, now, projectIds[i]);
    }
  },

  /**
   * Check if all project IDs exist
   */
  async existsAll(projectIds: string[]): Promise<boolean> {
    const db = getDb();
    const placeholders = projectIds.map(() => '?').join(', ');
    const result = db
      .query(
        `SELECT COUNT(*) as count FROM projects WHERE id IN (${placeholders}) AND deleted_at IS NULL`
      )
      .get(...projectIds) as { count: number };
    return result.count === projectIds.length;
  },
};
