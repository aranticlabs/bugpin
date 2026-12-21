import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { toCategoryCatalog } from '@shared/categories';
import { SUPPORTED_LOCALES } from '@shared/types';
import type { Invitation } from '@shared/widget-invitations';
import type { WidgetProfile } from '@shared/widget-profiles';
import { projectsRepo } from '../../src/database/repositories/projects.repo';
import { sessionsRepo } from '../../src/database/repositories/sessions.repo';
import { usersRepo } from '../../src/database/repositories/users.repo';
import { widgetProfilesRepo as repo } from '../../src/database/repositories/widget-profiles.repo';
import { projectsRoutes } from '../../src/routes/api/projects';
import { widgetProfileRoutes } from '../../src/routes/api/widget-profiles';
import * as license from '../../src/utils/project-license';
import { Result } from '../../src/utils/result';
import { openPortalDatabase, portalOrigin } from '../portal/helpers';

const app = new Hono()
  .route('/api/v2/widget-profiles', widgetProfileRoutes)
  .route('/api/v2/projects', projectsRoutes);
const base = '/widget-profiles';
const create = { name: 'Shop feedback', enabledPurposes: ['feedback'] };
let close: () => void;
beforeEach(async () => {
  close = await openPortalDatabase();
});
afterEach(() => close());

async function login(role: 'admin' | 'editor' | 'viewer') {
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
  return (method: string, path: string, body?: unknown) =>
    app.request(portalOrigin + '/api/v2' + path, {
      method,
      headers: {
        cookie: 'session=' + session.id,
        origin: portalOrigin,
        'content-type': 'application/json',
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
}

it('requires admin access on every profile and assignment operation before parsing bodies', async () => {
  expect((await app.request('/api/v2/widget-profiles')).status).toBe(401);
  for (const role of ['editor', 'viewer'] as const) {
    const request = await login(role);
    for (const [method, path] of [
      ['GET', base],
      ['GET', base + '/x'],
      ['POST', base],
      ['POST', base + '/x/duplicate'],
      ['PUT', base + '/default'],
      ['PUT', base + '/x'],
      ['DELETE', base + '/x'],
      ['PUT', '/projects/x/widget-profile'],
    ])
      expect((await request(method, path)).status).toBe(403);
  }
});

it('returns the complete profile, usage with explicit pins, updated projects and empty deletion responses', async () => {
  const request = await login('admin');
  const current = repo.findDefault();
  const project = await projectsRepo.create({ name: 'Shop' });
  const assignment = '/projects/' + project.id + '/widget-profile';
  const created = await request('POST', base, {
    ...create,
    name: ' Shop feedback ',
    assignToProjectId: project.id,
  });
  expect(created.status).toBe(201);
  const { profile } = (await created.json()) as { profile: WidgetProfile };
  expect(profile).toMatchObject({
    name: 'Shop feedback',
    createdFromProjectId: project.id,
    config: { feedback: { enabled: true } },
  });
  const path = base + '/' + profile.id;
  expect(await (await request('GET', path)).json()).toEqual({ success: true, profile });
  const duplicate = await request('POST', path + '/duplicate', { name: 'Duplicate' });
  expect(duplicate.status).toBe(201);
  const copy = ((await duplicate.json()) as { profile: WidgetProfile }).profile;
  expect(copy.id).not.toBe(profile.id);
  expect((await request('DELETE', base + '/' + copy.id)).status).toBe(204);
  expect((await request('GET', base + '/' + copy.id)).status).toBe(404);
  expect(
    await (await request('PUT', base + '/default', { profileId: profile.id })).json()
  ).toMatchObject({
    success: true,
    profile: { id: profile.id, isDefault: true },
  });
  const list = async () => (await request('GET', base)).json();
  expect(await list()).toMatchObject({
    success: true,
    profiles: [
      { id: profile.id, usage: [{ projectId: project.id, assignment: 'pinned' }] },
      { id: current.id, usage: [] },
      { name: 'Bug Report & Feedback', usage: [] },
      { name: 'Feedback', usage: [] },
    ],
  });
  expect(await (await request('PUT', assignment, { profileId: null })).json()).toMatchObject({
    success: true,
    project: { id: project.id, widgetProfileId: null },
  });
  expect(await list()).toMatchObject({
    profiles: [
      { id: profile.id, usage: [{ projectId: project.id, assignment: 'inherited' }] },
      { id: current.id, usage: [] },
      { name: 'Bug Report & Feedback', usage: [] },
      { name: 'Feedback', usage: [] },
    ],
  });
  expect((await request('DELETE', path, { reassignTo: null })).status).toBe(409);
  expect((await request('PUT', assignment, { profileId: current.id })).status).toBe(200);
  const previous = base + '/' + current.id;
  expect((await request('DELETE', previous)).status).toBe(409);
  const removed = await request('DELETE', previous, { reassignTo: null });
  expect(removed.status).toBe(204);
  expect(await removed.text()).toBe('');
  expect((await projectsRepo.findById(project.id))?.widgetProfileId).toBeNull();
});

it('validates complete drafts and inactive controls and never treats malformed deletion as consent', async () => {
  const request = await login('admin');
  for (const body of [
    { ...create, name: '  ' },
    { ...create, enabledPurposes: [] },
    { ...create, enabledPurposes: ['reports', 'reports'] },
    { ...create, isDefault: true },
    { ...create, assignToProjectId: null },
    { ...create, sourceProfileId: '' },
  ])
    expect((await request('POST', base, body)).status).toBe(400);
  const profile = repo.findDefault();
  const path = base + '/' + profile.id;
  const { config } = profile;
  const { reports, feedback } = config;
  const input = { name: 'Edited', expectedUpdatedAt: profile.updatedAt, config };
  for (const patch of [
    { language: { mode: 'auto', defaultLanguage: 'bad' } },
    { reports: { ...reports, launcher: { ...reports.launcher, buttonOffsetX: 230 } } },
    { combinedLauncher: { ...config.combinedLauncher, buttonText: { de: 'Hallo' } } },
    { reports: { ...reports, dialogColors: { ...reports.dialogColors, lightTextColor: 'oops' } } },
    { reports: { ...reports, diagnostics: { activityCapture: true } } },
    { feedback: { ...feedback, diagnostics: reports.diagnostics } },
    {
      feedback: { ...feedback, capture: { ...feedback.capture, maxRecordingDurationSeconds: 700 } },
    },
    { feedback: { ...feedback, capture: { ...feedback.capture, maxVideoUploadSizeMb: 5 } } },
    {
      feedback: {
        ...feedback,
        capture: { ...feedback.capture, liveAnnotationSelectorAttributes: ['id'] },
      },
    },
    {
      feedback: {
        ...feedback,
        invitations: { ...feedback.invitations, invitations: [{ id: 'bad' }] },
      },
    },
    {
      feedback: {
        ...feedback,
        invitations: {
          ...feedback.invitations,
          timing: { ...feedback.invitations.timing, repeatDays: 0 },
        },
      },
    },
  ])
    expect((await request('PUT', path, { ...input, config: { ...config, ...patch } })).status).toBe(
      400
    );
  expect((await request('PUT', path, { name: 'Edited', config })).status).toBe(400);
  expect((await request('PUT', '/projects/x/widget-profile', {})).status).toBe(400);
  const unused = repo.create({ name: 'Unused', config });
  for (const body of ['{', null, { reassignTo: '' }, { profileId: 'other' }]) {
    expect((await request('DELETE', base + '/' + unused.id, body)).status).toBe(400);
  }
  expect(repo.findById(unused.id)).toEqual(unused);
  expect(repo.findDefault()).toEqual(profile);
});

it('validates invitations and dialog colors before saving the whole profile', async () => {
  const request = await login('admin');
  const profile = repo.findDefault();
  const { config } = structuredClone(profile);
  const invitation: Invitation = {
    id: 'checkout',
    categoryId: 'rating',
    name: 'Checkout',
    enabled: true,
    mode: 'automatic',
    question: {
      ...Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, locale])),
      en: 'How was checkout?',
      de: 'Wie war der Einkauf?',
    },
    maybeLater: true,
    neverAsk: true,
  };
  config.feedback.enabled = true;
  config.feedback.forms = { categoryIds: ['rating'], defaultCategoryId: 'rating' };
  config.reports.dialogColors.lightButtonColor = '#123456';
  config.feedback.dialogColors.lightButtonColor = '#654321';
  config.feedback.invitations.invitations = [invitation];
  const save = (invitations: unknown[], colors: Record<string, unknown> = {}) =>
    request('PUT', base + '/' + profile.id, {
      name: profile.name,
      expectedUpdatedAt: profile.updatedAt,
      config: {
        ...config,
        feedback: {
          ...config.feedback,
          dialogColors: { ...config.feedback.dialogColors, ...colors },
          invitations: { ...config.feedback.invitations, invitations },
        },
      },
    });
  for (const patch of [
    { id: '' },
    { id: 'a/b' },
    { question: { en: ' ' } },
    { question: { en: 'a', xx: 'b' } },
    { mode: 'always' },
    { timing: { repeatDays: -1 } },
    { question: { en: 'a'.repeat(301) } },
  ]) {
    expect((await save([{ ...invitation, ...patch }])).status).toBe(400);
  }
  expect((await save([invitation, invitation])).status).toBe(400);
  for (const colors of [
    { primary: '#123456' },
    { lightButtonColor: null },
    { lightButtonColor: '' },
    { lightButtonColor: '#12345' },
    { lightButtonColor: 'transparent' },
  ]) {
    expect((await save([invitation], colors)).status).toBe(400);
  }
  expect(repo.findDefault()).toEqual(profile);
  expect((await save([invitation])).status).toBe(200);
  expect(repo.findDefault().config).toEqual(config);
});

it('distinguishes stale drafts, duplicate names and incompatible forms with actionable details', async () => {
  const request = await login('admin');
  const categories = toCategoryCatalog();
  categories.categories = categories.categories.slice(0, 1);
  const shop = await projectsRepo.create({ name: 'Shop', settings: { categories } });
  const profile = repo.findDefault();
  const path = base + '/' + profile.id;
  const { config } = profile;
  config.feedback.launcher.buttonIcon = null;
  config.reports.capture.liveAnnotationSelectorAttributes = [];
  const input = { name: 'Edited', config, expectedUpdatedAt: profile.updatedAt };
  expect(await (await request('PUT', path, input)).json()).toMatchObject({
    success: true,
    profile: { name: 'Edited', config },
  });
  const stale = await request('PUT', path, input);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: 'WIDGET_PROFILE_STALE' });
  const conflict = await request('POST', base, { ...create, name: 'eDiTeD' });
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toMatchObject({ error: 'WIDGET_PROFILE_NAME_TAKEN' });
  const updated = repo.findDefault();
  config.reports.enabled = false;
  const disabled = await request('PUT', path, { ...input, expectedUpdatedAt: updated.updatedAt });
  expect(disabled.status).toBe(409);
  expect(await disabled.json()).toMatchObject({ issues: [{ kind: 'no-purpose' }] });
  config.feedback.enabled = true;
  config.feedback.forms = { categoryIds: ['rating'], defaultCategoryId: 'rating' };
  const incompatible = await request('PUT', path, {
    ...input,
    expectedUpdatedAt: updated.updatedAt,
  });
  expect(incompatible.status).toBe(409);
  expect(await incompatible.json()).toMatchObject({
    success: false,
    error: 'WIDGET_PROFILE_INCOMPATIBLE',
    message: expect.stringContaining('Shop'),
    issues: [
      {
        kind: 'unavailable',
        projectId: shop.id,
        projectName: 'Shop',
        purpose: 'feedback',
        unavailableCategoryIds: ['rating'],
      },
    ],
  });
  expect(repo.findDefault()).toEqual(updated);
  const failed = await request('POST', base, { ...create, assignToProjectId: shop.id });
  expect(failed.status).toBe(409);
  expect(await failed.json()).toMatchObject({
    issues: [{ kind: 'unavailable', projectId: shop.id, purpose: 'feedback' }],
  });
  expect(repo.findAll()).toHaveLength(3);
  const access = spyOn(license, 'checkProjectLicense').mockReturnValue(
    Result.fail('Locked', 'PROJECT_NOT_LICENSED')
  );
  try {
    expect(
      (await request('PUT', '/projects/' + shop.id + '/widget-profile', { profileId: null })).status
    ).toBe(403);
  } finally {
    access.mockRestore();
  }
});

it('persists independent launcher styles and menus and validates each override', async () => {
  const request = await login('admin');
  const current = repo.findAll().find((item) => item.name === 'Bug Report & Feedback')!;
  const path = base + '/' + current.id;
  const { name, config, updatedAt: expectedUpdatedAt } = current;
  const update = { name, config, expectedUpdatedAt };
  const menuColors = {
    lightButtonColor: '#102030',
    lightTextColor: '#ffffff',
    lightButtonHoverColor: '#223344',
    lightTextHoverColor: '#ffffff',
    darkButtonColor: '#021020',
    darkTextColor: '#eeeeee',
    darkButtonHoverColor: '#112233',
    darkTextHoverColor: '#ffffff',
  };
  const shared = config.combinedLauncher;
  for (const invalid of [
    { launcherStyle: 'sidebar' },
    { edgeSide: 'bottom' },
    { edgePosition: 'middle' },
    { menuIcons: { rating: 'missing' } },
    { menuIcons: { '@wrong': 'star' } },
    { hiddenCaptureItems: ['rating'] },
    { menuColors: { ...menuColors, lightButtonColor: 'invalid' } },
  ]) {
    expect(
      (
        await request('PUT', path, {
          ...update,
          config: { ...config, combinedLauncher: { ...shared, ...invalid } },
        })
      ).status
    ).toBe(400);
  }
  shared.menuColors = menuColors;
  shared.menuIcons = { rating: 'heart', '@screenshot': 'flag' };
  shared.hiddenCaptureItems = ['live'];
  config.launcherMode = 'separate';
  config.combineOnMobile = false;
  config.feedback.launcher.launcherStyle = 'edge';
  config.feedback.launcher.edgeSide = 'left';
  config.feedback.launcher.edgePosition = 'upper';
  config.feedback.launcher.menuIcons = { rating: 'star' };
  expect((await request('PUT', path, update)).status).toBe(200);
  expect(repo.findById(current.id)?.config).toEqual(config);
});
