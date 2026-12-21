import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { configureWidget } from './fixtures/widget-profile';
import { usersRepo } from '../src/database/repositories/users.repo';
import { projectsRoutes } from '../src/routes/api/projects';
import { settingsRoutes } from '../src/routes/api/settings';
import { widgetRoutes } from '../src/routes/widget/submit';
import { openPortalDatabase, portalOrigin } from './portal/helpers';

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
    config: { showCaptureItems: boolean; position: string };
  };
  return config;
}

it('uses capture items from the active launcher as purposes and modes change', async () => {
  const { apiKey } = await projectsRepo.create({ name: 'Defaults' });
  expect((await widgetConfig(apiKey)).showCaptureItems).toBe(false);
  configureWidget(({ reports }) => {
    reports.launcher.showCaptureItems = true;
    reports.launcher.position = 'top-left';
  });
  expect(await widgetConfig(apiKey)).toMatchObject({
    position: 'top-left',
    showCaptureItems: true,
  });
  configureWidget((config) => {
    config.feedback.enabled = true;
    config.feedback.forms = { categoryIds: ['feedback', 'rating'], defaultCategoryId: 'feedback' };
  });
  expect((await widgetConfig(apiKey)).showCaptureItems).toBe(false);
  configureWidget((config) => {
    config.launcherMode = 'separate';
  });
  expect(await widgetConfig(apiKey)).toMatchObject({
    position: 'top-left',
    showCaptureItems: true,
    profile: {
      reports: { launcher: { showCaptureItems: true } },
      feedback: { launcher: { showCaptureItems: false } },
    },
  });
});

it('rejects non-boolean capture item values on global writes, project creation and project updates', async () => {
  const project = await projectsRepo.create({ name: 'Validation' });
  for (const showCaptureItems of ['false', 1, null]) {
    const settings = { widgetLauncherButton: { showCaptureItems } };
    expect((await write('PUT', 'settings', settings)).status).toBe(400);
    expect((await write('POST', 'projects', { name: 'Invalid', settings })).status).toBe(400);
    expect((await write('PATCH', `projects/${project.id}`, { settings })).status).toBe(400);
  }
  expect((await widgetConfig(project.apiKey)).showCaptureItems).toBe(false);
});
