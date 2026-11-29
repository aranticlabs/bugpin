import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Hono } from '../../../src/server/node_modules/hono';
import { settingsCacheService } from '../../../src/server/services/settings-cache.service';
import { projectsRoutes } from '../../../src/server/routes/api/projects';
import { projectsService } from '../../../src/server/services/projects.service';
import { prioritiesService } from '../../../src/server/services/priorities.service';
import { channelsService } from '../../../src/server/services/channels.service';
import { authService } from '../../../src/server/services/auth.service';
import { Result } from '../../../src/server/utils/result';
import type { AppSettings } from '../../../src/shared/types';
import type { Project, Session, User } from '../../../src/shared/types';

const baseUser: User = {
  id: 'usr_1',
  email: 'user@example.com',
  name: 'User',
  role: 'admin',
  isActive: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const baseSession: Session = {
  id: 'sess_1',
  userId: 'usr_1',
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 1000 * 60 * 60).toISOString(),
  lastActivityAt: new Date().toISOString(),
};

const baseProject: Project = {
  id: 'prj_1',
  name: 'Project',
  apiKey: 'proj_key',
  settings: {},
  reportsCount: 0,
  isActive: true,
  position: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const originalAuthService = { ...authService };
const originalProjectsService = { ...projectsService };
const originalPrioritiesService = { ...prioritiesService };
const originalChannelsService = { ...channelsService };

let listResult: Project[] = [baseProject];
let projectResult: Project | null = baseProject;
let createResult: Result<Project> = Result.ok(baseProject);
let updateResult: Result<Project> = Result.ok(baseProject);
let deleteResult: Result<void> = Result.ok(undefined);
let regenerateResult: Result<Project> = Result.ok({ ...baseProject, apiKey: 'proj_new' });
let lastUpdateBody: unknown;
let lastSummaryOptions: { includeApiKeyPrefix?: boolean } | undefined;

const originalSettingsCacheGetAll = settingsCacheService.getAll;

beforeEach(() => {
  settingsCacheService.getAll = async () => ({ appUrl: 'http://localhost' }) as AppSettings;
  listResult = [baseProject];
  projectResult = baseProject;
  createResult = Result.ok(baseProject);
  updateResult = Result.ok(baseProject);
  deleteResult = Result.ok(undefined);
  regenerateResult = Result.ok({ ...baseProject, apiKey: 'proj_new' });
  lastUpdateBody = undefined;
  lastSummaryOptions = undefined;

  authService.validateSession = async () =>
    Result.ok({
      user: baseUser,
      session: baseSession,
    });

  projectsService.list = async () => Result.ok(listResult);
  projectsService.listSummaries = async (options) => {
    lastSummaryOptions = options;
    return Result.ok(listResult.map(({ id, name, isActive }) => ({ id, name, isActive })));
  };
  projectsService.getById = async () => {
    if (!projectResult) {
      return Result.fail('Not found', 'NOT_FOUND');
    }
    return Result.ok(projectResult);
  };
  projectsService.create = async () => createResult;
  projectsService.update = async (_id, input) => {
    lastUpdateBody = input;
    return updateResult;
  };
  projectsService.delete = async () => deleteResult;
  projectsService.regenerateApiKey = async () => regenerateResult;
});

afterEach(() => {
  settingsCacheService.getAll = originalSettingsCacheGetAll;
  Object.assign(authService, originalAuthService);
  Object.assign(projectsService, originalProjectsService);
  Object.assign(prioritiesService, originalPrioritiesService);
  Object.assign(channelsService, originalChannelsService);
});

function createApp() {
  const app = new Hono();
  app.route('/projects', projectsRoutes);
  return app;
}

describe('projects routes', () => {
  it('rejects the full project list for viewers', async () => {
    authService.validateSession = async () =>
      Result.ok({ user: { ...baseUser, role: 'viewer' }, session: baseSession });
    const app = createApp();
    const res = await app.request('http://localhost/projects', {
      headers: { cookie: 'session=sess_1' },
    });
    expect(res.status).toBe(403);
  });

  it('lists project summaries without API keys for viewers', async () => {
    authService.validateSession = async () =>
      Result.ok({ user: { ...baseUser, role: 'viewer' }, session: baseSession });
    const app = createApp();
    const res = await app.request('http://localhost/projects/summaries', {
      headers: { cookie: 'session=sess_1' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { projects: Record<string, unknown>[] };
    expect(body.projects).toEqual([{ id: 'prj_1', name: 'Project', isActive: true }]);
    expect(body.projects[0]).not.toHaveProperty('apiKey');
    expect(lastSummaryOptions).toEqual({ includeApiKeyPrefix: false });
  });

  it('asks for the API key prefix only for admins', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/summaries', {
      headers: { cookie: 'session=sess_1' },
    });
    expect(res.status).toBe(200);
    expect(lastSummaryOptions).toEqual({ includeApiKeyPrefix: true });
  });

  it('lists projects', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects', {
      headers: { cookie: 'session=sess_1' },
    });
    expect(res.status).toBe(200);
  });

  it('returns 404 when project missing', async () => {
    projectResult = null;
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_missing', {
      headers: { cookie: 'session=sess_1' },
    });
    expect(res.status).toBe(404);
  });

  it('creates project', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects', {
      method: 'POST',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Project' }),
    });
    expect(res.status).toBe(201);
  });

  it('updates project', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'PATCH',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'New' }),
    });
    expect(res.status).toBe(200);
  });

  it('passes project default assignee settings through update requests', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'PATCH',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ settings: { defaultAssigneeUserId: 'usr_2' } }),
    });

    expect(res.status).toBe(200);
    expect(lastUpdateBody).toEqual({ settings: { defaultAssigneeUserId: 'usr_2' } });
  });

  it('deletes project', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'DELETE',
      headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
    });
    expect(res.status).toBe(200);
  });

  it('regenerates api key', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1/regenerate-key', {
      method: 'POST',
      headers: { cookie: 'session=sess_1', origin: 'http://localhost' },
    });
    expect(res.status).toBe(200);
  });

  it('accepts a valid language settings block on PATCH', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'PATCH',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        settings: { language: { mode: 'manual', defaultLanguage: 'de' } },
      }),
    });
    expect(res.status).toBe(200);
    expect(lastUpdateBody).toEqual({
      settings: { language: { mode: 'manual', defaultLanguage: 'de' } },
    });
  });

  it('accepts null language on PATCH to clear the project override', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'PATCH',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ settings: { language: null } }),
    });
    expect(res.status).toBe(200);
    expect(lastUpdateBody).toEqual({ settings: { language: null } });
  });

  it('rejects an invalid language defaultLanguage on PATCH', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'PATCH',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        settings: { language: { mode: 'manual', defaultLanguage: 'xx' } },
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('VALIDATION_ERROR');
  });

  it('rejects an invalid language mode on PATCH', async () => {
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'PATCH',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        settings: { language: { mode: 'invalid', defaultLanguage: 'en' } },
      }),
    });
    expect(res.status).toBe(400);
  });

  it('accepts null on PATCH for every clearable project override', async () => {
    const settings = {
      widgetDialog: null,
      widgetDialogContent: null,
      widgetLauncherButton: null,
      screenshot: null,
      activityCapture: null,
      consoleCapture: null,
      networkCapture: null,
      storageKeysCapture: null,
      security: null,
      reporterNotifications: null,
    };
    const app = createApp();
    const res = await app.request('http://localhost/projects/prj_1', {
      method: 'PATCH',
      headers: {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ settings }),
    });
    expect(res.status).toBe(200);
    expect(lastUpdateBody).toEqual({ settings });
  });

  it('rejects malformed project colors on PATCH', async () => {
    const app = createApp();
    for (const color of ['', 'blue', '#123']) {
      const res = await app.request('http://localhost/projects/prj_1', {
        method: 'PATCH',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ settings: { widgetDialog: { lightButtonColor: color } } }),
      });
      expect(res.status).toBe(400);
    }
    expect(lastUpdateBody).toBeUndefined();
  });

  describe('project priorities and channels routes', () => {
    const validPriorities = {
      priorities: [{ id: 'p0', label: 'P0', color: 'red' as const, icon: 'flame' as const }],
      defaultPriorityId: 'p0',
    };
    const validChannels = {
      channels: [{ id: 'slack', label: 'Slack', color: 'violet' as const }],
    };

    it('rejects editor and viewer access on priorities and channels endpoints', async () => {
      const endpoints = [
        { method: 'GET', path: '/projects/prj_1/priorities' },
        { method: 'PUT', path: '/projects/prj_1/priorities', body: validPriorities },
        { method: 'DELETE', path: '/projects/prj_1/priorities' },
        { method: 'GET', path: '/projects/prj_1/channels' },
        { method: 'PUT', path: '/projects/prj_1/channels', body: validChannels },
        { method: 'DELETE', path: '/projects/prj_1/channels' },
      ];

      for (const role of ['viewer', 'editor'] as const) {
        authService.validateSession = async () =>
          Result.ok({ user: { ...baseUser, role }, session: baseSession });
        const app = createApp();
        for (const endpoint of endpoints) {
          const res = await app.request(`http://localhost${endpoint.path}`, {
            method: endpoint.method,
            headers: {
              cookie: 'session=sess_1',
              origin: 'http://localhost',
              ...(endpoint.body ? { 'content-type': 'application/json' } : {}),
            },
            ...(endpoint.body ? { body: JSON.stringify(endpoint.body) } : {}),
          });
          expect(res.status).toBe(403);
        }
      }
    });

    it('rejects malformed payloads on PUT /projects/:id/priorities and /channels', async () => {
      const app = createApp();
      const badPriorityRes = await app.request('http://localhost/projects/prj_1/priorities', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          priorities: [{ id: 'UPPERCASE', label: 'Bad', color: 'red', icon: 'flame' }],
        }),
      });
      expect(badPriorityRes.status).toBe(400);

      const badChannelRes = await app.request('http://localhost/projects/prj_1/channels', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          channels: [{ id: 'slack', label: '', color: 'violet' }],
        }),
      });
      expect(badChannelRes.status).toBe(400);
    });

    it('serves GET, PUT, and DELETE for project priorities and channels to admins', async () => {
      prioritiesService.getProjectBundle = async () =>
        Result.ok({
          priorities: validPriorities,
          isCustom: true,
          globalPriorities: validPriorities,
        });
      prioritiesService.saveProject = async () =>
        Result.ok({ priorities: validPriorities, isCustom: true });
      prioritiesService.resetProject = async () =>
        Result.ok({ priorities: validPriorities, isCustom: false });
      channelsService.getProjectBundle = async () =>
        Result.ok({
          channels: validChannels,
          isCustom: true,
          globalChannels: validChannels,
        });
      channelsService.saveProject = async () =>
        Result.ok({ channels: validChannels, isCustom: true });
      channelsService.resetProject = async () =>
        Result.ok({ channels: validChannels, isCustom: false });

      const app = createApp();
      const headers = {
        cookie: 'session=sess_1',
        origin: 'http://localhost',
        'content-type': 'application/json',
      };

      expect(
        (await app.request('http://localhost/projects/prj_1/priorities', { headers })).status
      ).toBe(200);
      expect(
        (
          await app.request('http://localhost/projects/prj_1/priorities', {
            method: 'PUT',
            headers,
            body: JSON.stringify(validPriorities),
          })
        ).status
      ).toBe(200);
      expect(
        (
          await app.request('http://localhost/projects/prj_1/priorities', {
            method: 'DELETE',
            headers,
          })
        ).status
      ).toBe(200);

      expect(
        (await app.request('http://localhost/projects/prj_1/channels', { headers })).status
      ).toBe(200);
      expect(
        (
          await app.request('http://localhost/projects/prj_1/channels', {
            method: 'PUT',
            headers,
            body: JSON.stringify(validChannels),
          })
        ).status
      ).toBe(200);
      expect(
        (
          await app.request('http://localhost/projects/prj_1/channels', {
            method: 'DELETE',
            headers,
          })
        ).status
      ).toBe(200);
    });
  });
});
