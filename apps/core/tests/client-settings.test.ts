import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { Hono } from 'hono';
import {
  DEFAULT_CHANNEL_SETTINGS,
  DEFAULT_PRIORITY_SETTINGS,
  DEFAULT_WORKFLOW_SETTINGS,
  toCategoryCatalog,
} from '@shared/types';
import { getDb } from '../src/database/database';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { errorHandler } from '../src/middleware/error-handler';
import { settingsRoutes } from '../src/routes/api/settings';
import { openPortalDatabase, portalOrigin } from './portal/helpers';

const app = new Hono().route('/api/settings', settingsRoutes).onError(errorHandler);
let close: () => void;
let cookie: string;

beforeEach(async () => {
  close = await openPortalDatabase();
  const user = await usersRepo.create({
    name: 'Viewer',
    email: 'viewer@example.com',
    passwordHash: 'unused',
    role: 'viewer',
  });
  const session = await sessionsRepo.create({
    userId: user.id,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  cookie = `session=${session.id}`;
});

afterEach(() => close());

function request(key: string) {
  return app.request(`${portalOrigin}/api/settings/${key}`, { headers: { cookie } });
}

async function bundle(key: string) {
  const response = await request(key);
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

it('returns explicit overrides in project order without loading full projects', async () => {
  const settings = {
    workflow: DEFAULT_WORKFLOW_SETTINGS,
    priorities: DEFAULT_PRIORITY_SETTINGS,
    channels: DEFAULT_CHANNEL_SETTINGS,
    categories: toCategoryCatalog(),
  };
  await projectsRepo.create({ name: 'Inherits' });
  const inactive = await projectsRepo.create({ name: 'Inactive', settings });
  await projectsRepo.update(inactive.id, { isActive: false });
  const deleted = await projectsRepo.create({ name: 'Deleted', settings });
  await projectsRepo.delete(deleted.id);
  const active = await projectsRepo.create({ name: 'Active', settings });
  const archived = { ...settings.categories.categories[0]!, id: 'legacy', archived: true };
  const history = await projectsRepo.create({
    name: 'Inherits with history',
    settings: { archivedCategories: [archived] },
  });

  using findAll = spyOn(projectsRepo, 'findAll');
  for (const [key, field] of [
    ['workflow', 'projectWorkflows'],
    ['priorities', 'projectPriorities'],
    ['channels', 'projectChannels'],
  ] as const) {
    expect((await bundle(key))[field]).toEqual({
      [active.id]: settings[key],
      [inactive.id]: settings[key],
    });
  }
  const categories = await bundle('categories');
  expect(categories.customProjectIds).toEqual([active.id, inactive.id]);
  expect(categories.projectCategories).toEqual({
    [history.id]: {
      ...settings.categories,
      categories: [...settings.categories.categories, archived],
    },
    [active.id]: settings.categories,
    [inactive.id]: settings.categories,
  });
  expect(findAll).not.toHaveBeenCalled();
});

it('skips stored defaults but still parses other settings, including SQL NULL', async () => {
  const { id } = await projectsRepo.create({ name: 'Defaults' });
  expect(await projectsRepo.findNonDefaultSettings()).toEqual([]);

  const update = getDb().query('UPDATE projects SET settings = ? WHERE id = ?');
  update.run('{ }', id);
  expect(await projectsRepo.findNonDefaultSettings()).toEqual([{ id, settings: {} }]);
  update.run(null, id);
  await expect(projectsRepo.findNonDefaultSettings()).rejects.toThrow(TypeError);
});

it('keeps reporting malformed project settings on all four routes', async () => {
  const { id } = await projectsRepo.create({ name: 'Invalid' });
  getDb().run('UPDATE projects SET settings = ? WHERE id = ?', ['{"channels":{},}', id]);
  for (const key of ['workflow', 'priorities', 'channels', 'categories']) {
    const response = await request(key);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'INVALID_JSON' });
  }
});
