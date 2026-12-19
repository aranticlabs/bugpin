import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { defaultCategorySettings, type CategoryItem, type Project } from '@shared/types';
import { getDb } from '../src/database/database';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { projectsRoutes } from '../src/routes/api/projects';
import { settingsRoutes } from '../src/routes/api/settings';
import { widgetRoutes } from '../src/routes/widget/submit';
import { categoriesService } from '../src/services/categories.service';
import { settingsService } from '../src/services/settings.service';
import { reportsService } from '../src/services/reports.service';
import { Result } from '../src/utils/result';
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
function submit(categoryId?: string) {
  const form = new FormData();
  form.set(
    'data',
    JSON.stringify({
      title: 'Example report',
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
async function stored(categoryId?: string) {
  const response = await submit(categoryId);
  expect(response.status).toBe(201);
  const { reportId } = (await response.json()) as { reportId: string };
  return (await reportsRepo.findById(reportId))!;
}

it('limits global and project writes to admins and rejects alternate project settings paths', async () => {
  const categories = defaultCategorySettings();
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
  const categories = defaultCategorySettings();
  const bug = categories.categories[0]!;
  for (const change of [
    { public: false },
    { archived: true },
    { id: 'uncategorized' },
    { id: 'feedback' },
    { color: 'invalid' },
    { icon: 'invalid' },
    { translations: { xx: { label: 'Example' } } },
    { translations: { de: { label: ' ' } } },
    { fields: { ...bug.fields, title: 'optional' } },
    { fields: { ...bug.fields, email: undefined } },
    { destination: 'archive' },
  ]) {
    const changed = {
      ...categories,
      categories: [{ ...bug, ...change }, ...categories.categories.slice(1)],
    };
    expect((await write('/settings', { categories: changed })).status).toBe(400);
  }
  expect(
    (await write('/settings', { categories: { ...categories, defaultCategoryId: 'missing' } }))
      .status
  ).toBe(400);
  expect((await config()).map((item) => item.id)).toEqual(['bug-report']);
});

it('orders the public default first, uses it for manual creation and keeps missing legacy bug choices actionable', async () => {
  const categories = defaultCategorySettings();
  const bug = categories.categories[0]!;
  categories.categories[1]!.public = true;
  categories.defaultCategoryId = 'feature-request';
  expect((await write('/settings', { categories })).status).toBe(200);
  expect((await config()).map((item) => item.id)).toEqual(['feature-request', 'bug-report']);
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
  expect((await submit('question')).status).toBe(400);
  expect((await submit('unknown')).status).toBe(400);
  expect((await submit('')).status).toBe(400);
  bug.public = false;
  expect((await write('/settings', { categories })).status).toBe(200);
  expect((await submit('bug-report')).status).toBe(400);
  expect((await stored()).categoryId).toBeUndefined();
  bug.public = true;
  bug.archived = true;
  expect((await write('/settings', { categories })).status).toBe(200);
  expect((await submit('bug-report')).status).toBe(400);
  const fallback = await stored();
  expect(fallback.originalCategoryId).toBeUndefined();
  expect(fallback.status).toBe('open');
  expect((await config()).map((item) => item.id)).toEqual(['feature-request']);
  bug.archived = false;
  Result.unwrap(await settingsService.update({ categories }));
  expect((await stored('bug-report')).categoryId).toBe('bug-report');
});

it('keeps snapshots stable, locks presets after deletion, and allows destination and presentation edits', async () => {
  const first = await stored();
  const categories = defaultCategorySettings();
  const bug = categories.categories[0]!;
  Object.assign(bug, {
    label: 'Problem',
    color: 'pink',
    icon: 'flag',
    destination: 'feedback',
    translations: { de: { label: 'Störung' } },
  });
  Result.unwrap(await settingsService.update({ categories }));
  expect((await config())[0]).toMatchObject(bug);
  expect(await reportsRepo.findById(first.id)).toMatchObject({
    originalCategoryLabel: 'Bug Report',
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
  const local = defaultCategorySettings();
  local.categories[0]!.label = 'Local bug';
  const extra = { ...local.categories[4]!, id: 'first-only', label: 'Support', public: true };
  local.categories.push(extra);
  const path = `/projects/${project.id}/categories`;
  expect((await write(path, local)).status).toBe(200);
  expect((await categoriesService.saveProject(second.id, local)).success).toBe(false);
  const other = defaultCategorySettings();
  other.categories.push({ ...extra, id: 'second-only' });
  Result.unwrap(await categoriesService.saveProject(second.id, other));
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
  expect((await write(path, defaultCategorySettings())).status).toBe(409);
  getDb().run("UPDATE reports SET category_id='bug-report' WHERE id=?", [record.id]);
  expect((await write(path, defaultCategorySettings())).status).toBe(409);
  expect((await write(path, undefined, 'DELETE')).status).toBe(200);
  const global = defaultCategorySettings();
  global.categories[0]!.label = 'Global change';
  Result.unwrap(await settingsService.update({ categories: global }));
  expect((await config())[0]?.label).toBe('Global change');
  expect((await config(second))[0]?.label).toBe('Bug Report');
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.customProjectIds).toEqual([second.id]);
  const resumed = bundle.projectCategories[project.id]!;
  expect(resumed.categories.at(-1)).toMatchObject({ id: extra.id, archived: true, public: false });
  expect((await categoriesService.resolve(project.id)).categories).toEqual(resumed.categories);
  expect((await categoriesService.select(project.id, extra.id, 'manual')).success).toBe(false);
  expect((await submit(extra.id)).status).toBe(400);
  const restored = structuredClone(resumed);
  restored.categories.at(-1)!.archived = false;
  Result.unwrap(await categoriesService.saveProject(project.id, restored));
  expect(Result.unwrap(await categoriesService.select(project.id, extra.id, 'manual'))?.label).toBe(
    'Support'
  );
  expect((await categoriesService.select(project.id, extra.id, 'portal')).success).toBe(false);
});
