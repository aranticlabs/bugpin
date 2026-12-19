import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Hono } from 'hono';
import {
  DEFAULT_PROMPT_TIMING,
  resolvePrompts,
  type Prompt,
  type PromptPreferences,
} from '@shared/prompts';
import { SUPPORTED_LOCALES } from '@shared/types';
import { getDb, runMigrations } from '../src/database/database';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { promptRoutes } from '../src/routes/api/prompts';
import { promptPreferencesRoutes } from '../src/routes/widget/prompt-preferences';
import { promptsService } from '../src/services/prompts.service';
import { Result } from '../src/utils/result';
import { openPortalDatabase, portalOrigin } from './portal/helpers';

const app = new Hono()
  .route('/api/v2/prompts', promptRoutes)
  .route('/api/v2/widget', promptPreferencesRoutes);
const prompt: Prompt = {
  id: 'checkout',
  categoryId: 'rating',
  name: 'Checkout',
  enabled: true,
  mode: 'automatic',
  question: {
    en: 'How was checkout?',
    ...Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, l])),
  },
  maybeLater: true,
  neverAsk: true,
};
const globalSettings = { timing: DEFAULT_PROMPT_TIMING, prompts: [prompt] };
let close: () => void;
beforeEach(async () => {
  close = await openPortalDatabase();
});
afterEach(() => close());

async function login(role: 'admin' | 'editor') {
  const user = await usersRepo.create({
    name: role,
    email: role + '@example.test',
    passwordHash: 'unused',
    role,
  });
  const session = await sessionsRepo.create({
    userId: user.id,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  return (body?: unknown, projectId?: string) =>
    app.request(portalOrigin + '/api/v2/prompts' + (projectId ? '/' + projectId : ''), {
      method: body ? 'PUT' : 'GET',
      headers: {
        cookie: 'session=' + session.id,
        origin: portalOrigin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
}

it('persists independent overrides, project-only prompts and reverting without affecting other projects', async () => {
  const a = await projectsRepo.create({ name: 'First', settings: { activityCapture: false } });
  const b = await projectsRepo.create({ name: 'Second' });
  const admin = await login('admin');
  expect(await (await admin()).json()).toEqual({
    success: true,
    global: { timing: DEFAULT_PROMPT_TIMING, prompts: [] },
  });
  expect((await admin(globalSettings)).status).toBe(200);
  const local = { ...prompt, id: 'local' };
  const overrides = {
    prompts: [{ ...prompt, enabled: false }, local],
    timing: { repeatDays: 50 },
    order: ['local', 'checkout'],
  };
  expect((await admin(overrides, a.id)).status).toBe(200);
  expect((await admin({ ...globalSettings, prompts: [prompt, local] })).status).toBe(400);
  const changed = {
    ...globalSettings,
    prompts: [
      { ...prompt, name: 'Updated' },
      { ...prompt, id: 'new' },
    ],
  };
  expect((await admin(changed)).status).toBe(200);
  const bundle = Result.unwrap(await promptsService.bundle(a.id));
  expect(bundle).toEqual({ global: changed, project: overrides });
  expect(resolvePrompts(bundle.global, bundle.project).prompts.map((p) => p.id)).toEqual([
    'local',
    'checkout',
    'new',
  ]);
  expect(Result.unwrap(await promptsService.bundle(b.id)).project).toEqual({ prompts: [] });
  expect((await admin({ prompts: [] }, a.id)).status).toBe(200);
  expect((await projectsRepo.findById(a.id))?.settings.activityCapture).toBe(false);
  expect((await admin(undefined, 'missing')).status).toBe(404);
  expect((await admin({ prompts: [] }, 'missing')).status).toBe(404);
});

it('limits prompt editing to admins and rejects malformed IDs, timing, translations and duplicates', async () => {
  const editor = await login('editor');
  expect((await editor(globalSettings)).status).toBe(403);
  expect((await editor()).status).toBe(403);
  const admin = await login('admin');
  for (const overrides of [
    { id: '' },
    { id: 'a/b' },
    { question: { en: ' ' } },
    { question: { en: 'a', xx: 'b' } },
    { mode: 'always' },
    { timing: { repeatDays: -1 } },
    { question: { en: 'a'.repeat(301) } },
  ]) {
    expect(
      (await admin({ ...globalSettings, prompts: [{ ...prompt, ...overrides }] })).status
    ).toBe(400);
  }
  expect((await admin({ ...globalSettings, prompts: [prompt, prompt] })).status).toBe(400);

  expect((await admin({ prompts: [], order: ['a', 'a'] }, 'x')).status).toBe(400);
});

it('synchronizes restrictions across devices only within the validated widget project and visitor', async () => {
  const a = await projectsRepo.create({
    name: 'A',
    settings: { security: { allowedOrigins: ['shop.example'] } },
  });
  const b = await projectsRepo.create({ name: 'B' });
  const now = Date.now();
  const fresh = { firstVisit: now, pauses: [] };
  const sync = (
    apiKey: string,
    visitor: string,
    preferences: PromptPreferences,
    origin = 'https://shop.example'
  ) =>
    app.request('/api/v2/widget/prompt-preferences', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ visitorKey: visitor.repeat(64), preferences }),
    });
  const state = {
    firstVisit: now - 50,
    never: true,
    pauses: [{ id: 'p', until: now + 100000, othersUntil: now + 50000 }],
  };
  expect((await sync(a.apiKey, 'a', state, 'https://different.example')).status).toBe(403);
  expect((await sync('invalid', 'a', state)).status).toBe(401);
  expect((await sync(a.apiKey, 'x', state)).status).toBe(400);
  expect((await sync(a.apiKey, 'a', { ...state, firstVisit: -1 })).status).toBe(400);
  expect((await sync(a.apiKey, 'a', state)).status).toBe(200);
  const second = await sync(a.apiKey, 'a', fresh);
  expect(second.headers.get('cache-control')).toBe('no-store');
  expect(await second.json()).toMatchObject({ success: true, preferences: state });
  for (const response of [await sync(b.apiKey, 'a', fresh), await sync(a.apiKey, 'b', fresh)]) {
    const data = (await response.json()) as { preferences: PromptPreferences };
    expect(data.preferences.never).toBeFalsy();
    expect(data.preferences.pauses).toEqual([]);
  }
});

it('preserves prompt attribution across reads and migration replay without attributing voluntary reports', async () => {
  const { id: projectId } = await projectsRepo.create({ name: 'Project' });
  const base = { projectId, title: 'Feedback', metadata: { timestamp: new Date().toISOString() } };
  const manual = await reportsRepo.create(base);
  const attribution = { promptId: 'checkout', promptQuestion: 'Wie war der Einkauf?' };
  const prompted = await reportsRepo.create({ ...base, ...attribution });
  getDb().run("DELETE FROM migrations WHERE name='029_widget_prompts.sql'");
  await runMigrations();
  expect(await reportsRepo.findById(prompted.id)).toMatchObject(attribution);
  expect((await reportsRepo.findById(manual.id))?.promptId).toBeUndefined();
  expect((await reportsRepo.findById(manual.id))?.promptQuestion).toBeUndefined();
});

it('drops retired global IDs from persisted order and stale editor saves', async () => {
  const project = await projectsRepo.create({ name: 'Shop' });
  const admin = await login('admin');
  await admin(globalSettings);
  const local = { ...prompt, id: 'local' };
  const layer = { prompts: [local], order: ['local', 'checkout'] };
  expect((await admin(layer, project.id)).status).toBe(200);
  expect((await admin({ ...globalSettings, prompts: [] })).status).toBe(200);
  expect(Result.unwrap(await promptsService.bundle(project.id)).project?.order).toEqual(['local']);
  expect((await admin(layer, project.id)).status).toBe(200);
  expect((await projectsRepo.findById(project.id))?.settings.promptOverrides?.order).toEqual([
    'local',
  ]);
});

it('preserves bounded historical attribution without depending on current invitation settings', async () => {
  const selected = { id: 'rating', preset: 'rating', public: true } as const;
  const input = { promptId: 'checkout', promptQuestion: 'Wie war der Einkauf?' };
  expect(promptsService.attribution(undefined, {})).toEqual(Result.ok({}));
  await promptsService.save(globalSettings);
  expect((await promptsService.forWidget(undefined, [selected]))?.prompts[0]).not.toHaveProperty(
    'name'
  );
  await promptsService.save({ ...globalSettings, prompts: [{ ...prompt, enabled: false }] });
  expect(await promptsService.forWidget(undefined, [selected])).toBeUndefined();
  expect(promptsService.attribution(selected, input)).toEqual(Result.ok(input));
  expect(
    promptsService.attribution({ ...selected, id: 'other', preset: 'feedback' }, input)
  ).toEqual(Result.ok(input));
  expect(promptsService.attribution(selected, { promptQuestion: 'Dynamic' }).success).toBe(true);
  for (const category of [
    undefined,
    { ...selected, public: false },
    { ...selected, archived: true },
    { ...selected, preset: 'bug-report' },
  ] as const) {
    expect(promptsService.attribution(category, input).success).toBe(false);
  }
  for (const invalid of [
    { promptId: 'checkout' },
    { ...input, promptId: 'bad id' },
    { promptQuestion: ' ' },
    { promptQuestion: 'x'.repeat(301) },
  ]) {
    expect(promptsService.attribution(selected, invalid).success).toBe(false);
  }
});

it('retains the invitation and score on promotion and after schema verification', async () => {
  const { id: projectId } = await projectsRepo.create({ name: 'Checkout' });
  const actor = await usersRepo.create({
    name: 'Staff',
    email: 'staff@example.test',
    passwordHash: 'unused',
    role: 'editor',
  });
  const attribution = { promptId: 'checkout', promptQuestion: 'How was checkout?' };
  const submission = await reportsRepo.create({
    projectId,
    title: 'Checkout rating',
    originalDestination: 'feedback',
    originalCategoryId: 'rating',
    originalCategoryPreset: 'rating',
    rating: 4,
    metadata: { timestamp: new Date().toISOString() },
    ...attribution,
  });
  expect(reportsRepo.isActionable(submission.id)).toBe(false);
  const promotion = {
    title: 'Improve checkout',
    status: 'open',
    priority: 'medium',
    promotedBy: actor.id,
  };
  expect(reportsRepo.promote(submission.id, promotion)).toBe(true);
  expect(reportsRepo.promote(submission.id, promotion)).toBe(false);
  getDb().run(
    "DELETE FROM migrations WHERE name IN ('027_submission_lifecycle.sql', '029_widget_prompts.sql')"
  );
  await runMigrations();
  expect(reportsRepo.isActionable(submission.id)).toBe(true);
  expect(await reportsRepo.findById(submission.id)).toMatchObject({
    ...attribution,
    originalDestination: 'feedback',
    rating: 4,
    originalCategoryId: 'rating',
    title: 'Improve checkout',
  });
});
