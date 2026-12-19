import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { projectsRoutes } from '../src/routes/api/projects';
import { settingsRoutes } from '../src/routes/api/settings';
import { widgetRoutes } from '../src/routes/widget/submit';
import { settingsCacheService } from '../src/services/settings-cache.service';
import { openPortalDatabase, portalOrigin } from './portal/helpers';
import type { Project, WidgetLauncherButtonSettings } from '@shared/types';

const app = new Hono()
  .route('/api/v2/settings', settingsRoutes)
  .route('/api/v2/projects', projectsRoutes)
  .route('/widget', widgetRoutes);

let close: () => void;
let cookie: string;

beforeEach(async () => {
  close = await openPortalDatabase();
  const admin = await usersRepo.create({
    name: 'Admin',
    email: 'admin@example.com',
    passwordHash: 'unused',
    role: 'admin',
  });
  const session = await sessionsRepo.create({
    userId: admin.id,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  cookie = `session=${session.id}`;
});

afterEach(() => close());

async function write(method: 'PUT' | 'POST' | 'PATCH', path: string, body: unknown) {
  return app.request(`${portalOrigin}/api/v2/${path}`, {
    method,
    headers: { cookie, origin: portalOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function widgetConfig(apiKey: string) {
  const response = await app.request(`/widget/config/${apiKey}`);
  expect(response.status).toBe(200);
  const { config } = (await response.json()) as {
    config: { enableQuickActions: boolean; position: string };
  };
  return config;
}

it('defaults Quick Actions to off for new and existing launcher settings', async () => {
  const { apiKey } = await projectsRepo.create({ name: 'Defaults' });
  expect((await settingsRepo.getAll()).widgetLauncherButton.enableQuickActions).toBe(false);
  expect((await widgetConfig(apiKey)).enableQuickActions).toBe(false);

  await settingsRepo.set('widget_launcher_button', { position: 'top-left' });
  settingsCacheService.invalidate();
  expect((await settingsRepo.getAll()).widgetLauncherButton.enableQuickActions).toBe(false);
  expect(await widgetConfig(apiKey)).toMatchObject({
    position: 'top-left',
    enableQuickActions: false,
  });
});

it('merges and persists partial global launcher writes', async () => {
  const { apiKey } = await projectsRepo.create({ name: 'Inheritance' });
  await settingsRepo.set('widget_launcher_button', { position: 'top-left' });
  settingsCacheService.invalidate();
  const enable = await write('PUT', 'settings', {
    widgetLauncherButton: { enableQuickActions: true },
  });
  expect(enable.status).toBe(200);
  expect(await widgetConfig(apiKey)).toMatchObject({
    position: 'top-left',
    enableQuickActions: true,
  });

  const move = await write('PUT', 'settings', { widgetLauncherButton: { position: 'top-right' } });
  expect(move.status).toBe(200);
  expect((await settingsRepo.getAll()).widgetLauncherButton).toMatchObject({
    position: 'top-right',
    enableQuickActions: true,
  });
});

it('persists both project overrides and restores inheritance when one or all launcher fields are reset', async () => {
  const create = await write('POST', 'projects', {
    name: 'Overrides',
    settings: { widgetLauncherButton: { enableQuickActions: true } },
  });
  expect(create.status).toBe(201);
  const { project } = (await create.json()) as { project: Project };
  const path = `projects/${project.id}`;
  const patch = async (widgetLauncherButton: WidgetLauncherButtonSettings | null) => {
    const response = await write('PATCH', path, { settings: { widgetLauncherButton } });
    expect(response.status).toBe(200);
  };
  expect((await widgetConfig(project.apiKey)).enableQuickActions).toBe(true);

  const enable = await write('PUT', 'settings', {
    widgetLauncherButton: { enableQuickActions: true },
  });
  expect(enable.status).toBe(200);
  await patch({ position: 'top-left', enableQuickActions: false });
  expect((await write('PATCH', path, { settings: { activityCapture: false } })).status).toBe(200);
  expect((await widgetConfig(project.apiKey)).enableQuickActions).toBe(false);

  await patch({ position: 'top-left' });
  expect(await widgetConfig(project.apiKey)).toMatchObject({
    position: 'top-left',
    enableQuickActions: true,
  });
  await patch({ enableQuickActions: false });
  await patch(null);
  expect((await projectsRepo.findById(project.id))?.settings).toEqual({ activityCapture: false });
  expect((await widgetConfig(project.apiKey)).enableQuickActions).toBe(true);

  const disable = await write('PUT', 'settings', {
    widgetLauncherButton: { enableQuickActions: false },
  });
  expect(disable.status).toBe(200);
  expect((await widgetConfig(project.apiKey)).enableQuickActions).toBe(false);
});

it('rejects non-boolean Quick Actions values on global writes, project creation and project updates', async () => {
  const project = await projectsRepo.create({ name: 'Validation' });
  for (const enableQuickActions of ['false', 1, null]) {
    const settings = { widgetLauncherButton: { enableQuickActions } };
    expect((await write('PUT', 'settings', settings)).status).toBe(400);
    expect((await write('POST', 'projects', { name: 'Invalid', settings })).status).toBe(400);
    expect((await write('PATCH', `projects/${project.id}`, { settings })).status).toBe(400);
  }
  expect((await widgetConfig(project.apiKey)).enableQuickActions).toBe(false);
});
