import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultCategorySettings, type CategoryCatalog } from '@shared/categories';
import { DEFAULT_UPLOAD_LIMITS, effectiveForms } from '@shared/widget-profiles';
import { SUPPORTED_LOCALES } from '@shared/types';
import { logger } from '../../src/utils/logger';
import { config } from '../../src/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../src/database/database';
import { MigrationRunner } from '../../src/database/migration-runner';
import { widgetProfilesSatisfied } from '../../src/database/widget-profiles-migration';
import { widgetProfilesRepo as profiles } from '../../src/database/repositories/widget-profiles.repo';
import { projectsRepo } from '../../src/database/repositories/projects.repo';
import { settingsRepo } from '../../src/database/repositories/settings.repo';
import { categoriesRepo } from '../../src/database/repositories/categories.repo';
import { resolveLauncherText } from '../../src/utils/resolve-launcher-text';

const original = { ...config };
let directory: string;
let db: Database;

beforeEach(async () => {
  closeDatabase();
  directory = mkdtempSync(join(tmpdir(), 'bugpin-widgets-'));
  const migrationsDir = join(directory, 'before');
  mkdirSync(migrationsDir);
  for (const file of readdirSync(original.migrationsDir)) {
    if (file.endsWith('.sql') && file < '030')
      copyFileSync(join(original.migrationsDir, file), join(migrationsDir, file));
  }
  Object.assign(config, {
    migrationsDir,
    dataDir: directory,
    dbPath: join(directory, 'fixture.db'),
    screenshotsDir: directory,
    attachmentsDir: directory,
    brandingDir: directory,
    avatarsDir: directory,
  });
  await initDatabase();
  await initSchema();
  await runMigrations();
  db = getDb();
});

afterEach(() => {
  closeDatabase();
  Object.assign(config, original);
  rmSync(directory, { recursive: true, force: true });
});

function migrate() {
  new MigrationRunner(db, original.migrationsDir).run();
}

function setting(key: string, value: unknown) {
  db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
}

function project(id: string, settings: unknown, name = id) {
  db.run(
    'INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings) VALUES (?, ?, ?, ?, ?)',
    [id, name, id, id, JSON.stringify(settings)]
  );
}

function assigned(id: string) {
  const row = db
    .query<{ widget_profile_id: string | null }, [string]>(
      'SELECT widget_profile_id FROM projects WHERE id = ?'
    )
    .get(id);
  return row?.widget_profile_id ? profiles.findById(row.widget_profile_id) : null;
}

function question(id = 'question') {
  return {
    ...defaultCategorySettings().categories[1],
    id,
    label: 'Question',
    icon: 'question' as const,
    preset: 'custom' as const,
  };
}

it('seeds all three starter profiles once and preserves inheritance across restarts', async () => {
  project('plain', { security: { allowedOrigins: ['https://example.test'] }, language: null });
  migrate();
  const first = profiles.findDefault();
  expect(first).toMatchObject({ name: 'Bug Report', isDefault: true, createdFromProjectId: null });
  expect(first.config.reports.forms).toEqual({
    categoryIds: ['bug-report'],
    defaultCategoryId: 'bug-report',
  });
  expect(first.config.feedback.enabled).toBe(false);
  const [, combined, feedback] = profiles.findAll();
  expect(feedback).toMatchObject({
    name: 'Feedback',
    isDefault: false,
    createdFromProjectId: null,
    config: {
      reports: { enabled: false },
      feedback: {
        enabled: true,
        launcher: { buttonIcon: 'message-square' },
        forms: { categoryIds: ['feedback', 'rating'], defaultCategoryId: 'feedback' },
        invitations: { invitations: [] },
      },
    },
  });
  expect(profiles.usage(feedback.id)).toEqual([]);
  expect(combined).toMatchObject({
    name: 'Bug Report & Feedback',
    isDefault: false,
    createdFromProjectId: null,
    config: { launcherMode: 'combined', combinedLauncher: { visible: true } },
  });
  expect(combined.config).toEqual({ ...first.config, feedback: feedback.config.feedback });
  expect(profiles.usage(combined.id)).toEqual([]);
  expect(
    profiles
      .catalogs()
      .global.categories.filter((c) => c.portalVisible)
      .map((c) => c.id)
  ).toEqual(['bug-report']);
  expect(first.config.combinedLauncher).toMatchObject({
    buttonShape: 'round',
    buttonIconSize: 24,
    tooltipEnabled: true,
  });
  expect(assigned('plain')).toBeNull();
  expect(await settingsRepo.getAll()).toMatchObject({
    uploadLimits: DEFAULT_UPLOAD_LIMITS,
    correspondenceLanguage: 'en',
  });
  expect(categoriesRepo.destinationLocks()).toHaveLength(4);
  expect(widgetProfilesSatisfied(db)).toBe(true);
  migrate();
  expect(profiles.findAll()).toEqual([first, combined, feedback]);
  db.run("DELETE FROM migrations WHERE name = '030_widget_profiles.sql'");
  migrate();
  expect(profiles.findAll()).toEqual([first, combined, feedback]);
  db.run("DELETE FROM category_destination_locks WHERE id = 'rating'");
  expect(widgetProfilesSatisfied(db)).toBe(false);
});

it('does not recreate deleted starter profiles when restarting', () => {
  migrate();
  const [first, combined, feedback] = profiles.findAll();
  expect(profiles.delete(feedback.id)).toBe(true);
  expect(profiles.delete(combined.id)).toBe(true);
  migrate();
  expect(profiles.findAll()).toEqual([first]);
});

it('pins identical explicit overrides, including a deleted project, and preserves unrelated fields', async () => {
  const custom = { widgetLauncherButton: { buttonIconSize: 24 }, notifyReporter: false };
  project('a', custom, 'Feedback');
  project('b', custom, 'feedback');
  project('c', { activityCapture: true }, 'Bug Report & Feedback');
  project('d', { categories: defaultCategorySettings() });
  project('e', { invitationOverrides: { invitations: [] } });
  project('f', { notifyReporter: false });
  db.exec("UPDATE projects SET deleted_at = '2026-01-01' WHERE id = 'b'");
  migrate();
  expect(profiles.findAll()).toHaveLength(8);
  expect(assigned('c')?.name).toBe('Bug Report & Feedback (2)');
  expect(assigned('a')?.name).toBe('Feedback (2)');
  expect(assigned('b')?.name).toBe('feedback (3)');
  expect(assigned('a')?.id).not.toBe(assigned('b')?.id);
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    expect(assigned(id)?.createdFromProjectId).toBe(id);
    expect(assigned(id)?.config).toEqual(profiles.findDefault().config);
  }
  expect(assigned('f')).toBeNull();
  expect((await projectsRepo.findById('a'))?.settings).toEqual({ notifyReporter: false });
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('keeps projects with only upload overrides on the default profile', async () => {
  const limits = { maxImageUploadSizeMb: 7, maxVideoUploadSizeMb: 42, maxVideoUploadMbPerDay: 0 };
  project('storage', { screenshot: limits });
  project('mixed', { screenshot: { ...limits, enableLiveAnnotation: false } });
  migrate();
  expect(assigned('storage')).toBeNull();
  expect(assigned('mixed')?.config.reports.capture.enableLiveAnnotation).toBe(false);
  for (const id of ['storage', 'mixed']) {
    expect((await projectsRepo.findById(id))?.settings).toEqual({ uploadLimits: limits });
  }
});

it('identifies corrupt project settings and refuses to overwrite an inconsistent migration', () => {
  project('broken', {}, 'Shop');
  db.run("UPDATE projects SET settings = '{'");
  expect(migrate).toThrow(/Invalid settings JSON for Project "Shop" \(broken\)/);
  db.run("UPDATE projects SET settings = '{}'");
  migrate();
  const first = profiles.findDefault();
  db.exec(`DELETE FROM migrations WHERE name = '030_widget_profiles.sql';
    UPDATE projects SET settings = '{"screenshot":{}}'`);
  expect(widgetProfilesSatisfied(db)).toBe(false);
  expect(migrate).toThrow(/Incomplete widget profile migration/);
  db.run("UPDATE settings SET value = '{' WHERE key = 'correspondence_language'");
  expect(migrate).toThrow(/Cannot verify widget profile migration.*backup/);
  expect(profiles.findDefault()).toEqual(first);
});

it('materializes partial overrides, locale fallback, explicit absence, capture, quotas, diagnostics, and ordered invitations', async () => {
  const globalText = { en: 'Global', de: 'Global DE' };
  const localText = { en: 'Local', fr: 'Local FR' };
  setting('widget_launcher_button', {
    buttonText: globalText,
    buttonIcon: 'heart',
    tooltipText: 'Found a bug?',
    darkButtonColor: '#112233',
  });
  setting('widget_dialog', { lightBackgroundColor: '#123456' });
  setting('widget_dialog_content', { title: globalText, titlePlaceholder: 'Title' });
  setting('screenshot', {
    enableScreenRecording: true,
    maxScreenshotSize: 4,
    maxVideoUploadSizeMb: 200,
    maxImageUploadSizeMb: 7,
    liveAnnotationSelectorAttributes: ['data-id'],
  });
  setting('diagnostics', { networkCapture: false, activityCapture: false });
  setting('language', { mode: 'manual', defaultLanguage: 'fr' });
  const invitation = {
    id: 'first',
    name: 'Intro',
    categoryId: 'rating',
    question: { en: 'Rate us' },
    enabled: true,
    mode: 'automatic',
    maybeLater: true,
    neverAsk: false,
  };
  setting('widget_invitations', {
    invitations: [invitation, { ...invitation, id: 'second' }],
    timing: { initialDays: 11 },
  });
  setting('privacy', { euPrivacyMode: true });
  project('custom', {
    widgetLauncherButton: {
      buttonIcon: null,
      buttonText: localText,
      tooltipText: null,
      tooltipEnabled: false,
      buttonOffsetX: 0,
    },
    widgetDialog: { darkInputColor: '#000001' },
    widgetDialogContent: { title: null, showPriority: false },
    screenshot: {
      enableScreenRecording: false,
      maxVideoUploadMbPerDay: 0,
      liveAnnotationSelectorAttributes: [],
    },
    activityCapture: true,
    consoleCapture: false,
    language: { mode: 'auto', defaultLanguage: 'de' },
    invitationOverrides: {
      invitations: [
        { ...invitation, enabled: false },
        { ...invitation, id: 'local' },
      ],
      order: ['local', 'first'],
      timing: { repeatDays: 17 },
    },
    reporterPortal: { enabled: true, allowNewReports: false },
  });
  project('strings', {
    widgetLauncherButton: { buttonText: 'Legacy', tooltipText: 'Found a bug?' },
  });
  migrate();
  const global = profiles.findDefault().config;
  const feedback = profiles.findAll().find((item) => item.name === 'Feedback')!.config;
  const combined = profiles.findAll().find((item) => item.name === 'Bug Report & Feedback')!.config;
  expect(combined).toEqual({ ...global, feedback: feedback.feedback });
  expect(feedback.language).toEqual({ mode: 'manual', defaultLanguage: 'fr' });
  expect(feedback.combinedLauncher).toEqual(global.combinedLauncher);
  expect(feedback.reports.enabled).toBe(false);
  expect(feedback.feedback).toMatchObject({
    enabled: true,
    forms: { categoryIds: ['feedback', 'rating'], defaultCategoryId: 'feedback' },
    launcher: { darkButtonColor: '#112233', buttonText: { de: 'Global DE' } },
    dialogColors: { lightBackgroundColor: '#123456' },
    dialogContent: { title: null, titlePlaceholder: null },
    capture: { enableScreenRecording: true, maxScreenshotSize: 4 },
    invitations: { invitations: [] },
  });
  expect(feedback.feedback).not.toHaveProperty('diagnostics');
  expect(global.combinedLauncher.tooltipText).toBeNull();
  expect(global.combinedLauncher.absentTexts).toEqual([]);
  expect(assigned('strings')?.config.combinedLauncher).toMatchObject({
    buttonText: { de: 'Legacy' },
    tooltipText: { en: 'Found a bug?' },
  });
  const config = assigned('custom')!.config;
  expect(config.language).toEqual({ mode: 'auto', defaultLanguage: 'de' });
  expect(config.combinedLauncher).toMatchObject({
    buttonIcon: null,
    tooltipEnabled: false,
    tooltipText: null,
    absentTexts: ['tooltipText'],
    buttonOffsetX: 0,
    darkButtonColor: '#112233',
  });
  for (const locale of SUPPORTED_LOCALES) {
    expect(config.combinedLauncher.buttonText?.[locale]).toBe(
      resolveLauncherText(localText, globalText, locale, null) ?? undefined
    );
  }
  expect(config.reports.dialogContent).toMatchObject({
    title: null,
    absentTexts: ['title'],
    titlePlaceholder: { fr: 'Title' },
    showPriority: false,
  });
  expect(config.feedback.dialogContent).toEqual({
    title: null,
    titlePlaceholder: null,
    descriptionPlaceholder: null,
    submitButtonText: null,
    absentTexts: [],
    showPriority: false,
  });
  for (const purpose of [config.reports, config.feedback]) {
    expect(purpose.launcher).toEqual(config.combinedLauncher);
    expect(purpose.dialogColors).toMatchObject({
      lightBackgroundColor: '#123456',
      darkInputColor: '#000001',
    });
    expect(purpose.capture).toMatchObject({
      enableScreenRecording: false,
      maxScreenshotSize: 4,
      liveAnnotationSelectorAttributes: ['data-id'],
    });
    expect(purpose.capture).not.toHaveProperty('maxVideoUploadMbPerDay');
    expect(purpose.capture).not.toHaveProperty('maxImageUploadSizeMb');
  }
  expect(config.reports.diagnostics).toEqual({
    activityCapture: true,
    networkCapture: false,
    consoleCapture: false,
    storageKeysCapture: false,
  });
  expect(config.feedback).not.toHaveProperty('diagnostics');
  expect(config.feedback.enabled).toBe(false);
  expect(config.feedback.invitations.invitations.map((i) => [i.id, i.enabled])).toEqual([
    ['local', true],
    ['first', false],
    ['second', true],
  ]);
  expect(config.feedback.invitations.timing).toMatchObject({ repeatDays: 17, initialDays: 11 });
  expect((await projectsRepo.findById('custom'))?.settings).toEqual({
    uploadLimits: { maxVideoUploadMbPerDay: 0 },
    correspondenceLanguage: 'de',
    reporterPortal: { enabled: true, allowNewReports: false },
  });
  expect(await settingsRepo.getAll()).toMatchObject({
    uploadLimits: { ...DEFAULT_UPLOAD_LIMITS, maxVideoUploadSizeMb: 100, maxImageUploadSizeMb: 7 },
    correspondenceLanguage: 'fr',
    privacy: { euPrivacyMode: true },
  });
  expect(
    db
      .query(
        "SELECT key FROM settings WHERE key IN ('language','screenshot','diagnostics','widget_launcher_button','widget_dialog','widget_dialog_content','widget_invitations')"
      )
      .all()
  ).toEqual([]);
});

it('preserves form order and snapshots, archives referenced Question and keeps independent custom forms', async () => {
  const global = defaultCategorySettings();
  global.categories.push(question(), { ...question('support'), public: true });
  global.categories[1].public = true;
  global.categories[2].public = true;
  global.defaultCategoryId = 'feature-request';
  setting('categories', global);
  const local = defaultCategorySettings();
  local.categories[0].public = false;
  local.categories[3].public = true;
  local.defaultCategoryId = 'rating';
  project('ratings', { categories: local });
  project('inheritor', { archivedCategories: [{ ...question('retired'), archived: true }] });
  db.exec(`INSERT INTO reports (id, project_id, title, metadata, category_id, original_category_id, original_category_preset, reporter_locale)
    VALUES ('r', 'inheritor', 'Old', '{}', 'support', 'question', 'custom', 'de')`);
  const previous = db.query('SELECT * FROM reports').all();
  migrate();
  expect(db.query('SELECT * FROM reports').all()).toEqual(previous);
  expect(categoriesRepo.lockedDestination('retired')).toBe('reports');
  expect(assigned('inheritor')).toBeNull();
  const converted = (await settingsRepo.get<CategoryCatalog>('categories'))!;
  expect(converted.categories.find((i) => i.id === 'question')).toMatchObject({
    archived: true,
    portalVisible: false,
  });
  expect(converted.categories.every((i) => !('public' in i))).toBe(true);
  const config = profiles.findDefault().config;
  expect(config.reports.forms).toEqual({
    categoryIds: ['feature-request', 'bug-report', 'support'],
    defaultCategoryId: 'feature-request',
  });
  expect(config.feedback.forms).toEqual({
    categoryIds: ['feedback'],
    defaultCategoryId: 'feedback',
  });
  expect(profiles.findDefault().name).toBe('Default');
  expect(config.launcherMode).toBe('combined');
  expect(assigned('ratings')?.config.reports.enabled).toBe(false);
  expect(assigned('ratings')?.config.feedback.forms.categoryIds).toEqual(['rating']);
  expect(
    profiles.catalogs().projects.find((p) => p.projectId === 'ratings')?.catalog.categories[0]
      .portalVisible
  ).toBe(false);
  converted.categories[0].portalVisible = false;
  converted.categories[3].portalVisible = true;
  await settingsRepo.set('categories', converted);
  expect(effectiveForms(profiles.findDefault().config, converted, 'reports').categories[0].id).toBe(
    'feature-request'
  );
  expect(
    effectiveForms(profiles.findDefault().config, converted, 'feedback').categories.map((i) => i.id)
  ).toEqual(['feedback']);
});

it('aborts on conflicting destinations, keeps a verified legacy backup, then retries cleanly', () => {
  const global = defaultCategorySettings();
  global.categories.push(question(), question('shared'));
  setting('categories', global);
  const local = structuredClone(global);
  local.categories.at(-1)!.destination = 'feedback';
  project('shop', { categories: local, consoleCapture: false });
  const before = db.query('SELECT * FROM projects').all();
  expect(migrate).toThrow(/shop.*shared.*locked/);
  expect(db.query('SELECT * FROM projects').all()).toEqual(before);
  expect(db.query("SELECT 1 FROM sqlite_schema WHERE name = 'widget_profiles'").get()).toBeNull();
  expect(db.query("SELECT 1 FROM migrations WHERE name LIKE '030%'").get()).toBeNull();
  expect(db.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
  const backup = new Database(
    join(
      directory,
      readdirSync(directory).find((file) => file.endsWith('.bak'))!
    ),
    { readonly: true }
  );
  try {
    expect(backup.query('SELECT * FROM projects').all()).toEqual(before);
  } finally {
    backup.close();
  }
  db.run("UPDATE projects SET settings = json_remove(settings, '$.categories')");
  migrate();
  expect(assigned('shop')?.config.reports.diagnostics.consoleCapture).toBe(false);
  expect(profiles.catalogs().global.categories.some((c) => c.id === 'question')).toBe(false);
});

it('refuses empty catalogs and incompatible presets', () => {
  const catalog = defaultCategorySettings();
  catalog.categories[0].public = false;
  project('empty', { categories: catalog });
  expect(migrate).toThrow(/empty.*active public form/);
  db.exec("UPDATE projects SET settings = '{}'");
  catalog.categories[0].public = true;
  catalog.categories[0].destination = 'feedback';
  setting('categories', catalog);
  expect(migrate).toThrow(/bug-report.*cannot target/);
});

it('reserves catalog destinations before history and keeps mixed submission snapshots intact', () => {
  const catalog = defaultCategorySettings();
  catalog.categories.push(question('support'));
  project('shop', { categories: catalog });
  db.run("UPDATE projects SET deleted_at = '2026-03-01'");
  db.exec(`INSERT INTO reports (id, project_id, title, metadata, original_category_id, original_destination, status, created_at)
    VALUES ('active', 'shop', 'Old', '{}', 'support', 'feedback', NULL, '2026-02-01'),
      ('preset', 'shop', 'Old', '{}', 'bug-report', 'feedback', NULL, '2026-02-01'),
      ('z', 'shop', 'Old', '{}', 'retired', 'reports', 'open', '2026-02-01T10:00:00Z'),
      ('a', 'shop', 'New', '{}', 'retired', 'feedback', NULL, '2026-02-01 11:00:00')`);
  for (let i = 0; i < 20; i++) {
    db.run(
      `INSERT INTO reports (id, project_id, title, metadata, original_category_id, original_destination, status)
      VALUES (?, 'shop', 'Old', '{}', 'support', 'feedback', NULL)`,
      [`other-${i}`]
    );
  }
  const previous = db.query('SELECT * FROM reports ORDER BY id').all();
  const warnings = spyOn(logger, 'warn').mockImplementation(() => {});
  try {
    migrate();
    const warning = warnings.mock.calls.find(([message]) =>
      message.includes('Historical submissions')
    );
    const conflicts = warning?.[1]?.conflicts;
    expect(conflicts).toHaveLength(20);
    expect(conflicts).toContainEqual({
      reportId: 'active',
      categoryId: 'support',
      originalDestination: 'feedback',
      lockedDestination: 'reports',
      total: 23,
    });
  } finally {
    warnings.mockRestore();
  }
  expect(assigned('shop')?.createdFromProjectId).toBe('shop');
  expect(categoriesRepo.lockedDestination('support')).toBe('reports');
  expect(categoriesRepo.lockedDestination('bug-report')).toBe('reports');
  expect(categoriesRepo.lockedDestination('retired')).toBe('feedback');
  expect(db.query('SELECT * FROM reports ORDER BY id').all()).toEqual(previous);
});

it('rolls back data cleanup and ledger writes if verification fails after conversion', () => {
  project('custom', { widgetLauncherButton: { buttonIcon: null } });
  setting('screenshot', { liveAnnotationSelectorAttributes: [] });
  db.exec(`CREATE TRIGGER reject_cleanup AFTER DELETE ON settings WHEN OLD.key = 'screenshot'
    BEGIN DELETE FROM settings WHERE key = 'upload_limits'; END`);
  const originalSettings = db.query('SELECT * FROM settings ORDER BY key').all();
  const originalProjects = db.query('SELECT * FROM projects').all();
  expect(migrate).toThrow(/expected schema/);
  expect(db.query('SELECT * FROM settings ORDER BY key').all()).toEqual(originalSettings);
  expect(db.query('SELECT * FROM projects').all()).toEqual(originalProjects);
  expect(db.query("SELECT name FROM migrations WHERE name LIKE '030%'").get()).toBeNull();
  db.exec('DROP TRIGGER reject_cleanup');
  migrate();
  expect(assigned('custom')?.config.reports.capture.liveAnnotationSelectorAttributes).toEqual([]);
});

it('preserves stored invitation preferences and rejects malformed overrides before cleanup', () => {
  project('invalid', { screenshot: { enableScreenRecording: 'false' } });
  db.exec(
    `INSERT INTO widget_invitation_preferences VALUES ('invalid', 'visitor', '{"firstVisit":1234,"pauses":[{"id":"retained","until":9999,"othersUntil":2000}]}')`
  );
  const preferences = db.query('SELECT * FROM widget_invitation_preferences').all();
  expect(migrate).toThrow(/invalid.*Invalid widget capture/);
  db.run('UPDATE projects SET settings = ?', [
    JSON.stringify({ invitationOverrides: { invitations: [{ id: 'same' }, { id: 'same' }] } }),
  ]);
  expect(migrate).toThrow(/invalid.*duplicate widget invitation IDs/);
  db.run('UPDATE projects SET settings = ?', [
    JSON.stringify({ language: { defaultLanguage: 'es' } }),
  ]);
  migrate();
  expect(assigned('invalid')?.config.language).toEqual({ mode: 'auto', defaultLanguage: 'es' });
  expect(db.query('SELECT * FROM widget_invitation_preferences').all()).toEqual(preferences);
});
