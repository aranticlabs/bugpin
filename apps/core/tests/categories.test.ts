import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { Hono } from 'hono';
import {
  categoryForm,
  toCategoryCatalog,
  localizeCategory,
  SUPPORTED_LOCALES,
  type CatalogCategory,
  type CategoryItem,
  type CategoryCatalog,
  type Project,
} from '@shared/types';
import { getDb } from '../src/database/database';
import { categoriesRepo } from '../src/database/repositories/categories.repo';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { projectsRoutes } from '../src/routes/api/projects';
import { settingsRoutes } from '../src/routes/api/settings';
import { widgetRoutes } from '../src/routes/widget/submit';
import { categoriesService } from '../src/services/categories.service';
import { projectsService } from '../src/services/projects.service';
import { widgetProfilesService } from '../src/services/widget-profiles.service';
import { widgetProfilesRepo } from '../src/database/repositories/widget-profiles.repo';
import { settingsService } from '../src/services/settings.service';
import { reportsService } from '../src/services/reports.service';
import { Result } from '../src/utils/result';
import { getEEProjectLicenseService } from '../src/utils/ee';
import { openPortalDatabase, portalOrigin } from './portal/helpers';

const app = new Hono()
  .route('/settings', settingsRoutes)
  .route('/projects', projectsRoutes)
  .route('/widget', widgetRoutes);
let close: () => void;
let project: Project;
let admin: string;
let cookie: string;
beforeEach(async () => {
  close = await openPortalDatabase();
  project = await projectsRepo.create({ name: 'Primary' });
  const user = await login('admin');
  admin = user.id;
  cookie = user.cookie;
});
afterEach(() => close());

async function login(role: 'admin' | 'editor' | 'viewer') {
  const user = await usersRepo.create({
    name: role,
    email: `${role}@example.com`,
    passwordHash: 'unused',
    role,
  });
  const session = await sessionsRepo.create({
    userId: user.id,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  return { id: user.id, cookie: `session=${session.id}` };
}
function write(path: string, body: unknown, method = 'PUT') {
  return app.request(portalOrigin + path, {
    method,
    headers: { cookie, origin: portalOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
async function config(target = project) {
  const res = await app.request('/widget/config/' + target.apiKey);
  expect(res.status).toBe(200);
  return ((await res.json()) as { config: { categories: CategoryItem[] } }).config.categories;
}
async function selectForms(reports: string[], feedback: string[] = []) {
  const { id, name, config, updatedAt } = widgetProfilesRepo.findDefault();
  for (const purpose of ['reports', 'feedback'] as const) {
    const categoryIds = purpose === 'reports' ? reports : feedback;
    config[purpose].enabled = categoryIds.length > 0;
    if (categoryIds.length)
      config[purpose].forms = { categoryIds, defaultCategoryId: categoryIds[0] };
  }
  return Result.unwrap(
    await widgetProfilesService.update(id, { name, config, expectedUpdatedAt: updatedAt })
  );
}

function submit(categoryId?: string, description?: string) {
  const form = new FormData();
  form.set(
    'data',
    JSON.stringify({
      ...(description ? { description } : { title: 'Example report' }),
      categoryId,
      metadata: {
        url: 'https://example.org/',
        timestamp: new Date().toISOString(),
        browser: { name: 'Example', version: '1', userAgent: 'test' },
        device: { type: 'desktop', os: 'Linux' },
        viewport: { width: 100, height: 100, devicePixelRatio: 1 },
      },
    })
  );
  return app.request('/widget/submit', {
    method: 'POST',
    headers: { 'x-api-key': project.apiKey },
    body: form,
  });
}
async function stored(categoryId?: string, description?: string) {
  const response = await submit(categoryId, description);
  expect(response.status).toBe(201);
  const { reportId } = (await response.json()) as { reportId: string };
  return (await reportsRepo.findById(reportId))!;
}

function category(settings: CategoryCatalog, id: string) {
  const item = settings.categories.find((entry) => entry.id === id);
  if (!item) throw new Error(`Missing category: ${id}`);
  return item;
}

function customCategory(id: string, destination: CatalogCategory['destination']): CatalogCategory {
  return {
    id,
    label: 'Support',
    description: 'Ask for help.',
    icon: 'message',
    color: 'sky',
    portalVisible: true,
    destination,
    preset: 'custom',
    ...categoryForm('custom'),
  };
}

function supportCatalog(preset: 'custom' | 'feature-request' = 'custom') {
  const settings = toCategoryCatalog();
  settings.categories.push({
    ...customCategory('support', 'reports'),
    preset,
    ...categoryForm(preset),
  });
  return settings;
}

async function installSupportCatalog() {
  const categories = supportCatalog();
  Result.unwrap(await settingsService.update({ categories }));
  return categories;
}

it('limits global and project writes to admins and rejects alternate project settings paths', async () => {
  const categories = toCategoryCatalog();
  expect(
    (await write('/projects', { name: 'Bypass', settings: { categories } }, 'POST')).status
  ).toBe(400);
  for (const settings of [{ categories }, { archivedCategories: categories.categories }]) {
    expect((await write('/projects/' + project.id, { settings }, 'PATCH')).status).toBe(400);
  }
  for (const role of ['editor', 'viewer'] as const) {
    cookie = (await login(role)).cookie;
    expect((await write('/settings', { categories })).status).toBe(403);
    for (const method of ['PUT', 'DELETE'])
      expect((await write(`/projects/${project.id}/categories`, categories, method)).status).toBe(
        403
      );
  }
});

it('rejects invalid defaults, duplicate and reserved IDs, malformed translations, and weakened presets', async () => {
  const categories = toCategoryCatalog();
  const bug = category(categories, 'bug-report');
  for (const change of [
    { public: true },
    { portalVisible: false },
    { archived: true },
    { id: 'uncategorized' },
    { id: 'feedback' },
    { color: 'invalid' },
    { icon: 'invalid' },
    { translations: { xx: { label: 'Example' } } },
    { fields: { ...bug.fields, title: 'optional' } },
    { fields: { ...bug.fields, email: undefined } },
    { destination: 'archive' },
    { destination: 'feedback' },
  ]) {
    const changed = {
      ...categories,
      categories: categories.categories.map((item) =>
        item === bug ? { ...bug, ...change } : item
      ),
    };
    expect((await write('/settings', { categories: changed })).status).toBe(400);
  }
  for (const field of ['label', 'description']) {
    const changed = structuredClone(categories);
    category(changed, 'bug-report').translations = { de: { [field]: '   ' } };
    const response = await write('/settings', { categories: changed });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(`Enter a translated ${field} or omit it`);
  }
  expect(
    (await write('/settings', { categories: { ...categories, defaultCategoryId: 'missing' } }))
      .status
  ).toBe(400);
  expect((await config()).map((item) => item.id)).toEqual(['bug-report']);
});

it('uses the portal default for portal and staff while widget eligibility follows selected forms', async () => {
  const categories = toCategoryCatalog();
  const bug = category(categories, 'bug-report');
  bug.portalVisible = false;
  category(categories, 'feature-request').portalVisible = true;
  categories.defaultCategoryId = 'feature-request';
  expect((await write('/settings', { categories })).status).toBe(200);
  expect(Result.unwrap(await categoriesService.select(project.id, undefined, 'portal')).id).toBe(
    'feature-request'
  );
  expect((await categoriesService.select(project.id, 'bug-report', 'portal')).success).toBe(false);
  expect(Result.unwrap(await categoriesService.select(project.id, 'bug-report', 'manual')).id).toBe(
    'bug-report'
  );
  expect(
    Result.unwrap(await categoriesService.select(project.id, undefined, 'widget'))
  ).toMatchObject({ id: 'bug-report', public: true });
  expect((await submit('feature-request')).status).toBe(400);
  expect(await stored()).toMatchObject({
    categoryId: 'bug-report',
    originalCategoryId: 'bug-report',
    originalCategoryLabel: 'Bug Report',
    originalCategoryPreset: 'bug-report',
  });
  const manual = Result.unwrap(
    await reportsService.createManual({ projectId: project.id, title: 'Manual report' }, admin)
  );
  expect(manual.categoryId).toBe('feature-request');
  expect((await submit('feedback', 'Great work')).status).toBe(400);
  expect((await submit('unknown')).status).toBe(400);
  expect((await submit('')).status).toBe(400);
  await selectForms(['feature-request']);
  expect((await submit('bug-report')).status).toBe(400);
  expect((await submit()).status).toBe(400);
  await selectForms(['feature-request', 'bug-report']);
  bug.archived = true;
  expect((await write('/settings', { categories })).status).toBe(200);
  expect((await submit('bug-report')).status).toBe(400);
  expect((await submit()).status).toBe(400);
  expect((await categoriesService.select(project.id, 'bug-report', 'manual')).success).toBe(false);
  bug.archived = false;
  Result.unwrap(await settingsService.update({ categories }));
  expect((await stored('bug-report')).categoryId).toBe('bug-report');
  expect((await config()).map((item) => item.id)).toEqual(['feature-request', 'bug-report']);
});

it('keeps snapshots stable, locks presets after deletion, and allows presentation edits', async () => {
  const first = await stored();
  const categories = toCategoryCatalog();
  const bug = category(categories, 'bug-report');
  Object.assign(bug, {
    label: 'Problem',
    color: 'pink',
    icon: 'flag',
    translations: { de: { label: 'Störung' } },
  });
  Result.unwrap(await settingsService.update({ categories }));
  const invalid = structuredClone(categories);
  category(invalid, bug.id).destination = 'feedback';
  await expect(settingsRepo.set('categories', invalid)).rejects.toThrow(/cannot target feedback/);
  const { portalVisible: _visibility, ...form } = bug;
  expect((await config())[0]).toMatchObject({ ...form, public: true });
  expect(await reportsRepo.findById(first.id)).toMatchObject({
    originalCategoryLabel: 'Bug Report',
    originalDestination: 'reports',
    categoryId: bug.id,
  });
  expect((await reportsRepo.find({})).data[0]?.originalCategoryPreset).toBe('bug-report');
  bug.preset = 'custom';
  expect((await write('/settings', { categories })).status).toBe(409);
  expect((await write(`/projects/${project.id}/categories`, categories)).status).toBe(409);
  await reportsRepo.delete(first.id);
  expect((await write('/settings', { categories })).status).toBe(409);
});

it('retains shared IDs across renamed overrides and separates identically named project-only categories', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const local = toCategoryCatalog();
  category(local, 'bug-report').label = 'Local bug';
  const extra = customCategory('first-only', 'reports');
  local.categories.push(extra);
  const path = `/projects/${project.id}/categories`;
  expect((await write(path, local)).status).toBe(200);
  expect((await categoriesService.saveProject(second.id, local)).success).toBe(false);
  const other = toCategoryCatalog();
  other.categories.push({ ...extra, id: 'second-only' });
  Result.unwrap(await categoriesService.saveProject(second.id, other));
  await selectForms(['bug-report', 'first-only', 'second-only']);
  expect((await config(second)).map((item) => item.id)).toEqual(['bug-report', 'second-only']);
  expect((await submit('second-only')).status).toBe(400);
  const first = await stored();
  const shared = Result.unwrap(
    await reportsService.createManual({ projectId: second.id, title: 'Second report' }, admin)
  );
  expect(first.categoryId).toBe(shared.categoryId);
  expect(first.originalCategoryLabel).toBe('Local bug');
  expect(shared.originalCategoryLabel).toBe('Bug Report');
  const record = await stored(extra.id);
  expect((await write(path, toCategoryCatalog())).status).toBe(409);
  getDb().run("UPDATE reports SET category_id='bug-report' WHERE id=?", [record.id]);
  expect((await write(path, toCategoryCatalog())).status).toBe(409);
  expect((await write(path, undefined, 'DELETE')).status).toBe(200);
  const global = toCategoryCatalog();
  category(global, 'bug-report').label = 'Global change';
  Result.unwrap(await settingsService.update({ categories: global }));
  expect((await config())[0]?.label).toBe('Global change');
  expect((await config(second))[0]?.label).toBe('Bug Report');
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.customProjectIds).toEqual([second.id]);
  const resumed = bundle.projectCategories[project.id]!;
  expect(category(resumed, extra.id)).toMatchObject({
    id: extra.id,
    archived: true,
    portalVisible: false,
  });
  expect((await categoriesService.resolve(project.id)).categories).toEqual(resumed.categories);
  expect((await categoriesService.select(project.id, extra.id, 'manual')).success).toBe(false);
  expect((await submit(extra.id)).status).toBe(400);
  const restored = structuredClone(resumed);
  category(restored, extra.id).archived = false;
  Result.unwrap(await categoriesService.saveProject(project.id, restored));
  expect(Result.unwrap(await categoriesService.select(project.id, extra.id, 'manual'))?.label).toBe(
    'Support'
  );
  expect((await categoriesService.select(project.id, extra.id, 'portal')).success).toBe(false);
});

it('keeps one preset across global and custom lists even before the first submission', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const path = `/projects/${project.id}/categories`;
  const global = await installSupportCatalog();
  const changed = supportCatalog('feature-request');
  expect((await write(path, changed)).status).toBe(409);
  expect((await write('/settings', { categories: changed })).status).toBe(200);
  expect(category(await categoriesService.resolve(second.id), 'support').preset).toBe(
    'feature-request'
  );
  expect((await write(path, global)).status).toBe(409);
  category(changed, 'support').archived = true;
  expect((await write(path, changed)).status).toBe(200);
  expect((await categoriesService.getAllForClient()).lockedIds).toContain('support');
  expect((await write('/settings', { categories: global })).status).toBe(409);
  expect((await write(path, global)).status).toBe(409);
  expect((await write(path, undefined, 'DELETE')).status).toBe(200);
  expect((await write('/settings', { categories: global })).status).toBe(200);
  expect((await categoriesService.getAllForClient()).lockedIds).not.toContain('support');
});

it('re-adds a removed inherited ID only with the shared preset, including after deletion and reset', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const path = `/projects/${project.id}/categories`;
  await installSupportCatalog();
  const local = toCategoryCatalog();
  expect((await write(path, local)).status).toBe(200);
  expect((await write(path, supportCatalog('feature-request'))).status).toBe(409);
  const first = Result.unwrap(
    await reportsService.createManual(
      { projectId: second.id, title: 'Support', categoryId: 'support' },
      admin
    )
  );
  expect(first.originalCategoryPreset).toBe('custom');
  expect(categoriesRepo.lockedPreset('support')).toBe('custom');
  await reportsRepo.delete(first.id);
  const bundle = Result.unwrap(await categoriesService.getProjectBundle(project.id));
  expect(bundle.lockedIds).toContain('support');
  expect((await write(path, bundle.globalCategories)).status).toBe(200);
  expect((await write(path, supportCatalog('feature-request'))).status).toBe(409);
  expect((await write(path, undefined, 'DELETE')).status).toBe(200);
  expect((await write('/settings', { categories: supportCatalog('feature-request') })).status).toBe(
    409
  );
  const next = Result.unwrap(
    await reportsService.createManual(
      { projectId: project.id, title: 'More', categoryId: 'support' },
      admin
    )
  );
  expect(next.originalCategoryPreset).toBe('custom');
  if (next.status === null) throw new Error('Expected an actionable support report');
  await expect(
    reportsRepo.create({ ...next, originalCategoryPreset: 'feature-request' })
  ).rejects.toThrow('preset');
  expect((await reportsRepo.find({})).total).toBe(1);
});

it('rejects divergent stored settings on first intake and prevents reset to a conflicting preset', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  await installSupportCatalog();
  const categories = supportCatalog('feature-request');
  projectsRepo.mutateSettings(project.id, (settings) => ({ ...settings, categories }));
  expect((await submit('support')).status).toBe(400);
  expect((await categoriesService.select(project.id, 'support', 'portal')).success).toBe(false);
  expect((await categoriesService.select(second.id, 'support', 'manual')).success).toBe(false);
  expect(categoriesRepo.lockedPreset('support')).toBeUndefined();
  categoriesRepo.lockPreset('support', 'feature-request');
  expect((await categoriesService.select(second.id, 'support', 'manual')).success).toBe(false);
  expect((await write(`/projects/${project.id}/categories`, undefined, 'DELETE')).status).toBe(409);
  expect(Result.unwrap(await categoriesService.getProjectBundle(project.id)).isCustom).toBe(true);
  expect((await write('/settings', { categories })).status).toBe(200);
  expect((await write(`/projects/${project.id}/categories`, undefined, 'DELETE')).status).toBe(200);
  await selectForms(['bug-report', 'support']);
  expect((await stored('support')).originalCategoryPreset).toBe('feature-request');
});

it('allows project-only preset edits until use and checks the lock on archive and restore', async () => {
  const local = toCategoryCatalog();
  const item = customCategory('local-support', 'feedback');
  local.categories.push(item);
  const path = `/projects/${project.id}/categories`;
  expect((await write(path, local)).status).toBe(200);
  Object.assign(item, { preset: 'feedback', ...categoryForm('feedback') });
  expect((await write(path, local)).status).toBe(200);
  await selectForms(['bug-report'], [item.id, 'feedback']);
  expect((await stored(item.id, 'Great work')).originalCategoryPreset).toBe('feedback');
  item.archived = true;
  expect((await write(path, local)).status).toBe(200);
  Object.assign(item, { preset: 'custom', ...categoryForm('custom') });
  expect((await write(path, local)).status).toBe(409);
  expect((await write(path, undefined, 'DELETE')).status).toBe(200);
  item.archived = false;
  expect((await write(path, local)).status).toBe(409);
  Object.assign(item, { preset: 'feedback', ...categoryForm('feedback') });
  expect((await write(path, local)).status).toBe(200);
});

it('rejects legacy intake when the bug preset conflicts with the stored lock', async () => {
  categoriesRepo.lockPreset('bug-report', 'custom');
  expect((await submit('bug-report')).status).toBe(400);
  expect((await submit()).status).toBe(400);
  expect(categoriesRepo.lockedPreset('bug-report')).toBe('custom');
});

it('releases a shared preset after the other custom project is deleted', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const local = await installSupportCatalog();
  Result.unwrap(await categoriesService.saveProject(project.id, local));
  Result.unwrap(await categoriesService.saveProject(second.id, local));
  Result.unwrap(await settingsService.update({ categories: toCategoryCatalog() }));
  const path = `/projects/${project.id}/categories`;
  expect((await write(path, supportCatalog('feature-request'))).status).toBe(409);
  await projectsRepo.delete(second.id);
  expect((await write(path, supportCatalog('feature-request'))).status).toBe(200);
});

it('ignores deleted copies for editing and intake but reserves their IDs and submission locks', async () => {
  const other = await projectsRepo.create({ name: 'Other' });
  const local = await installSupportCatalog();
  const extra = { ...customCategory('private-support', 'reports'), portalVisible: false };
  local.categories.push(extra);
  Result.unwrap(await categoriesService.saveProject(project.id, local));
  const first = await stored();
  await reportsRepo.delete(first.id);
  const conflict = await write('/settings', { categories: supportCatalog('feature-request') });
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).toContain(project.name);
  expect((await write(`/projects/${project.id}`, undefined, 'DELETE')).status).toBe(200);
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.customProjectIds).toEqual([]);
  expect(bundle.lockedIds).toEqual(['bug-report']);
  const changed = supportCatalog('feature-request');
  expect((await write('/settings', { categories: changed })).status).toBe(200);
  expect(Result.unwrap(await categoriesService.select(other.id, 'support', 'manual'))?.preset).toBe(
    'feature-request'
  );
  category(changed, 'bug-report').preset = 'custom';
  expect((await write('/settings', { categories: changed })).status).toBe(409);
  const reused = supportCatalog('feature-request');
  reused.categories.push(extra);
  expect((await write('/settings', { categories: reused })).status).toBe(400);
  expect((await write(`/projects/${other.id}/categories`, reused)).status).toBe(400);
});

it('restores built-ins globally with translations while keeping the chosen portal default', async () => {
  const settings = toCategoryCatalog();
  const bug = category(settings, 'bug-report');
  const rating = category(settings, 'rating');
  settings.categories = settings.categories.filter((item) => item !== bug && item !== rating);
  category(settings, 'feature-request').portalVisible = true;
  settings.defaultCategoryId = 'feature-request';
  await selectForms(['feature-request']);
  Result.unwrap(await settingsService.update({ categories: settings }));
  const withRemoved = structuredClone(settings);
  withRemoved.categories.push(rating);
  expect((await write(`/projects/${project.id}/categories`, withRemoved)).status).toBe(400);
  const bundle = await categoriesService.getAllForClient();
  for (const original of [bug, rating]) {
    const restored = bundle.builtinCategories.find((item) => item.id === original.id)!;
    expect(restored).toEqual({ ...original, portalVisible: false });
    settings.categories.push(restored);
  }
  expect((await write('/settings', { categories: settings })).status).toBe(200);
  const saved = await categoriesService.getGlobal();
  expect(saved.defaultCategoryId).toBe('feature-request');
  expect((await config()).map((item) => item.id)).toEqual(['feature-request']);
  const restoredRating = category(saved, 'rating');
  for (const locale of SUPPORTED_LOCALES) {
    expect(localizeCategory(restoredRating, locale)).toEqual(localizeCategory(rating, locale));
  }
  expect(localizeCategory(restoredRating, 'de').label).toBe('Produktbewertung');
});

it('restores a built-in using the shared preset and resolves a retained archive only once', async () => {
  const changed = toCategoryCatalog();
  Object.assign(category(changed, 'rating'), { preset: 'feedback', ...categoryForm('feedback') });
  Result.unwrap(await settingsService.update({ categories: changed }));
  Result.unwrap(await categoriesService.saveProject(project.id, changed));
  const without = toCategoryCatalog();
  without.categories = without.categories.filter((item) => item.id !== 'rating');
  Result.unwrap(await settingsService.update({ categories: without }));
  const shared = await categoriesService.getAllForClient();
  expect(shared.builtinCategories.find((item) => item.id === 'rating')?.preset).toBe('feedback');
  Result.unwrap(
    await reportsService.createManual(
      { projectId: project.id, description: 'Please help', categoryId: 'rating' },
      admin
    )
  );
  Result.unwrap(await categoriesService.resetProject(project.id));
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.lockedIds).toContain('rating');
  expect(category(bundle.projectCategories[project.id]!, 'rating')).toMatchObject({
    archived: true,
    portalVisible: false,
    preset: 'feedback',
  });
  expect((await write('/settings', { categories: toCategoryCatalog() })).status).toBe(409);
  const restored = bundle.builtinCategories.find((item) => item.id === 'rating')!;
  expect(restored).toMatchObject({
    preset: 'feedback',
    destination: 'feedback',
    ...categoryForm('feedback'),
    portalVisible: false,
  });
  without.categories.push(restored);
  Result.unwrap(await settingsService.update({ categories: without }));
  const effective = await categoriesService.resolve(project.id);
  expect(effective.categories.filter((item) => item.id === 'rating')).toEqual([restored]);
  Result.unwrap(await categoriesService.saveProject(project.id, effective));
});

it('does not offer a built-in when the stored lock and project disagree', async () => {
  const settings = toCategoryCatalog();
  Result.unwrap(await categoriesService.saveProject(project.id, settings));
  settings.categories = settings.categories.filter((item) => item.id !== 'rating');
  Result.unwrap(await settingsService.update({ categories: settings }));
  categoriesRepo.lockPreset('rating', 'feedback');
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.builtinCategories.some((item) => item.id === 'rating')).toBe(false);
});

function submitJson(data: object) {
  return app.request('/widget/submit', {
    method: 'POST',
    headers: { 'x-api-key': project.apiKey, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
}

it('applies custom report field rules and preserves legacy bug diagnostics', async () => {
  const categories = supportCatalog();
  const support = category(categories, 'support');
  support.fields.email = 'required';
  support.fields.priority = 'hidden';
  expect((await write('/settings', { categories })).status).toBe(200);
  await selectForms(['bug-report', 'support']);
  const request = { categoryId: support.id, title: 'Help needed' };
  const complete = { ...request, reporterEmail: 'visitor@example.org' };
  for (const invalid of [request, { ...complete, priority: 'medium' }]) {
    const res = await submitJson(invalid);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'INVALID_CATEGORY_FIELD' });
  }
  const stale = await submitJson({ ...complete, expectedDestination: 'feedback' });
  expect(stale.status).toBe(400);
  expect(await stale.json()).toMatchObject({ error: 'INVALID_DESTINATION' });
  const res = await submitJson(complete);
  expect(res.status).toBe(201);
  const { reportId } = (await res.json()) as { reportId: string };
  const submission = await reportsRepo.findById(reportId);
  expect(submission?.title).toBe(request.title);
  expect(submission?.originalDestination).toBe('reports');
  expect(submission?.metadata).toEqual({ timestamp: expect.any(String) });
  expect((await stored()).metadata.url).toBe('https://example.org/');
});

it('applies public field rules to feedback and ratings', async () => {
  const categories = toCategoryCatalog();
  const feedback = category(categories, 'feedback');
  feedback.portalVisible = true;
  feedback.fields.email = 'required';
  const rating = category(categories, 'rating');
  rating.portalVisible = true;
  expect((await write('/settings', { categories })).status).toBe(200);
  await selectForms(['bug-report'], ['feedback', 'rating']);
  const message = { categoryId: feedback.id, description: 'Great!', rating: 5 };
  const complete = { ...message, reporterEmail: 'visitor@example.org' };
  for (const invalid of [
    message,
    { ...complete, priority: 'medium' },
    { ...complete, title: 'Hidden' },
    { categoryId: rating.id, rating: 5, reporterName: 'Hidden' },
  ]) {
    const res = await submitJson(invalid);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'INVALID_CATEGORY_FIELD' });
  }
  for (const [data, title] of [
    [complete, 'Great!'],
    [{ categoryId: rating.id, rating: 4, locale: 'de' }, 'Produktbewertung — 4/5'],
  ] as const) {
    const res = await submitJson(data);
    expect(res.status).toBe(201);
    const { reportId } = (await res.json()) as { reportId: string };
    const submission = await reportsRepo.findById(reportId);
    expect(submission?.title).toBe(title);
    expect(submission?.originalDestination).toBe('feedback');
    expect(submission?.metadata).toEqual({ timestamp: expect.any(String) });
  }
});

it('drops hidden legacy fields and media before storage but rejects explicit hidden values', async () => {
  const categories = toCategoryCatalog();
  const bug = category(categories, 'bug-report');
  bug.diagnostics = false;
  Object.assign(bug.fields, {
    priority: 'hidden',
    name: 'hidden',
    email: 'hidden',
    media: 'hidden',
    description: 'hidden',
  });
  Result.unwrap(await settingsService.update({ categories }));
  const payload = {
    submissionId: 'legacy_retry',
    title: 'Broken button',
    priority: 'high',
    reporterName: 'Private',
    reporterEmail: 'private@example.org',
    description: 'Private',
    annotations: { version: 1, canvasAnnotations: [{ objects: [{ type: 'rect' }] }] },
    metadata: { timestamp: 'client' },
  };
  const submitLegacy = () => {
    const form = new FormData();
    form.set('data', JSON.stringify(payload));
    form.append('recording', new File(['hidden'], 'video.webm', { type: 'video/webm' }));
    return app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': project.apiKey },
      body: form,
    });
  };
  const first = await submitLegacy();
  expect(first.status).toBe(201);
  const { reportId } = (await first.json()) as { reportId: string };
  const item = await reportsRepo.findById(reportId);
  expect(item?.priority).toBe('medium');
  expect(item?.reporterEmail).toBeUndefined();
  expect(item?.reporterName).toBeUndefined();
  expect(item?.description).toBeUndefined();
  expect(item?.annotations).toBeUndefined();
  expect(item?.metadata.timestamp).not.toBe('client');
  expect(
    getDb().query('SELECT COUNT(*) AS count FROM files WHERE report_id = ?').get(reportId)
  ).toEqual({ count: 0 });
  expect(await (await submitLegacy()).json()).toMatchObject({ duplicate: true, reportId });
  const explicit = await app.request('/widget/submit', {
    method: 'POST',
    headers: { 'x-api-key': project.apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({ title: payload.title, categoryId: bug.id, priority: 'high' }),
  });
  expect(await explicit.json()).toMatchObject({ error: 'INVALID_CATEGORY_FIELD' });
});

it('preserves allowed context on legacy widget reports hidden from the portal under the effective privacy policy', async () => {
  const categories = toCategoryCatalog();
  category(categories, 'bug-report').portalVisible = false;
  category(categories, 'feature-request').portalVisible = true;
  categories.defaultCategoryId = 'feature-request';
  Result.unwrap(await settingsService.update({ categories, privacy: { euPrivacyMode: true } }));
  const result = await app.request('/widget/submit', {
    method: 'POST',
    headers: { 'x-api-key': project.apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Broken button',
      metadata: {
        url: 'https://example.org/path?private=1#fragment',
        browser: { name: 'Example', version: '1', userAgent: 'test' },
        device: { type: 'desktop', os: 'Linux' },
        viewport: { width: 100, height: 100, devicePixelRatio: 1 },
        timestamp: new Date().toISOString(),
        storageKeys: { cookies: ['private'], localStorage: [], sessionStorage: [] },
      },
    }),
  });
  expect(result.status).toBe(201);
  const { reportId } = (await result.json()) as { reportId: string };
  const item = await reportsRepo.findById(reportId);
  expect(item?.categoryId).toBe('bug-report');
  expect(item?.metadata.url).toBe('https://example.org/path');
  expect(item?.metadata.storageKeys).toBeUndefined();
});

it('accepts title-only legacy clients without inventing fields required by a newer form', async () => {
  const categories = toCategoryCatalog();
  const bug = category(categories, 'bug-report');
  for (const field of Object.keys(bug.fields) as (keyof CatalogCategory['fields'])[]) {
    bug.fields[field] = 'required';
  }
  Result.unwrap(await settingsService.update({ categories }));
  const send = (values: object) =>
    app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': project.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Legacy report', ...values }),
    });
  for (const rating of [undefined, 4] as const) {
    const response = await send({ rating });
    expect(response.status).toBe(201);
    const { reportId } = (await response.json()) as { reportId: string };
    const item = await reportsRepo.findById(reportId);
    expect(item?.rating).toBe(rating);
    expect(item?.categoryId).toBe(bug.id);
    expect(item?.reporterEmail).toBeUndefined();
  }
  for (const invalid of [
    { title: 'abc' },
    { title: '    ' },
    { rating: 0 },
    { rating: 1.5 },
    { rating: 6 },
  ])
    expect((await send(invalid)).status).toBe(400);
  expect(await (await send({ categoryId: bug.id })).json()).toMatchObject({
    error: 'INVALID_RATING',
  });
  expect(await (await send({ categoryId: bug.id, rating: 4 })).json()).toMatchObject({
    error: 'INVALID_CATEGORY_FIELD',
  });
});

function withoutBug() {
  const catalog = toCategoryCatalog();
  category(catalog, 'feature-request').portalVisible = true;
  catalog.defaultCategoryId = 'feature-request';
  catalog.categories = catalog.categories.filter((item) => item.id !== 'bug-report');
  return catalog;
}

it('keeps global and project admin catalogs in the same format as storage', async () => {
  const categories = supportCatalog();
  for (const path of ['/settings', `/projects/${project.id}/categories`]) {
    const response = await write(path, path === '/settings' ? { categories } : categories);
    expect(response.status).toBe(200);
    const saved = (await response.json()) as {
      settings?: { categories: CategoryCatalog };
      categories?: CategoryCatalog;
    };
    expect(saved.settings?.categories ?? saved.categories).toEqual(categories);
  }
  expect(await settingsRepo.get('categories')).toEqual(categories);
  expect((await projectsRepo.findById(project.id))?.settings.categories).toEqual(categories);
  for (const path of ['/settings/categories', `/projects/${project.id}/categories`]) {
    const response = await app.request(portalOrigin + path, { headers: { cookie } });
    expect(response.status).toBe(200);
    const bundle = await response.text();
    expect(bundle).toContain('"portalVisible":');
    expect(bundle).not.toContain('"public":');
  }
});

it('preserves destination locks before use across edits, copies, archive, removal and reuse', async () => {
  const categories = await installSupportCatalog();
  const invalid = structuredClone(categories);
  const support = category(invalid, 'support');
  support.destination = 'feedback';
  expect(categoriesRepo.lockedPreset(support.id)).toBeUndefined();
  const path = `/projects/${project.id}/categories`;
  expect((await write(path, invalid)).status).toBe(409);
  expect((await write('/settings', { categories: invalid })).status).toBe(409);
  support.archived = true;
  expect((await write(path, invalid)).status).toBe(409);
  Result.unwrap(await settingsService.update({ categories: toCategoryCatalog() }));
  expect((await write(path, invalid)).status).toBe(409);
  expect((await write('/settings', { categories: invalid })).status).toBe(409);
  support.id = 'new-support';
  support.archived = false;
  expect((await write(path, invalid)).status).toBe(200);
  expect(categoriesRepo.lockedDestination(support.id)).toBe('feedback');
  Result.unwrap(await categoriesService.resetProject(project.id));
  support.destination = 'reports';
  expect((await write('/settings', { categories: invalid })).status).toBe(409);
});

it('checks the global catalog even with no inheritors and rolls back unrelated settings', async () => {
  const pinned = Result.unwrap(
    await widgetProfilesService.create({
      name: 'Feedback only',
      enabledPurposes: ['feedback'],
      assignToProjectId: project.id,
    })
  );
  const categories = withoutBug();
  categories.categories.push(customCategory('transient', 'reports'));
  const response = await write('/settings', { categories, appName: 'Should roll back' });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: 'WIDGET_PROFILE_INCOMPATIBLE',
    issues: [{ projectId: null, purpose: 'reports', unavailableCategoryIds: ['bug-report'] }],
  });
  expect((await settingsRepo.getAll()).appName).toBe('BugPin');
  expect(categoriesRepo.lockedDestination('transient')).toBeUndefined();
  expect((await projectsRepo.findById(project.id))?.widgetProfileId).toBe(pinned.id);
});

it('checks pins and inheritors using global categories but skips replacement catalogs', async () => {
  const pinned = await projectsRepo.create({ name: 'Pinned' });
  const custom = await projectsRepo.create({
    name: 'Custom',
    settings: { categories: toCategoryCatalog() },
  });
  Result.unwrap(await widgetProfilesService.assign(pinned.id, widgetProfilesRepo.findDefault().id));
  const result = await settingsService.update({ categories: withoutBug() });
  expect(result).toMatchObject({ code: 'WIDGET_PROFILE_INCOMPATIBLE' });
  const ids = result.issues?.flatMap((issue) =>
    issue.kind === 'unavailable' ? [issue.projectId] : []
  );
  expect(ids).toEqual([null, pinned.id, project.id]);
  expect(ids).not.toContain(custom.id);
  const profile = Result.unwrap(
    await widgetProfilesService.create({
      name: 'Feedback only',
      enabledPurposes: ['feedback'],
      assignToProjectId: pinned.id,
    })
  );
  const catalog = toCategoryCatalog();
  for (const id of profile.config.feedback.forms.categoryIds) category(catalog, id).archived = true;
  const response = await write('/settings', { categories: catalog });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: 'WIDGET_PROFILE_INCOMPATIBLE',
    issues: [{ projectId: pinned.id, projectName: pinned.name, purpose: 'feedback' }],
  });
});

it('blocks removing or archiving the last project form and resetting a project-only profile', async () => {
  const path = `/projects/${project.id}/categories`;
  const local = supportCatalog();
  Result.unwrap(await categoriesService.saveProject(project.id, local));
  const profile = Result.unwrap(
    await widgetProfilesService.create({
      name: 'Local',
      enabledPurposes: ['reports'],
      assignToProjectId: project.id,
    })
  );
  profile.config.reports.forms = { categoryIds: ['support'], defaultCategoryId: 'support' };
  Result.unwrap(
    await widgetProfilesService.update(profile.id, {
      name: profile.name,
      config: profile.config,
      expectedUpdatedAt: profile.updatedAt,
    })
  );
  category(local, 'support').archived = true;
  for (const next of [local, toCategoryCatalog(), undefined]) {
    const response = await write(path, next, next ? 'PUT' : 'DELETE');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: 'WIDGET_PROFILE_INCOMPATIBLE',
      issues: [{ projectId: project.id, purpose: 'reports', unavailableCategoryIds: ['support'] }],
    });
    expect((await projectsRepo.findById(project.id))?.settings.categories).toEqual(
      supportCatalog()
    );
  }
});

it('checks project creation and restoration against the current profile, including deleted pins', async () => {
  const categories = withoutBug();
  expect(await projectsService.create({ name: 'Invalid', settings: { categories } })).toMatchObject(
    {
      code: 'WIDGET_PROFILE_INCOMPATIBLE',
      issues: [{ projectName: 'Invalid' }],
    }
  );
  expect(await projectsRepo.count()).toBe(1);
  await selectForms(['bug-report', 'feature-request']);
  const shop = Result.unwrap(
    await projectsService.create({ name: 'Shop', settings: { categories } })
  );
  const id = widgetProfilesRepo.findDefault().id;
  Result.unwrap(await widgetProfilesService.assign(shop.id, id));
  Result.unwrap(await projectsService.delete(shop.id));
  await selectForms(['bug-report']);
  expect(await projectsService.restore(shop.id)).toMatchObject({
    code: 'WIDGET_PROFILE_INCOMPATIBLE',
    issues: [{ projectId: shop.id, projectName: shop.name }],
  });
  expect(await projectsRepo.findById(shop.id)).toBeNull();
  await selectForms(['feature-request']);
  expect(Result.unwrap(await projectsService.restore(shop.id))).toMatchObject({
    widgetProfileId: id,
    settings: { categories },
  });
});

it('serializes competing catalog writes and assignments without accepting an invalid pair', async () => {
  const profile = Result.unwrap(
    await widgetProfilesService.create({
      name: 'Shop feedback',
      enabledPurposes: ['feedback'],
    })
  );
  const catalog = toCategoryCatalog();
  catalog.categories = catalog.categories.filter((item) => item.destination === 'reports');
  const [save, assign] = await Promise.all([
    categoriesService.saveProject(project.id, catalog),
    widgetProfilesService.assign(project.id, profile.id),
  ]);
  expect(save.success).toBe(true);
  expect(assign).toMatchObject({ code: 'WIDGET_PROFILE_INCOMPATIBLE' });
  Result.unwrap(await categoriesService.resetProject(project.id));
  const [pin, remove] = await Promise.all([
    widgetProfilesService.assign(project.id, profile.id),
    categoriesService.saveProject(project.id, catalog),
  ]);
  expect(pin.success).toBe(true);
  expect(remove).toMatchObject({ code: 'WIDGET_PROFILE_INCOMPATIBLE' });
  expect((await projectsRepo.findById(project.id))?.settings.categories).toBeUndefined();
});

it('keeps license checks on catalog edits, project creation and restoration', async () => {
  const license = getEEProjectLicenseService();
  if (!license) return;
  Result.unwrap(await categoriesService.saveProject(project.id, supportCatalog()));
  const path = `/projects/${project.id}/categories`;
  using access = spyOn(license, 'checkAccess').mockReturnValue(
    Result.fail('Read-only', 'PROJECT_NOT_LICENSED')
  );
  expect((await write(path, toCategoryCatalog())).status).toBe(403);
  expect((await write(path, undefined, 'DELETE')).status).toBe(403);
  expect(access).toHaveBeenCalledWith(project.id);
  Result.unwrap(await projectsService.delete(project.id));
  using reserve = spyOn(license, 'reserveProject').mockReturnValue(
    Result.fail('Full', 'PROJECT_LIMIT_REACHED')
  );
  expect(await projectsService.restore(project.id)).toMatchObject({
    code: 'PROJECT_LIMIT_REACHED',
  });
  expect(reserve).toHaveBeenCalledWith(project.id);
  expect(await projectsService.create({ name: 'Another' })).toMatchObject({
    code: 'PROJECT_LIMIT_REACHED',
  });
  expect(await projectsRepo.count()).toBe(0);
});

it('checks restored inherited projects against the latest default and shared preset locks', async () => {
  const local = toCategoryCatalog();
  local.categories = local.categories.filter((item) => item.destination === 'reports');
  Result.unwrap(await categoriesService.saveProject(project.id, local));
  Result.unwrap(await projectsService.delete(project.id));
  const initial = widgetProfilesRepo.findDefault();
  const next = Result.unwrap(
    await widgetProfilesService.create({
      name: 'Feedback only',
      enabledPurposes: ['feedback'],
    })
  );
  Result.unwrap(await widgetProfilesService.setDefault(next.id));
  expect(await projectsService.restore(project.id)).toMatchObject({
    code: 'WIDGET_PROFILE_INCOMPATIBLE',
    issues: [{ projectId: project.id, purpose: 'feedback' }],
  });
  Result.unwrap(await widgetProfilesService.setDefault(initial.id));
  const global = toCategoryCatalog();
  category(global, 'bug-report').preset = 'custom';
  Result.unwrap(await settingsService.update({ categories: global }));
  expect(await projectsService.restore(project.id)).toMatchObject({ code: 'CATEGORY_ITEM_IN_USE' });
  expect(await projectsRepo.findById(project.id)).toBeNull();
});
