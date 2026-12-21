import type { Database } from 'bun:sqlite';
import {
  categoryForm,
  defaultCategorySettings,
  matchesPresetDestination,
  type CatalogCategory,
  type CategoryCatalog,
  type CategoryItem,
  type CategorySettings,
  type CategoryDestinationLock,
} from '@shared/categories';
import {
  DEFAULT_UPLOAD_LIMITS,
  defaultWidgetProfileConfig,
  widgetProfileIssues,
  type WidgetProfileConfig,
} from '@shared/widget-profiles';
import { SUPPORTED_LOCALES } from '@shared/types';
import { generateId } from '../utils/id.js';
import { logger } from '../utils/logger.js';
import { reserveDestinations } from './category-destinations.js';
import {
  GLOBAL_KEYS,
  PROJECT_KEYS,
  UPLOAD_LIMIT_KEYS,
  globalLimits,
  legacyProfile,
  uploadOverrides,
  type GlobalControls,
  type ProjectControls,
} from './legacy-widget-settings.js';

interface RawProject {
  id: string;
  name: string;
  settings: string | null;
}

interface LegacyProject extends ProjectControls {
  categories?: CategorySettings;
  archivedCategories?: CategoryItem[];
}

function readObject<T>(json: string, scope: string): T {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (cause) {
    throw new Error(`Invalid settings JSON for ${scope}`, { cause });
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid settings object for ${scope}`);
  }
  return value as T;
}

function readSetting(db: Database, key: string): string | undefined {
  return db.query<{ value: string }, [string]>('SELECT value FROM settings WHERE key = ?').get(key)
    ?.value;
}

function readGlobal(db: Database): GlobalControls {
  const settings: GlobalControls = {};
  for (const [key, field] of Object.entries(GLOBAL_KEYS)) {
    const value = readSetting(db, key);
    if (value !== undefined) Object.assign(settings, { [field]: readObject(value, key) });
  }
  return settings;
}

function historicalQuestion(): CategoryItem {
  return {
    id: 'question',
    preset: 'custom',
    label: 'Question',
    description: 'Ask us about the product.',
    color: 'emerald',
    icon: 'question',
    destination: 'reports',
    public: false,
    ...categoryForm('custom'),
  };
}

function convertItems(
  items: CategoryItem[],
  referenced: boolean,
  scope: string
): CatalogCategory[] {
  const ids = new Set<string>();
  const result: CatalogCategory[] = [];
  for (const { public: portalVisible, ...item } of items) {
    if (ids.has(item.id) || typeof portalVisible !== 'boolean' || !item.preset) {
      throw new Error(`${scope}: invalid or duplicate category "${item.id}"`);
    }
    ids.add(item.id);
    // The retired built-in used the custom preset. Copies have independent IDs.
    if (item.id === 'question') {
      if (referenced) result.push({ ...item, archived: true, portalVisible });
    } else result.push({ ...item, portalVisible });
  }
  return result;
}

function convertCatalog(
  db: Database,
  settings: CategorySettings,
  referenced: boolean,
  scope: string
): CategoryCatalog {
  const categories = convertItems(settings.categories, referenced, scope);
  reserveDestinations(db, categories, scope);
  const visible = categories.filter((item) => item.portalVisible && !item.archived);
  if (!visible.length) throw new Error(`${scope}: select an active public form before upgrading`);
  const defaultCategoryId = visible.some((item) => item.id === settings.defaultCategoryId)
    ? settings.defaultCategoryId
    : visible[0].id;
  return { defaultCategoryId, categories };
}

function checkProfile(scope: string, config: WidgetProfileConfig, catalog: CategoryCatalog) {
  const issues = widgetProfileIssues(config, { projects: [], defaultCatalog: catalog });
  if (issues.length) throw new Error(`${scope}: invalid widget forms ${JSON.stringify(issues)}`);
}

function addProfile(
  db: Database,
  profile: WidgetProfileConfig,
  catalog: CategoryCatalog,
  base: string,
  options: { isDefault?: boolean; projectId?: string } = {}
) {
  let name = base;
  let suffix = 2;
  while (db.query('SELECT 1 FROM widget_profiles WHERE name = ?').get(name))
    name = `${base} (${suffix++})`;
  checkProfile(name, profile, catalog);
  const id = generateId('wpf');
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO widget_profiles (id, name, config, is_default, created_from_project_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      name,
      JSON.stringify(profile),
      options.isDefault ? 1 : 0,
      options.projectId ?? null,
      now,
      now,
    ]
  );
  return id;
}

function hasWidgetOverrides(settings: LegacyProject): boolean {
  return (
    !!settings.categories ||
    PROJECT_KEYS.some((key) =>
      key === 'screenshot'
        ? Object.entries(settings.screenshot ?? {}).some(
            ([field, value]) => value != null && !Object.hasOwn(DEFAULT_UPLOAD_LIMITS, field)
          )
        : settings[key] != null
    )
  );
}

function reserveHistoricalDestinations(db: Database): void {
  // Current catalogs take precedence. For retired IDs, use the most recent submission.
  db.exec(`INSERT INTO category_destination_locks (id, destination)
    SELECT original_category_id, original_destination FROM (
      SELECT original_category_id, original_destination,
        row_number() OVER (PARTITION BY original_category_id ORDER BY julianday(created_at) DESC, id DESC) AS position
      FROM reports WHERE original_category_id IS NOT NULL
    ) WHERE position = 1
    ON CONFLICT(id) DO NOTHING`);
  const conflicts = db
    .query(
      `SELECT r.id AS reportId, l.id AS categoryId,
      r.original_destination AS originalDestination, l.destination AS lockedDestination,
      count(*) OVER () AS total
    FROM reports r JOIN category_destination_locks l ON l.id = r.original_category_id
    WHERE r.original_destination <> l.destination
    ORDER BY r.id LIMIT 20`
    )
    .all();
  if (conflicts.length) {
    logger.warn(
      'Historical submissions retain destinations that differ from current category locks',
      { conflicts }
    );
  }
}

export function migrateWidgetProfiles(db: Database, sql: string): void {
  if (
    db
      .query(
        `SELECT 1 FROM sqlite_schema WHERE name IN ('widget_profiles', 'category_destination_locks')
    UNION ALL SELECT 1 FROM pragma_table_info('projects') WHERE name = 'widget_profile_id'`
      )
      .get()
  ) {
    throw new Error(
      'Incomplete widget profile migration. Check the migration ledger and restore a verified pre-upgrade backup before retrying.'
    );
  }
  const global = readGlobal(db);
  const projects = db
    .query<RawProject, []>('SELECT id, name, settings FROM projects ORDER BY id')
    .all();
  const rawCatalog = readSetting(db, 'categories');
  const referenced = !!db
    .query(
      `SELECT 1 FROM reports WHERE category_id = 'question' OR original_category_id = 'question' LIMIT 1`
    )
    .get();
  const original =
    rawCatalog === undefined
      ? defaultCategorySettings()
      : readObject<CategorySettings>(rawCatalog, 'global categories');
  if (rawCatalog === undefined && referenced) original.categories.push(historicalQuestion());

  db.exec(sql);
  const catalog = convertCatalog(db, original, referenced, 'Global catalog');
  const profile = legacyProfile(global, catalog);
  // Existing catalogs can combine purposes and use custom forms. Keep those selections intact.
  if (rawCatalog === undefined) {
    addProfile(db, profile, catalog, 'Bug Report', { isDefault: true });
    const { forms, invitations } = defaultWidgetProfileConfig(['feedback'], catalog).feedback;
    const feedback = { ...profile.feedback, enabled: true, forms, invitations };
    addProfile(
      db,
      { ...profile, reports: { ...profile.reports, enabled: false }, feedback },
      catalog,
      'Feedback'
    );
    addProfile(db, { ...profile, feedback }, catalog, 'Bug Report & Feedback');
  } else {
    addProfile(db, profile, catalog, 'Default', { isDefault: true });
  }
  const updates = projects.map((row) => {
    const scope = `Project "${row.name}" (${row.id})`;
    const settings = readObject<LegacyProject>(row.settings ?? '{}', scope);
    const customized = hasWidgetOverrides(settings);
    const categories =
      settings.categories && convertCatalog(db, settings.categories, referenced, scope);
    const archivedCategories =
      settings.archivedCategories && convertItems(settings.archivedCategories, referenced, scope);
    if (archivedCategories) reserveDestinations(db, archivedCategories, scope);
    const effective = categories ?? catalog;
    let id: string | null = null;
    let limits;
    try {
      if (customized)
        id = addProfile(
          db,
          legacyProfile(global, effective, settings),
          effective,
          row.name.trim() || 'Default',
          { projectId: row.id }
        );
      else checkProfile(scope, profile, effective);
      limits = uploadOverrides(settings);
    } catch (error) {
      throw new Error(`${scope}: ${String(error)}`, { cause: error });
    }
    const next = {
      ...settings,
      categories,
      archivedCategories,
      ...(Object.keys(limits).length ? { uploadLimits: limits } : {}),
      ...(settings.language?.defaultLanguage
        ? { correspondenceLanguage: settings.language.defaultLanguage }
        : {}),
    };
    for (const key of PROJECT_KEYS) delete next[key];
    return { projectId: row.id, id, settings: JSON.stringify(next) };
  });

  reserveHistoricalDestinations(db);
  const save = db.query(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  save.run('categories', JSON.stringify(catalog));
  save.run('upload_limits', JSON.stringify(globalLimits(global)));
  save.run('correspondence_language', JSON.stringify(profile.language.defaultLanguage));
  const update = db.query('UPDATE projects SET settings = ?, widget_profile_id = ? WHERE id = ?');
  for (const row of updates) update.run(row.settings, row.id, row.projectId);
  for (const key of Object.keys(GLOBAL_KEYS)) db.run('DELETE FROM settings WHERE key = ?', [key]);
}

export function widgetProfilesSatisfied(db: Database): boolean {
  try {
    return verifyWidgetProfiles(db);
  } catch (cause) {
    throw new Error(
      `Cannot verify widget profile migration. Check the migration ledger and verified pre-upgrade backup. ${String(cause)}`,
      { cause }
    );
  }
}

function verifyWidgetProfiles(db: Database): boolean {
  if (
    !db
      .query(
        `SELECT 1 FROM pragma_foreign_key_list('projects') WHERE "from" = 'widget_profile_id'
      AND "table" = 'widget_profiles' AND on_delete = 'RESTRICT'`
      )
      .get() ||
    !db
      .query(
        `SELECT 1 FROM pragma_index_list('widget_profiles') WHERE name = 'widget_profiles_single_default'
      AND "unique" = 1 AND partial = 1`
      )
      .get() ||
    !db
      .query(
        `SELECT 1 FROM pragma_foreign_key_list('widget_profiles')
      WHERE "from" = 'created_from_project_id' AND "table" = 'projects' AND on_delete = 'SET NULL'`
      )
      .get() ||
    !db
      .query(
        `SELECT 1 FROM pragma_index_info('projects_widget_profile') WHERE name = 'widget_profile_id'`
      )
      .get() ||
    !db
      .query(
        "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'category_destination_locks'"
      )
      .get() ||
    Object.keys(GLOBAL_KEYS).some((key) => readSetting(db, key) !== undefined)
  )
    return false;
  const limits = readSetting(db, 'upload_limits');
  const locale = readSetting(db, 'correspondence_language');
  if (!limits || !locale || !SUPPORTED_LOCALES.includes(JSON.parse(locale))) return false;
  const uploads = readObject<Record<string, unknown>>(limits, 'upload_limits');
  if (!UPLOAD_LIMIT_KEYS.every((key) => Number.isInteger(uploads[key]))) return false;
  const raw = readSetting(db, 'categories');
  if (!raw) return false;
  const catalog = readObject<CategoryCatalog>(raw, 'categories');
  const locks = new Map(
    db
      .query<CategoryDestinationLock, []>('SELECT id, destination FROM category_destination_locks')
      .all()
      .map((row) => [row.id, row.destination])
  );
  function valid(items: CatalogCategory[]) {
    return items.every(
      (item) =>
        typeof item.portalVisible === 'boolean' &&
        !('public' in item) &&
        matchesPresetDestination(item) &&
        locks.get(item.id) === item.destination
    );
  }
  const profiles = db
    .query<{ id: string; config: string; is_default: number }, []>(
      'SELECT id, config, is_default FROM widget_profiles'
    )
    .all();
  const configs = new Map(
    profiles.map((row) => [row.id, readObject<WidgetProfileConfig>(row.config, row.id)])
  );
  const defaults = profiles.filter((row) => row.is_default);
  if (defaults.length !== 1 || !valid(catalog.categories)) return false;
  const defaultId = defaults[0].id;
  checkProfile('Default', configs.get(defaultId)!, catalog);
  for (const row of db
    .query<RawProject & { widget_profile_id: string | null }, []>(
      'SELECT id, name, settings, widget_profile_id FROM projects'
    )
    .iterate()) {
    const settings = readObject<
      ProjectControls & { categories?: CategoryCatalog; archivedCategories?: CatalogCategory[] }
    >(row.settings ?? '{}', row.id);
    if (PROJECT_KEYS.some((key) => key in settings) || !valid(settings.archivedCategories ?? []))
      return false;
    const effective = settings.categories ?? catalog;
    const config = configs.get(row.widget_profile_id ?? defaultId);
    if (!config || !valid(effective.categories)) return false;
    checkProfile(row.name, config, effective);
  }
  return true;
}
