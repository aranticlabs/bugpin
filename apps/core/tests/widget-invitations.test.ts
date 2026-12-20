import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Hono } from 'hono';
import {
  DEFAULT_INVITATION_TIMING,
  resolveInvitations,
  type Invitation,
  type InvitationPreferences,
} from '@shared/widget-invitations';
import { SUPPORTED_LOCALES } from '@shared/types';
import { getDb, runMigrations } from '../src/database/database';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { widgetInvitationRoutes } from '../src/routes/api/widget-invitations';
import { invitationPreferencesRoutes } from '../src/routes/widget/invitation-preferences';
import { widgetInvitationsService } from '../src/services/widget-invitations.service';
import { Result } from '../src/utils/result';
import { openPortalDatabase, portalOrigin } from './portal/helpers';

const app = new Hono()
  .route('/api/v2/widget-invitations', widgetInvitationRoutes)
  .route('/api/v2/widget', invitationPreferencesRoutes);
const invitation: Invitation = {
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
const globalSettings = { timing: DEFAULT_INVITATION_TIMING, invitations: [invitation] };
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
    app.request(portalOrigin + '/api/v2/widget-invitations' + (projectId ? '/' + projectId : ''), {
      method: body ? 'PUT' : 'GET',
      headers: {
        cookie: 'session=' + session.id,
        origin: portalOrigin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
}

it('persists independent overrides, project-only invitations and reverting without affecting other projects', async () => {
  const a = await projectsRepo.create({ name: 'First', settings: { activityCapture: false } });
  const b = await projectsRepo.create({ name: 'Second' });
  const admin = await login('admin');
  expect(await (await admin()).json()).toEqual({
    success: true,
    global: { timing: DEFAULT_INVITATION_TIMING, invitations: [] },
  });
  expect((await admin(globalSettings)).status).toBe(200);
  const local = { ...invitation, id: 'local' };
  const overrides = {
    invitations: [{ ...invitation, enabled: false }, local],
    timing: { repeatDays: 50 },
    order: ['local', 'checkout'],
  };
  expect((await admin(overrides, a.id)).status).toBe(200);
  expect((await admin({ ...globalSettings, invitations: [invitation, local] })).status).toBe(400);
  const changed = {
    ...globalSettings,
    invitations: [
      { ...invitation, name: 'Updated' },
      { ...invitation, id: 'new' },
    ],
  };
  expect((await admin(changed)).status).toBe(200);
  const bundle = Result.unwrap(await widgetInvitationsService.bundle(a.id));
  expect(bundle).toEqual({ global: changed, project: overrides });
  expect(resolveInvitations(bundle.global, bundle.project).invitations.map((p) => p.id)).toEqual([
    'local',
    'checkout',
    'new',
  ]);
  expect(Result.unwrap(await widgetInvitationsService.bundle(b.id)).project).toEqual({
    invitations: [],
  });
  expect((await admin({ invitations: [] }, a.id)).status).toBe(200);
  expect((await projectsRepo.findById(a.id))?.settings.activityCapture).toBe(false);
  expect((await admin(undefined, 'missing')).status).toBe(404);
  expect((await admin({ invitations: [] }, 'missing')).status).toBe(404);
});

it('limits invitation editing to admins and rejects malformed IDs, timing, translations and duplicates', async () => {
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
      (await admin({ ...globalSettings, invitations: [{ ...invitation, ...overrides }] })).status
    ).toBe(400);
  }
  expect((await admin({ ...globalSettings, invitations: [invitation, invitation] })).status).toBe(
    400
  );

  expect((await admin({ invitations: [], order: ['a', 'a'] }, 'x')).status).toBe(400);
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
    preferences: InvitationPreferences,
    origin = 'https://shop.example'
  ) =>
    app.request('/api/v2/widget/invitation-preferences', {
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
    const data = (await response.json()) as { preferences: InvitationPreferences };
    expect(data.preferences.never).toBeFalsy();
    expect(data.preferences.pauses).toEqual([]);
  }
});

it('preserves invitation attribution across reads and migration replay without attributing voluntary reports', async () => {
  const { id: projectId } = await projectsRepo.create({ name: 'Project' });
  const base = { projectId, title: 'Feedback', metadata: { timestamp: new Date().toISOString() } };
  const manual = await reportsRepo.create(base);
  const attribution = { invitationId: 'checkout', invitationQuestion: 'Wie war der Einkauf?' };
  const invited = await reportsRepo.create({ ...base, ...attribution });
  getDb().run("DELETE FROM migrations WHERE name='029_widget_invitations.sql'");
  await runMigrations();
  expect(await reportsRepo.findById(invited.id)).toMatchObject(attribution);
  expect((await reportsRepo.findById(manual.id))?.invitationId).toBeUndefined();
  expect((await reportsRepo.findById(manual.id))?.invitationQuestion).toBeUndefined();
});

it('drops retired global IDs from persisted order and stale editor saves', async () => {
  const project = await projectsRepo.create({ name: 'Shop' });
  const admin = await login('admin');
  await admin(globalSettings);
  const local = { ...invitation, id: 'local' };
  const layer = { invitations: [local], order: ['local', 'checkout'] };
  expect((await admin(layer, project.id)).status).toBe(200);
  expect((await admin({ ...globalSettings, invitations: [] })).status).toBe(200);
  expect(Result.unwrap(await widgetInvitationsService.bundle(project.id)).project?.order).toEqual([
    'local',
  ]);
  expect((await admin(layer, project.id)).status).toBe(200);
  expect((await projectsRepo.findById(project.id))?.settings.invitationOverrides?.order).toEqual([
    'local',
  ]);
});

it('preserves bounded historical attribution without depending on current invitation settings', async () => {
  const selected = { id: 'rating', preset: 'rating', public: true } as const;
  const input = { invitationId: 'checkout', invitationQuestion: 'Wie war der Einkauf?' };
  expect(widgetInvitationsService.attribution(undefined, {})).toEqual(Result.ok({}));
  await widgetInvitationsService.save(globalSettings);
  expect(
    (await widgetInvitationsService.forWidget(undefined, [selected]))?.invitations[0]
  ).not.toHaveProperty('name');
  await widgetInvitationsService.save({
    ...globalSettings,
    invitations: [{ ...invitation, enabled: false }],
  });
  expect(await widgetInvitationsService.forWidget(undefined, [selected])).toBeUndefined();
  expect(widgetInvitationsService.attribution(selected, input)).toEqual(Result.ok(input));
  expect(
    widgetInvitationsService.attribution({ ...selected, id: 'other', preset: 'feedback' }, input)
  ).toEqual(Result.ok(input));
  expect(
    widgetInvitationsService.attribution(selected, { invitationQuestion: 'Dynamic' }).success
  ).toBe(true);
  for (const category of [
    undefined,
    { ...selected, public: false },
    { ...selected, archived: true },
    { ...selected, preset: 'bug-report' },
  ] as const) {
    expect(widgetInvitationsService.attribution(category, input).success).toBe(false);
  }
  for (const invalid of [
    { invitationId: 'checkout' },
    { ...input, invitationId: 'bad id' },
    { invitationQuestion: ' ' },
    { invitationQuestion: 'x'.repeat(301) },
  ]) {
    expect(widgetInvitationsService.attribution(selected, invalid).success).toBe(false);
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
  const attribution = { invitationId: 'checkout', invitationQuestion: 'How was checkout?' };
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
    "DELETE FROM migrations WHERE name IN ('027_submission_lifecycle.sql', '029_widget_invitations.sql')"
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
