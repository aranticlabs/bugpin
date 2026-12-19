import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Hono } from 'hono';
import {
  categoryForm,
  defaultCategorySettings,
  localizeCategory,
  SUPPORTED_LOCALES,
  type CategoryItem,
  type Project,
} from '@shared/types';
import { getDb } from '../src/database/database';
import { categoriesRepo } from '../src/database/repositories/categories.repo';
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
  for (const field of ['label', 'description']) {
    const changed = structuredClone(categories);
    changed.categories[0]!.translations = { de: { [field]: '   ' } };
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
  expect((await submit('question', 'Great work')).status).toBe(400);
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

function feedbackQuestion() {
  const settings = defaultCategorySettings();
  Object.assign(settings.categories[4]!, { preset: 'feedback', ...categoryForm('feedback') });
  return settings;
}

it('keeps one preset across global and custom lists even before the first submission', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const path = `/projects/${project.id}/categories`;
  const global = defaultCategorySettings();
  const changed = feedbackQuestion();
  expect((await write(path, changed)).status).toBe(409);
  expect((await write('/settings', { categories: changed })).status).toBe(200);
  expect((await categoriesService.resolve(second.id)).categories[4]?.preset).toBe('feedback');
  expect((await write(path, global)).status).toBe(409);
  changed.categories[4]!.archived = true;
  expect((await write(path, changed)).status).toBe(200);
  expect((await categoriesService.getAllForClient()).lockedIds).toContain('question');
  expect((await write('/settings', { categories: global })).status).toBe(409);
  expect((await write(path, global)).status).toBe(409);
  expect((await write(path, undefined, 'DELETE')).status).toBe(200);
  expect((await write('/settings', { categories: global })).status).toBe(200);
  expect((await categoriesService.getAllForClient()).lockedIds).not.toContain('question');
});

it('re-adds a removed inherited ID only with the shared preset, including after deletion and reset', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const path = `/projects/${project.id}/categories`;
  const local = defaultCategorySettings();
  local.categories.pop();
  expect((await write(path, local)).status).toBe(200);
  expect((await write(path, feedbackQuestion())).status).toBe(409);
  const first = Result.unwrap(
    await reportsService.createManual(
      { projectId: second.id, title: 'Question', categoryId: 'question' },
      admin
    )
  );
  expect(first.originalCategoryPreset).toBe('custom');
  expect(categoriesRepo.lockedPreset('question')).toBe('custom');
  await reportsRepo.delete(first.id);
  const bundle = Result.unwrap(await categoriesService.getProjectBundle(project.id));
  expect(bundle.lockedIds).toContain('question');
  expect((await write(path, bundle.globalCategories)).status).toBe(200);
  expect((await write(path, feedbackQuestion())).status).toBe(409);
  expect((await write(path, undefined, 'DELETE')).status).toBe(200);
  expect((await write('/settings', { categories: feedbackQuestion() })).status).toBe(409);
  const next = Result.unwrap(
    await reportsService.createManual(
      { projectId: project.id, title: 'More', categoryId: 'question' },
      admin
    )
  );
  expect(next.originalCategoryPreset).toBe('custom');
  if (next.status === null) throw new Error('Expected an actionable question');
  await expect(reportsRepo.create({ ...next, originalCategoryPreset: 'feedback' })).rejects.toThrow(
    'preset'
  );
  expect((await reportsRepo.find({})).total).toBe(1);
});

it('rejects divergent stored settings on first intake and prevents reset to a conflicting preset', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const categories = feedbackQuestion();
  categories.categories[4]!.public = true;
  projectsRepo.mutateSettings(project.id, (settings) => ({ ...settings, categories }));
  expect((await submit('question', 'Great work')).status).toBe(400);
  expect((await categoriesService.select(project.id, 'question', 'portal')).success).toBe(false);
  expect((await categoriesService.select(second.id, 'question', 'manual')).success).toBe(false);
  expect(categoriesRepo.lockedPreset('question')).toBeUndefined();
  categoriesRepo.lockPreset('question', 'feedback');
  expect((await categoriesService.select(second.id, 'question', 'manual')).success).toBe(false);
  expect((await write(`/projects/${project.id}/categories`, undefined, 'DELETE')).status).toBe(409);
  expect(Result.unwrap(await categoriesService.getProjectBundle(project.id)).isCustom).toBe(true);
  expect((await write('/settings', { categories })).status).toBe(200);
  expect((await write(`/projects/${project.id}/categories`, undefined, 'DELETE')).status).toBe(200);
  expect((await stored('question', 'Great work')).originalCategoryPreset).toBe('feedback');
});

it('allows project-only preset edits until use and checks the lock on archive and restore', async () => {
  const local = defaultCategorySettings();
  const item = { ...local.categories[4]!, id: 'local-question', public: true };
  local.categories.push(item);
  const path = `/projects/${project.id}/categories`;
  expect((await write(path, local)).status).toBe(200);
  Object.assign(item, { preset: 'feedback', ...categoryForm('feedback') });
  expect((await write(path, local)).status).toBe(200);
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

it('keeps legacy intake uncategorized when the bug preset conflicts with the stored lock', async () => {
  categoriesRepo.lockPreset('bug-report', 'custom');
  expect((await submit('bug-report')).status).toBe(400);
  const legacy = await stored();
  expect(legacy.categoryId).toBeUndefined();
  expect(legacy.originalCategoryPreset).toBeUndefined();
  expect(categoriesRepo.lockedPreset('bug-report')).toBe('custom');
});

it('releases a shared preset after the other custom project is deleted', async () => {
  const second = await projectsRepo.create({ name: 'Second' });
  const local = defaultCategorySettings();
  Result.unwrap(await categoriesService.saveProject(project.id, local));
  Result.unwrap(await categoriesService.saveProject(second.id, local));
  local.categories.pop();
  Result.unwrap(await settingsService.update({ categories: local }));
  const path = `/projects/${project.id}/categories`;
  expect((await write(path, feedbackQuestion())).status).toBe(409);
  await projectsRepo.delete(second.id);
  expect((await write(path, feedbackQuestion())).status).toBe(200);
});

it('ignores deleted copies for editing and intake but reserves their IDs and submission locks', async () => {
  const other = await projectsRepo.create({ name: 'Other' });
  const local = defaultCategorySettings();
  const extra = { ...local.categories[4]!, id: 'private-question' };
  local.categories.push(extra);
  Result.unwrap(await categoriesService.saveProject(project.id, local));
  const first = await stored();
  await reportsRepo.delete(first.id);
  const conflict = await write('/settings', { categories: feedbackQuestion() });
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).toContain(project.name);
  expect((await write(`/projects/${project.id}`, undefined, 'DELETE')).status).toBe(200);
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.customProjectIds).toEqual([]);
  expect(bundle.lockedIds).toEqual(['bug-report']);
  const changed = feedbackQuestion();
  expect((await write('/settings', { categories: changed })).status).toBe(200);
  expect(
    Result.unwrap(await categoriesService.select(other.id, 'question', 'manual'))?.preset
  ).toBe('feedback');
  changed.categories[0]!.preset = 'custom';
  expect((await write('/settings', { categories: changed })).status).toBe(409);
  const reused = feedbackQuestion();
  reused.categories.push(extra);
  expect((await write('/settings', { categories: reused })).status).toBe(400);
  expect((await write(`/projects/${other.id}/categories`, reused)).status).toBe(400);
});

it('restores built-ins globally with translations while keeping the chosen public default', async () => {
  const settings = defaultCategorySettings();
  const bug = settings.categories.shift()!;
  const question = settings.categories.pop()!;
  settings.categories[0]!.public = true;
  settings.defaultCategoryId = 'feature-request';
  Result.unwrap(await settingsService.update({ categories: settings }));
  const withRemoved = structuredClone(settings);
  withRemoved.categories.push(question);
  expect((await write(`/projects/${project.id}/categories`, withRemoved)).status).toBe(400);
  const bundle = await categoriesService.getAllForClient();
  for (const original of [bug, question]) {
    const restored = bundle.builtinCategories.find((item) => item.id === original.id)!;
    expect(restored).toEqual({ ...original, public: false });
    settings.categories.push(restored);
  }
  expect((await write('/settings', { categories: settings })).status).toBe(200);
  const saved = await categoriesService.getGlobal();
  expect(saved.defaultCategoryId).toBe('feature-request');
  expect((await config()).map((item) => item.id)).toEqual(['feature-request']);
  for (const locale of SUPPORTED_LOCALES) {
    expect(localizeCategory(saved.categories.at(-1)!, locale)).toEqual(
      localizeCategory(question, locale)
    );
  }
  expect(localizeCategory(saved.categories.at(-1)!, 'de').label).toBe('Frage');
});

it('restores a built-in using the shared preset and resolves a retained archive only once', async () => {
  const changed = feedbackQuestion();
  Result.unwrap(await settingsService.update({ categories: changed }));
  Result.unwrap(await categoriesService.saveProject(project.id, changed));
  const without = defaultCategorySettings();
  without.categories.pop();
  Result.unwrap(await settingsService.update({ categories: without }));
  const shared = await categoriesService.getAllForClient();
  expect(shared.builtinCategories.find((item) => item.id === 'question')?.preset).toBe('feedback');
  Result.unwrap(
    await reportsService.createManual(
      { projectId: project.id, title: 'Help', description: 'Please help', categoryId: 'question' },
      admin
    )
  );
  Result.unwrap(await categoriesService.resetProject(project.id));
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.lockedIds).toContain('question');
  expect(bundle.projectCategories[project.id]?.categories.at(-1)?.archived).toBe(true);
  expect((await write('/settings', { categories: defaultCategorySettings() })).status).toBe(409);
  const restored = bundle.builtinCategories.find((item) => item.id === 'question')!;
  expect(restored).toMatchObject({
    preset: 'feedback',
    ...categoryForm('feedback'),
    public: false,
  });
  without.categories.push(restored);
  Result.unwrap(await settingsService.update({ categories: without }));
  const effective = await categoriesService.resolve(project.id);
  expect(effective.categories.filter((item) => item.id === 'question')).toEqual([restored]);
  Result.unwrap(await categoriesService.saveProject(project.id, effective));
});

it('does not offer a built-in when the stored lock and project disagree', async () => {
  const settings = defaultCategorySettings();
  Result.unwrap(await categoriesService.saveProject(project.id, settings));
  settings.categories.pop();
  Result.unwrap(await settingsService.update({ categories: settings }));
  categoriesRepo.lockPreset('question', 'feedback');
  const bundle = await categoriesService.getAllForClient();
  expect(bundle.builtinCategories.some((item) => item.id === 'question')).toBe(false);
});

it('applies public field rules independently of destination and preserves legacy bug diagnostics', async () => {
  const categories = defaultCategorySettings();
  const feedback = categories.categories.find((item) => item.preset === 'feedback')!;
  feedback.public = true;
  feedback.fields.email = 'required';
  feedback.destination = 'reports';
  const rating = categories.categories.find((item) => item.preset === 'rating')!;
  rating.public = true;
  expect((await write('/settings', { categories })).status).toBe(200);
  const send = (data: object) =>
    app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': project.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
  const message = { categoryId: feedback.id, description: 'Great!', rating: 5 };
  const complete = { ...message, reporterEmail: 'visitor@example.org' };
  for (const invalid of [
    message,
    { ...complete, priority: 'medium' },
    { ...complete, title: 'Hidden' },
    { categoryId: rating.id, rating: 5, reporterName: 'Hidden' },
  ]) {
    const res = await send(invalid);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'INVALID_CATEGORY_FIELD' });
  }
  const stale = await send({ ...complete, expectedDestination: 'feedback' });
  expect(await stale.json()).toMatchObject({ error: 'INVALID_DESTINATION' });
  for (const [data, title] of [
    [complete, 'Great!'],
    [{ categoryId: rating.id, rating: 4, locale: 'de' }, 'Produktbewertung — 4/5'],
  ] as const) {
    const res = await send(data);
    expect(res.status).toBe(201);
    const { reportId } = (await res.json()) as { reportId: string };
    const submission = await reportsRepo.findById(reportId);
    expect(submission?.title).toBe(title);
    expect(submission?.metadata).toEqual({ timestamp: expect.any(String) });
  }
  expect((await stored()).metadata.url).toBe('https://example.org/');
});

it('drops hidden legacy fields and media before storage but rejects explicit hidden values', async () => {
  const categories = defaultCategorySettings();
  const bug = categories.categories[0]!;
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

it('preserves allowed context on uncategorized legacy reports under the effective privacy policy', async () => {
  const categories = defaultCategorySettings();
  categories.categories[0]!.public = false;
  categories.categories[1]!.public = true;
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
  expect(item?.categoryId).toBeUndefined();
  expect(item?.metadata.url).toBe('https://example.org/path');
  expect(item?.metadata.storageKeys).toBeUndefined();
});

it('accepts title-only legacy clients without inventing fields required by a newer form', async () => {
  const categories = defaultCategorySettings();
  const bug = categories.categories[0]!;
  for (const field of Object.keys(bug.fields) as (keyof CategoryItem['fields'])[]) {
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
