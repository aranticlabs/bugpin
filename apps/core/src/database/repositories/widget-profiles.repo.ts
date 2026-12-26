import { toCategoryCatalog, type CategoryCatalog } from '@shared/categories';
import {
  enabledPurposes,
  normalizeWidgetProfileConfig,
  widgetProfileUsage,
  type WidgetProfile,
  type WidgetProfileUsage,
} from '@shared/widget-profiles';
import { generateId } from '../../utils/id.js';
import { getDb } from '../database.js';
import type { IWidgetProfilesRepository } from './interfaces.js';

interface ProfileRow {
  id: string;
  name: string;
  config: string;
  is_default: number;
  created_from_project_id: string | null;
  created_at: string;
  updated_at: string;
}

function fromRow(row: ProfileRow): WidgetProfile {
  return {
    id: row.id,
    name: row.name,
    config: normalizeWidgetProfileConfig(JSON.parse(row.config)),
    isDefault: row.is_default === 1,
    createdFromProjectId: row.created_from_project_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function revision(previous: string) {
  return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
}

function assignments(includeDeleted: boolean) {
  return getDb()
    .query<
      { id: string; name: string; widgetProfileId: string | null; deletedAt: string | null },
      []
    >(
      `SELECT id, name, widget_profile_id AS widgetProfileId, deleted_at AS deletedAt FROM projects
     ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'} ORDER BY position, name, id`
    )
    .all();
}

export const widgetProfilesRepo: IWidgetProfilesRepository = {
  transaction(work) {
    return getDb().transaction(work).immediate();
  },

  findAll() {
    return getDb()
      .query<ProfileRow, []>('SELECT * FROM widget_profiles ORDER BY is_default DESC, name')
      .all()
      .map(fromRow);
  },

  summaries() {
    const all = assignments(true);
    const profiles = this.findAll();
    const defaultId = profiles.find((profile) => profile.isDefault)?.id;
    const projectsByProfile = Map.groupBy(
      all.filter((project) => project.deletedAt === null),
      (project) => project.widgetProfileId ?? defaultId
    );
    const deletedPinsByProfile = Map.groupBy(
      all.filter((project) => project.deletedAt !== null && project.widgetProfileId !== null),
      (project) => project.widgetProfileId
    );
    return profiles.map(({ config, ...profile }) => ({
      ...profile,
      enabledPurposes: enabledPurposes(config),
      launcherMode: config.launcherMode,
      combinedLauncher: config.combinedLauncher,
      reports: { forms: config.reports.forms, launcher: config.reports.launcher },
      feedback: { forms: config.feedback.forms, launcher: config.feedback.launcher },
      invitationsEnabled:
        config.feedback.enabled &&
        config.feedback.invitations.invitations.some((item) => item.enabled),
      usage: widgetProfileUsage(profile, projectsByProfile.get(profile.id) ?? []),
      deletedPinNames: deletedPinsByProfile.get(profile.id)?.map((project) => project.name) ?? [],
    }));
  },

  findById(id) {
    const row = getDb()
      .query<ProfileRow, [string]>('SELECT * FROM widget_profiles WHERE id = ?')
      .get(id);
    return row ? fromRow(row) : null;
  },

  findDefault() {
    const row = getDb()
      .query<ProfileRow, []>('SELECT * FROM widget_profiles WHERE is_default = 1')
      .get();
    if (!row) throw new Error('Missing default widget profile');
    return fromRow(row);
  },

  catalogs(projectId) {
    const db = getDb();
    const stored = db
      .query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'categories'")
      .get();
    const global = toCategoryCatalog(stored ? JSON.parse(stored.value) : undefined);
    const params: [] | [string] = projectId === undefined ? [] : [projectId];
    const projects = db
      .query<
        {
          projectId: string;
          projectName: string;
          widgetProfileId: string | null;
          deletedAt: string | null;
          categories: string | null;
        },
        typeof params
      >(
        `SELECT id AS projectId, name AS projectName, widget_profile_id AS widgetProfileId,
      deleted_at AS deletedAt, json_extract(settings, '$.categories') AS categories
      FROM projects ${params.length ? 'WHERE id = ?' : 'ORDER BY position, name, id'}`
      )
      .all(...params)
      .map(({ categories, ...row }) => ({
        ...row,
        catalog: categories ? toCategoryCatalog(JSON.parse(categories) as CategoryCatalog) : global,
        inheritsCatalog: !categories,
      }));
    return { global, projects };
  },

  usage(id, includeDeleted = false): WidgetProfileUsage[] {
    const profile = this.findById(id);
    return profile ? widgetProfileUsage(profile, assignments(includeDeleted)) : [];
  },

  create(data) {
    const db = getDb();
    return this.transaction(() => {
      const now = new Date().toISOString();
      const id = generateId('wpf');
      db.run(
        `INSERT INTO widget_profiles (id, name, config, created_from_project_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
        [
          id,
          data.name,
          JSON.stringify(normalizeWidgetProfileConfig(data.config)),
          data.createdFromProjectId ?? data.assignToProjectId ?? null,
          now,
          now,
        ]
      );
      if (data.assignToProjectId !== undefined && !this.assign(data.assignToProjectId, id)) {
        throw new Error('Cannot assign widget profile to a missing or deleted project');
      }
      return this.findById(id)!;
    });
  },

  update(id, data) {
    if (!Number.isFinite(Date.parse(data.expectedUpdatedAt))) return null;
    const row = getDb()
      .query<ProfileRow, [string, string, string, string, string]>(
        `UPDATE widget_profiles SET name = ?, config = ?, updated_at = ?
       WHERE id = ? AND updated_at = ? RETURNING *`
      )
      .get(
        data.name,
        JSON.stringify(normalizeWidgetProfileConfig(data.config)),
        revision(data.expectedUpdatedAt),
        id,
        data.expectedUpdatedAt
      );
    return row ? fromRow(row) : null;
  },

  setDefault(id) {
    return this.transaction(() => {
      const current = this.findDefault();
      if (id === current.id) return current;
      const next = this.findById(id);
      if (!next) throw new Error('Widget profile not found');
      const set = getDb().query('UPDATE widget_profiles SET is_default = ? WHERE id = ?');
      set.run(0, current.id);
      if (set.run(1, id).changes !== 1) throw new Error('Cannot set default widget profile');
      return this.findDefault();
    });
  },

  assign(projectId, profileId) {
    return (
      getDb().run(
        'UPDATE projects SET widget_profile_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
        [profileId, new Date().toISOString(), projectId]
      ).changes === 1
    );
  },

  delete(id, reassignTo) {
    return this.transaction(() => {
      const db = getDb();
      const profile = this.findById(id);
      if (!profile || profile.isDefault || reassignTo === id) return false;
      if (reassignTo !== undefined) {
        if (reassignTo !== null && !this.findById(reassignTo)) return false;
        db.run(
          'UPDATE projects SET widget_profile_id = ?, updated_at = ? WHERE widget_profile_id = ?',
          [reassignTo, new Date().toISOString(), id]
        );
      } else if (db.query('SELECT 1 FROM projects WHERE widget_profile_id = ?').get(id))
        return false;
      if (!db.run('DELETE FROM widget_profiles WHERE id = ? AND is_default = 0', [id]).changes) {
        throw new Error('Cannot delete widget profile');
      }
      return true;
    });
  },
};
