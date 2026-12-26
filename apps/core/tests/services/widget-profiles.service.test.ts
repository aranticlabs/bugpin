import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { toCategoryCatalog } from '@shared/categories';
import { defaultWidgetProfileConfig, type WidgetProfile } from '@shared/widget-profiles';
import { getDb } from '../../src/database/database';
import { projectsRepo } from '../../src/database/repositories/projects.repo';
import { settingsRepo } from '../../src/database/repositories/settings.repo';
import { widgetProfilesRepo as repo } from '../../src/database/repositories/widget-profiles.repo';
import { widgetProfilesService as service } from '../../src/services/widget-profiles.service';
import * as license from '../../src/utils/project-license';
import { Result } from '../../src/utils/result';
import { runSettingsWrite } from '../../src/utils/settings-write-queue';
import { openPortalDatabase } from '../portal/helpers';

let close: () => void;
beforeEach(async () => {
  close = await openPortalDatabase();
});
afterEach(() => close());

function catalog(...ids: string[]) {
  const categories = toCategoryCatalog().categories.filter((item) => ids.includes(item.id));
  return { categories, defaultCategoryId: ids[0] };
}

function draft(profile: WidgetProfile) {
  return {
    name: profile.name,
    config: structuredClone(profile.config),
    expectedUpdatedAt: profile.updatedAt,
  };
}

it('resolves ordered portal-hidden forms, fallback defaults and pins inside the write queue', async () => {
  const shop = await projectsRepo.create({
    name: 'Shop',
    settings: { categories: catalog('bug-report', 'rating') },
  });
  const first = repo.findDefault();
  const next = Result.unwrap(
    await service.create({ name: 'Shop feedback', enabledPurposes: ['feedback'] })
  );
  const pinned = Result.unwrap(await service.assign(shop.id, first.id));
  Result.unwrap(await service.setDefault(next.id));
  const result = Result.unwrap(await runSettingsWrite(() => service.resolveForProject(pinned)));
  expect(result.profile.id).toBe(first.id);
  expect(result.forms.feedback.categories).toEqual([]);
  const inherited = Result.unwrap(await service.assign(shop.id, null));
  const resolved = Result.unwrap(await service.resolveForProject(inherited));
  expect(resolved.catalog.categories[1].portalVisible).toBe(false);
  expect(resolved.forms.feedback).toMatchObject({
    categories: [{ id: 'rating', public: true, diagnostics: false }],
    defaultCategoryId: 'rating',
    unavailableCategoryIds: ['feedback'],
  });
  expect(resolved.profile.config.feedback.forms.defaultCategoryId).toBe('feedback');
  expect(await service.resolveForProject({ ...shop, widgetProfileId: 'unknown' })).toMatchObject({
    code: 'NOT_FOUND',
  });
  expect(
    await service.resolveForProject({ ...shop, settings: { categories: catalog('bug-report') } })
  ).toMatchObject({
    code: 'WIDGET_PROFILE_INCOMPATIBLE',
  });
});

it('reads only the target project catalog for assignment and still validates inherited forms', async () => {
  const other = await projectsRepo.create({ name: 'Unrelated' });
  const shop = await projectsRepo.create({
    name: 'Shop',
    settings: { categories: catalog('bug-report') },
  });
  const inherited = await projectsRepo.create({ name: 'Inherited' });
  await settingsRepo.updateAll({ categories: catalog('feedback') });
  await projectsRepo.update(shop.id, { isActive: false });
  getDb().run("UPDATE projects SET settings = '{' WHERE id = ?", [other.id]);

  const profile = repo.findDefault();
  expect(Result.unwrap(await service.assign(shop.id, profile.id))).toMatchObject({
    widgetProfileId: profile.id,
    isActive: false,
  });
  expect(await service.assign(inherited.id, profile.id)).toMatchObject({
    code: 'WIDGET_PROFILE_INCOMPATIBLE',
    issues: [{ projectId: inherited.id, projectName: inherited.name }],
  });
  expect(await service.assign(other.id, profile.id)).toMatchObject({
    code: 'WIDGET_PROFILE_WRITE_FAILED',
  });
  expect(await service.assign('missing', profile.id)).toMatchObject({ code: 'NOT_FOUND' });
  await projectsRepo.delete(shop.id);
  expect(await service.assign(shop.id, null)).toMatchObject({ code: 'NOT_FOUND' });
  expect(projectsRepo.findDeleted(shop.id)?.widgetProfileId).toBe(profile.id);
});

it('keeps the existing pin when the global catalog cannot be read', async () => {
  const shop = await projectsRepo.create({
    name: 'Shop',
    settings: { categories: catalog('bug-report') },
  });
  const profile = repo.findDefault();
  Result.unwrap(await service.assign(shop.id, profile.id));
  getDb().run("UPDATE settings SET value = '{' WHERE key = 'categories'");
  expect(await service.assign(shop.id, null)).toMatchObject({
    code: 'WIDGET_PROFILE_WRITE_FAILED',
  });
  expect((await projectsRepo.findById(shop.id))?.widgetProfileId).toBe(profile.id);
});

it('checks library catalogs for unassigned recommendations, edits and copies, and the global catalog even without inheritors', async () => {
  await settingsRepo.updateAll({ categories: catalog('bug-report') });
  const local = catalog('bug-report', 'feedback');
  local.categories[1].id = 'local-feedback';
  const shop = await projectsRepo.create({ name: 'Shop', settings: { categories: local } });
  const profile = Result.unwrap(
    await service.create({ name: 'Local', enabledPurposes: ['feedback'] })
  );
  expect(profile.config.feedback.forms.categoryIds).toEqual(['local-feedback']);
  Result.unwrap(await service.assign(shop.id, profile.id));
  expect(await service.setDefault(profile.id)).toMatchObject({
    issues: [
      {
        kind: 'unavailable',
        projectId: null,
        purpose: 'feedback',
        unavailableCategoryIds: ['local-feedback'],
      },
    ],
  });
  const current = repo.findDefault();
  const input = draft(current);
  input.config = profile.config;
  expect(await service.update(current.id, input)).toMatchObject({ issues: [{ projectId: null }] });
  expect(repo.findDefault()).toEqual(current);
  Result.unwrap(await service.assign(shop.id, null));
  Result.unwrap(await service.update(profile.id, draft(profile)));
  await projectsRepo.delete(shop.id);
  const updated = repo.findById(profile.id)!;
  for (const result of [
    await service.update(profile.id, draft(updated)),
    await service.duplicate(profile.id, 'Duplicate'),
    await service.create({ name: 'Shop feedback', enabledPurposes: ['feedback'] }),
  ]) {
    expect(result).toMatchObject({
      code: 'WIDGET_PROFILE_INCOMPATIBLE',
      issues: [{ kind: 'invalid-selection' }],
    });
  }
  expect(repo.findAll()).toHaveLength(4);
});

it('reports every affected inheritor and pin and validates proposed catalog changes before storage', async () => {
  const first = repo.findDefault();
  const shop = await projectsRepo.create({ name: 'Shop' });
  const mobile = await projectsRepo.create({ name: 'Mobile' });
  const custom = await projectsRepo.create({
    name: 'Custom',
    settings: { categories: catalog('bug-report') },
  });
  Result.unwrap(await service.assign(mobile.id, first.id));
  const input = draft(first);
  input.config.reports.forms = { categoryIds: ['removed'], defaultCategoryId: null };
  const invalid = await service.update(first.id, input);
  expect(invalid.issues?.map((issue) => issue.kind === 'unavailable' && issue.projectId)).toEqual([
    null,
    custom.id,
    mobile.id,
    shop.id,
  ]);
  expect(repo.findDefault()).toEqual(first);
  const other = Result.unwrap(
    await service.create({
      name: 'Shop feedback',
      enabledPurposes: ['feedback'],
      assignToProjectId: mobile.id,
    })
  );
  const proposed = catalog('feature-request');
  const global = repo.transaction(() => service.validateGlobalCatalog(proposed));
  expect(global.issues).toMatchObject([
    { projectId: null, purpose: 'reports' },
    { projectId: shop.id, purpose: 'reports' },
    { projectId: mobile.id, purpose: 'feedback' },
  ]);
  expect(
    service.validateProjectCatalog({ ...mobile, widgetProfileId: other.id }, proposed)
  ).toMatchObject({
    issues: [{ projectId: mobile.id, purpose: 'feedback' }],
  });
  expect(service.validateProjectCatalog(custom, catalog('bug-report')).success).toBe(true);
  expect(service.validateProjectCatalog({ id: 'new', name: 'New' }, proposed).success).toBe(false);
  expect(await service.setDefault(other.id)).toMatchObject({ issues: [{ projectId: custom.id }] });
  expect(repo.findDefault()).toEqual(first);
});

it('uses target recommendations and refreshes all invitation IDs on copies, including disabled settings', async () => {
  const project = await projectsRepo.create({
    name: 'Shop',
    settings: { categories: catalog('bug-report', 'rating') },
  });
  const source = Result.unwrap(
    await service.create({
      name: 'Shop',
      enabledPurposes: ['feedback'],
      assignToProjectId: project.id,
    })
  );
  expect(source.config.feedback.forms.categoryIds).toEqual(['rating']);
  expect(source.createdFromProjectId).toBe(project.id);
  const input = draft(source);
  input.config.feedback.invitations.invitations = [
    {
      id: 'one',
      name: 'First',
      mode: 'automatic',
      enabled: true,
      question: { en: 'Rating?' },
      categoryId: 'rating',
      neverAsk: true,
      maybeLater: false,
    },
    {
      id: 'two',
      name: 'Second',
      mode: 'developer',
      enabled: false,
      question: { en: 'Later?' },
      categoryId: 'rating',
      neverAsk: false,
      maybeLater: true,
    },
  ];
  const saved = Result.unwrap(await service.update(source.id, input));
  const duplicate = Result.unwrap(await service.duplicate(saved.id, 'Duplicate'));
  const copy = Result.unwrap(
    await service.create({ name: 'Copy', enabledPurposes: ['reports'], sourceProfileId: saved.id })
  );
  expect(copy.config.feedback.enabled).toBe(false);
  const ids = (profile: WidgetProfile) =>
    profile.config.feedback.invitations.invitations.map((item) => item.id);
  expect(ids(saved)).toEqual(['one', 'two']);
  expect(new Set([...ids(saved), ...ids(copy), ...ids(duplicate)]).size).toBe(6);
  expect(repo.findById(saved.id)).toEqual(saved);
  expect(duplicate.createdFromProjectId).toBeNull();
  expect((await projectsRepo.findById(project.id))?.widgetProfileId).toBe(saved.id);
});

it('rejects new cross-profile invitation collisions but keeps shared IDs from migration editable', async () => {
  const config = defaultWidgetProfileConfig(['feedback']);
  config.feedback.invitations.invitations = [
    {
      id: 'existing',
      name: 'Existing',
      mode: 'automatic',
      enabled: true,
      question: { en: 'Feedback?' },
      categoryId: 'feedback',
      neverAsk: false,
      maybeLater: true,
    },
  ];
  repo.create({ name: 'Original', config });
  const migrated = repo.create({ name: 'Migrated', config });
  const edit = draft(migrated);
  edit.config.feedback.invitations.invitations[0].name = 'Edited';
  expect((await service.update(migrated.id, edit)).success).toBe(true);
  const target = repo.findDefault();
  const next = draft(target);
  next.config.feedback.invitations = config.feedback.invitations;
  expect(await service.update(target.id, next)).toMatchObject({
    code: 'WIDGET_INVITATION_ID_TAKEN',
  });
  expect(repo.findDefault()).toEqual(target);
});

it('allows changing the instance default but checks licenses for assignments and bulk deletion', async () => {
  const shop = await projectsRepo.create({ name: 'Shop' });
  const locked = await projectsRepo.create({ name: 'Locked' });
  const profile = Result.unwrap(
    await service.create({
      name: 'Other',
      enabledPurposes: ['reports'],
      assignToProjectId: shop.id,
    })
  );
  const access = spyOn(license, 'checkProjectLicense').mockImplementation((id) =>
    id === locked.id ? Result.fail('Read-only', 'PROJECT_NOT_LICENSED') : Result.ok(undefined)
  );
  try {
    for (const result of [
      await service.assign(locked.id, null),
      await service.assign(locked.id, profile.id),
      await service.create({
        name: 'Blocked',
        enabledPurposes: ['reports'],
        assignToProjectId: locked.id,
      }),
    ])
      expect(result).toMatchObject({ code: 'PROJECT_NOT_LICENSED' });
    expect(repo.findAll()).toHaveLength(4);
    const previous = repo.findDefault();
    Result.unwrap(await service.setDefault(profile.id));
    expect((await projectsRepo.findById(locked.id))?.widgetProfileId).toBeNull();
    Result.unwrap(await service.setDefault(previous.id));
    repo.assign(locked.id, profile.id);
    expect(await service.delete(profile.id, null)).toMatchObject({ code: 'PROJECT_NOT_LICENSED' });
    expect(repo.usage(profile.id, true)).toHaveLength(2);
    await projectsRepo.delete(locked.id);
    Result.unwrap(await service.delete(profile.id, null));
    expect(repo.findById(profile.id)).toBeNull();
    expect(projectsRepo.findDeleted(locked.id)?.widgetProfileId).toBeNull();
    expect((await projectsRepo.findById(shop.id))?.widgetProfileId).toBeNull();
  } finally {
    access.mockRestore();
  }
});

it('checks deleted references and rejects a whole reassignment when one project is incompatible', async () => {
  const current = repo.findDefault();
  const reports = repo.create({ name: 'Reports', config: defaultWidgetProfileConfig() });
  const feedback = repo.create({
    name: 'Shop feedback',
    config: defaultWidgetProfileConfig(['feedback']),
  });
  const a = await projectsRepo.create({ name: 'Active' });
  const b = await projectsRepo.create({
    name: 'Deleted',
    settings: { categories: catalog('bug-report') },
  });
  Result.unwrap(await service.assign(a.id, reports.id));
  Result.unwrap(await service.assign(b.id, reports.id));
  await projectsRepo.delete(b.id);
  expect(await service.delete(reports.id, reports.id)).toMatchObject({
    code: 'INVALID_REASSIGNMENT',
  });
  expect(await service.delete(reports.id, 'missing')).toMatchObject({ code: 'NOT_FOUND' });
  expect(await service.delete(reports.id, feedback.id)).toMatchObject({
    issues: [{ projectId: b.id }],
  });
  expect(repo.usage(reports.id, true)).toHaveLength(2);
  Result.unwrap(await service.assign(a.id, null));
  expect(repo.summaries().find((summary) => summary.id === reports.id)).toMatchObject({
    usage: [],
    deletedPinNames: ['Deleted'],
  });
  expect(await service.delete(reports.id)).toMatchObject({ code: 'WIDGET_PROFILE_IN_USE' });
  Result.unwrap(await service.delete(reports.id, current.id));
  expect(repo.usage(current.id, true)).toContainEqual({
    projectId: b.id,
    projectName: b.name,
    assignment: 'pinned',
  });
});

it('serializes competing drafts and rolls back database failures after validation', async () => {
  const current = repo.findDefault();
  const others = repo.findAll().filter((profile) => !profile.isDefault);
  const [a, b] = await Promise.all(
    ['First', 'Second'].map((name) => service.update(current.id, { ...draft(current), name }))
  );
  expect(Result.unwrap(a).name).toBe('First');
  expect(b).toMatchObject({ code: 'WIDGET_PROFILE_STALE' });
  const project = await projectsRepo.create({ name: 'Shop' });
  // FAIL leaves the updated pin in place unless the transaction rolls it back.
  getDb().exec(`CREATE TRIGGER reject_assignment AFTER UPDATE OF widget_profile_id ON projects
    BEGIN SELECT RAISE(FAIL, 'rejected'); END`);
  expect(await service.assign(project.id, current.id)).toMatchObject({
    code: 'WIDGET_PROFILE_WRITE_FAILED',
  });
  expect((await projectsRepo.findById(project.id))?.widgetProfileId).toBeNull();
  expect(
    await service.create({
      name: 'Rollback',
      enabledPurposes: ['reports'],
      assignToProjectId: project.id,
    })
  ).toMatchObject({ code: 'WIDGET_PROFILE_WRITE_FAILED' });
  expect(repo.findAll()).toEqual([Result.unwrap(a), ...others]);
  expect((await projectsRepo.findById(project.id))?.widgetProfileId).toBeNull();
});

it('rejects incompatible pins, failed returns to inheritance and incompatible create-and-assign copies', async () => {
  const shop = await projectsRepo.create({
    name: 'Shop',
    settings: { categories: catalog('bug-report') },
  });
  const first = repo.findDefault();
  const next = Result.unwrap(
    await service.create({ name: 'Shop feedback', enabledPurposes: ['feedback'] })
  );
  expect(await service.assign(shop.id, next.id)).toMatchObject({
    issues: [{ projectId: shop.id }],
  });
  expect(
    await service.create({
      name: 'Copy',
      sourceProfileId: next.id,
      enabledPurposes: ['feedback'],
      assignToProjectId: shop.id,
    })
  ).toMatchObject({
    issues: [{ projectId: shop.id }],
  });
  expect(repo.findAll()).toHaveLength(4);
  Result.unwrap(await service.assign(shop.id, first.id));
  Result.unwrap(await service.setDefault(next.id));
  expect(await service.assign(shop.id, null)).toMatchObject({ issues: [{ projectId: shop.id }] });
  expect((await projectsRepo.findById(shop.id))?.widgetProfileId).toBe(first.id);
});
