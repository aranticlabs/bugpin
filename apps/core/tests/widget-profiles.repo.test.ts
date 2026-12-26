import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import { toCategoryCatalog } from '@shared/categories';
import { defaultWidgetProfileConfig } from '@shared/widget-profiles';
import { getDb } from '../src/database/database';
import { widgetProfilesRepo as profiles } from '../src/database/repositories/widget-profiles.repo';
import { categoriesRepo } from '../src/database/repositories/categories.repo';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { openPortalDatabase } from './portal/helpers';

let close: () => void;
beforeEach(async () => {
  close = await openPortalDatabase();
});
afterEach(() => close());

it('compares a freshly migrated catalog with the current settings', async () => {
  const { categories } = await settingsRepo.getAll();
  expect(settingsRepo.compareAndSet('categories', categories, categories)).toBe(true);
});

it('distinguishes explicit pins to the default from inheritors, including on default changes', async () => {
  const first = profiles.findDefault();
  const a = await projectsRepo.create({ name: 'Inherit' });
  const b = await projectsRepo.create({ name: 'Pin' });
  expect(profiles.assign(b.id, first.id)).toBe(true);
  expect((await projectsRepo.findById(b.id))?.widgetProfileId).toBe(first.id);
  expect((await projectsRepo.findByApiKey(a.apiKey))?.widgetProfileId).toBeNull();
  expect(profiles.usage(first.id)).toEqual([
    { projectId: b.id, projectName: 'Pin', assignment: 'pinned' },
    { projectId: a.id, projectName: 'Inherit', assignment: 'inherited' },
  ]);
  const next = profiles.findAll().find((profile) => profile.name === 'Feedback')!;
  expect(profiles.setDefault(next.id).isDefault).toBe(true);
  expect(profiles.findById(first.id)?.updatedAt).toBe(first.updatedAt);
  expect(profiles.findById(next.id)?.updatedAt).toBe(next.updatedAt);
  expect(profiles.summaries()).toMatchObject([
    {
      id: next.id,
      enabledPurposes: ['feedback'],
      usage: [{ projectId: a.id, assignment: 'inherited' }],
    },
    {
      id: first.id,
      enabledPurposes: ['reports'],
      usage: [{ projectId: b.id, assignment: 'pinned' }],
    },
    {
      name: 'Bug Report & Feedback',
      enabledPurposes: ['reports', 'feedback'],
      launcherMode: 'combined',
      usage: [],
    },
  ]);
  expect(profiles.assign(b.id, null)).toBe(true);
  expect(profiles.usage(next.id)).toHaveLength(2);
  expect(profiles.delete(next.id, first.id)).toBe(false);
  expect(profiles.assign('missing', next.id)).toBe(false);
  expect(() => profiles.assign(a.id, 'missing')).toThrow();
});

it('keeps project order across inherited and pinned usage and lists only explicit deleted pins', () => {
  const [current, other] = profiles.findAll();
  const insert = getDb().query(
    `INSERT INTO projects (id, name, api_key_hash, api_key_prefix, position, widget_profile_id, deleted_at)
     VALUES (?1, ?2, ?1, ?1, ?3, ?4, ?5)`
  );
  insert.run('c', 'Alpha', 1, null, null);
  insert.run('b', 'Same', 0, current.id, null);
  insert.run('a', 'Same', 0, null, null);
  insert.run('d', 'Second', 0, current.id, '2025-01-01');
  insert.run('e', 'First', 0, current.id, '2025-01-01');
  insert.run('f', 'Inherited', 0, null, '2025-01-01');
  insert.run('g', 'Other', 0, other.id, '2025-01-01');

  const summaries = profiles.summaries();
  expect(summaries[0].usage).toEqual([
    { projectId: 'a', projectName: 'Same', assignment: 'inherited' },
    { projectId: 'b', projectName: 'Same', assignment: 'pinned' },
    { projectId: 'c', projectName: 'Alpha', assignment: 'inherited' },
  ]);
  expect(summaries.map((profile) => profile.deletedPinNames)).toEqual([
    ['First', 'Second'],
    ['Other'],
    [],
  ]);
});

it('rolls back a failed default switch and enforces a single case-insensitive name and default', () => {
  const before = profiles.findDefault();
  expect(() => profiles.create({ name: 'bUg RePoRt', config: before.config })).toThrow();
  const second = profiles.create({ name: 'Second', config: before.config });
  expect(() =>
    getDb().run('UPDATE widget_profiles SET is_default = 1 WHERE id = ?', [second.id])
  ).toThrow();
  expect(() => profiles.setDefault('missing')).toThrow();
  getDb()
    .exec(`CREATE TRIGGER reject_default BEFORE UPDATE ON widget_profiles WHEN NEW.is_default = 1
    BEGIN SELECT RAISE(ABORT, 'rejected'); END`);
  expect(() => profiles.setDefault(second.id)).toThrow('rejected');
  expect(profiles.findDefault()).toEqual(before);
});

it('preserves inactive values, rejects empty purposes and advances revisions for simultaneous drafts', () => {
  const profile = profiles.findDefault();
  const config = defaultWidgetProfileConfig();
  config.feedback.launcher.buttonIcon = null;
  config.feedback.capture.liveAnnotationSelectorAttributes = [];
  config.feedback.dialogContent.showPriority = false;
  const draft = { name: 'Edited', config, expectedUpdatedAt: profile.updatedAt };
  const clock = spyOn(Date, 'now').mockReturnValue(Date.parse(profile.updatedAt));
  try {
    const saved = profiles.update(profile.id, draft)!;
    expect(saved.config.feedback).toEqual(config.feedback);
    expect(saved.updatedAt > profile.updatedAt).toBe(true);
    expect(profiles.update(profile.id, { ...draft, name: 'Stale' })).toBeNull();
    expect(profiles.findById(profile.id)).toEqual(saved);
    const latest = profiles.update(profile.id, { ...draft, expectedUpdatedAt: saved.updatedAt })!;
    expect(latest.updatedAt > saved.updatedAt).toBe(true);
    config.reports.enabled = false;
    expect(() =>
      profiles.update(profile.id, { ...draft, expectedUpdatedAt: latest.updatedAt })
    ).toThrow();
    expect(() => profiles.create({ name: 'Empty', config })).toThrow();
    config.reports.enabled = true;
    config.reports.forms.categoryIds = [];
    expect(() => profiles.create({ name: 'Empty forms', config })).toThrow();
    expect(profiles.findById(profile.id)).toEqual(latest);
  } finally {
    clock.mockRestore();
  }
});

it('normalizes missing nested fields on read while keeping disabled launchers and nulls', () => {
  const id = profiles.findDefault().id;
  getDb().run(
    `UPDATE widget_profiles SET config = json_remove(
    json_set(config, '$.combinedLauncher.visible', json('false'), '$.reports.launcher.buttonIcon', NULL),
    '$.reports.capture', '$.feedback.invitations.timing') WHERE id = ?`,
    [id]
  );
  const config = profiles.findById(id)!.config;
  expect(config.combinedLauncher.visible).toBe(false);
  expect(config.reports.launcher.buttonIcon).toBeNull();
  expect(config.reports.capture).toEqual(defaultWidgetProfileConfig().reports.capture);
  expect(config.feedback.invitations.timing).toEqual(
    defaultWidgetProfileConfig().feedback.invitations.timing
  );
});

it('creates and assigns atomically, handles soft deletion and clears only origin metadata on hard deletion', async () => {
  const a = await projectsRepo.create({ name: 'A' });
  const b = await projectsRepo.create({ name: 'B' });
  const config = defaultWidgetProfileConfig();
  const created = profiles.create({ name: 'Original', config, assignToProjectId: a.id });
  expect(created.createdFromProjectId).toBe(a.id);
  expect((await projectsRepo.findById(a.id))?.widgetProfileId).toBe(created.id);
  profiles.assign(b.id, created.id);
  await projectsRepo.delete(a.id);
  expect(() => profiles.create({ name: 'Rejected', config, assignToProjectId: a.id })).toThrow();
  expect(profiles.findAll()).toHaveLength(4);
  expect(profiles.usage(created.id)).toHaveLength(1);
  expect(profiles.usage(created.id, true)).toHaveLength(2);
  expect(profiles.delete(created.id)).toBe(false);
  expect(profiles.delete(created.id, created.id)).toBe(false);
  expect(profiles.delete(created.id, 'missing')).toBe(false);
  const target = profiles.create({ name: 'Target', config, createdFromProjectId: a.id });
  expect(profiles.delete(created.id, target.id)).toBe(true);
  expect(profiles.usage(target.id, true)).toHaveLength(2);
  profiles.assign(b.id, null);
  expect(profiles.delete(target.id)).toBe(false);
  getDb().run('DELETE FROM projects WHERE id = ?', [a.id]);
  expect(profiles.findById(target.id)?.createdFromProjectId).toBeNull();
  expect(profiles.delete(target.id)).toBe(true);
  expect(getDb().query('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('rolls back every pin when bulk reassignment fails, then allows explicit inheritance', async () => {
  const a = await projectsRepo.create({ name: 'A' });
  const b = await projectsRepo.create({ name: 'B' });
  const profile = profiles.create({
    name: 'Active',
    config: defaultWidgetProfileConfig(),
    assignToProjectId: a.id,
  });
  profiles.assign(b.id, profile.id);
  await projectsRepo.delete(b.id);
  getDb().exec(
    `CREATE TRIGGER reject_delete BEFORE DELETE ON widget_profiles BEGIN SELECT RAISE(ABORT, 'rejected'); END`
  );
  expect(() => profiles.delete(profile.id, null)).toThrow('rejected');
  expect(profiles.usage(profile.id, true)).toHaveLength(2);
  getDb().exec('DROP TRIGGER reject_delete');
  expect(profiles.delete(profile.id, null)).toBe(true);
  expect(
    profiles.usage(profiles.findDefault().id, true).every((p) => p.assignment === 'inherited')
  ).toBe(true);
});

it('holds the write lock across synchronous validation and rolls back nested repository writes', async () => {
  const project = await projectsRepo.create({ name: 'A' });
  const other = new Database(getDb().filename);
  try {
    expect(() =>
      profiles.transaction(() => {
        expect(profiles.catalogs().projects[0]).toMatchObject({
          projectId: project.id,
          widgetProfileId: null,
          inheritsCatalog: true,
        });
        expect(() => other.run("UPDATE widget_profiles SET name = 'Concurrent'")).toThrow(/locked/);
        profiles.create({
          name: 'Nested',
          config: defaultWidgetProfileConfig(),
          assignToProjectId: project.id,
        });
        throw new Error('incompatible');
      })
    ).toThrow('incompatible');
    expect(profiles.findAll()).toHaveLength(3);
    expect((await projectsRepo.findById(project.id))?.widgetProfileId).toBeNull();
  } finally {
    other.close();
  }
});

it('locks destinations across catalogs, removals, archived copies, resets and failed writes before use', async () => {
  const global = toCategoryCatalog();
  const custom = { ...global.categories[0], id: 'custom-item', preset: 'custom' as const };
  global.categories.push(custom);
  await settingsRepo.updateAll({ categories: global });
  expect(categoriesRepo.lockedDestination(custom.id)).toBe('reports');
  expect(categoriesRepo.lockedPreset(custom.id)).toBeUndefined();
  await settingsRepo.updateAll({ categories: toCategoryCatalog() });
  const local = toCategoryCatalog();
  local.categories.push(
    { ...custom, id: 'transient' },
    { ...custom, destination: 'feedback', archived: true }
  );
  await expect(
    projectsRepo.create({ name: 'Bad', settings: { categories: local } })
  ).rejects.toThrow(/locked/);
  expect(categoriesRepo.lockedDestination('transient')).toBeUndefined();
  expect(await projectsRepo.count()).toBe(0);
  const project = await projectsRepo.create({ name: 'A', settings: { categories: global } });
  projectsRepo.mutateSettings(project.id, () => ({
    archivedCategories: [{ ...custom, archived: true }],
  }));
  expect(() => projectsRepo.mutateSettings(project.id, () => ({ categories: local }))).toThrow(
    /locked/
  );
  await expect(
    projectsRepo.update(project.id, { settings: { categories: local } })
  ).rejects.toThrow(/locked/);
  expect((await projectsRepo.findById(project.id))?.settings.archivedCategories?.[0].id).toBe(
    custom.id
  );
  await expect(settingsRepo.updateAll({ appName: 'Rollback', categories: local })).rejects.toThrow(
    /locked/
  );
  expect((await settingsRepo.getAll()).appName).toBe('BugPin');
  expect(categoriesRepo.lockedDestination('transient')).toBeUndefined();
  const incompatible = toCategoryCatalog();
  incompatible.categories[2].destination = 'reports';
  await expect(settingsRepo.set('categories', incompatible)).rejects.toThrow(/cannot target/);
  const saved = toCategoryCatalog();
  expect(settingsRepo.compareAndSet('categories', saved, toCategoryCatalog(global))).toBe(true);
  expect(settingsRepo.compareAndSet('categories', saved, toCategoryCatalog(local))).toBe(false);
  expect(categoriesRepo.lockedDestination('transient')).toBeUndefined();
  expect(profiles.catalogs().global.categories.at(-1)).toMatchObject({
    id: custom.id,
    portalVisible: true,
  });
});

it('round trips independent limits and correspondence without editing the widget language', async () => {
  const limits = { maxImageUploadSizeMb: 2, maxVideoUploadSizeMb: 27, maxVideoUploadMbPerDay: 0 };
  await settingsRepo.updateAll({ uploadLimits: limits, correspondenceLanguage: 'de' });
  const project = await projectsRepo.create({
    name: 'Shop',
    settings: {
      uploadLimits: { maxImageUploadSizeMb: 6 },
      correspondenceLanguage: 'es',
    },
  });
  expect(await settingsRepo.getAll()).toMatchObject({
    uploadLimits: limits,
    correspondenceLanguage: 'de',
  });
  expect(project.settings).toEqual({
    uploadLimits: { maxImageUploadSizeMb: 6 },
    correspondenceLanguage: 'es',
  });
  expect(profiles.findDefault().config.language.defaultLanguage).toBe('en');
});
