import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { Hono } from '../../node_modules/hono';
import { HTTPException } from 'hono/http-exception';
import { streamSSE } from 'hono/streaming';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../src/database/database';
import { projectsRepo } from '../../src/database/repositories/projects.repo';
import { successorVersionLink } from '../../src/middleware/successor-link';
import { clearAllRateLimits } from '../../src/middleware/rate-limit';
import { authService } from '../../src/services/auth.service';
import { brandingService } from '../../src/services/branding.service';
import { githubSyncService } from '../../src/services/integrations/github-sync.service';
import { projectsService } from '../../src/services/projects.service';
import { proxyTokenService } from '../../src/services/proxy-token.service';
import { publicFilesService } from '../../src/services/public-files.service';
import { reporterSuppressionService } from '../../src/services/reporter-suppression.service';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { twoFactorService } from '../../src/services/two-factor.service';
import {
  widgetPackageCompatibilityService,
  type WidgetVersionObservationInput,
} from '../../src/services/widget-package-compatibility.service';
import { createDefaultHooks } from '../../src/types/ee-plugin';
import { getEEPlugin, getEERoutes } from '../../src/utils/ee';
import { registerEEHooks, resetEEHooks } from '../../src/utils/ee-hooks';
import { Result } from '../../src/utils/result';
import type { AppSettings, Project, Session, User } from '../../../../packages/shared/src/types';
import { DEFAULT_REPORTER_PORTAL_LIMITS } from '../../../../packages/shared/src/types';

const API_FORMS = ['/api', '/api/v2'] as const;
const LINK = 'link';

const admin: User = {
  id: 'usr_1',
  email: 'admin@example.test',
  name: 'Admin',
  role: 'admin',
  isActive: true,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

const session: Session = {
  id: 'sess_1',
  userId: 'usr_1',
  createdAt: '2026-01-01',
  lastActivityAt: '2026-01-01',
  expiresAt: '2099-01-01',
};

const project = { id: 'prj_1', settings: {} } as Project;

const original = {
  getAll: settingsCacheService.getAll,
  validateSession: authService.validateSession,
  logout: authService.logout,
  describeUser: twoFactorService.describeUser,
  getStatus: twoFactorService.getStatus,
  getBrandingConfig: brandingService.getBrandingConfig,
  validateWidgetAccess: projectsService.validateWidgetAccess,
  observe: widgetPackageCompatibilityService.observe,
  unsubscribe: reporterSuppressionService.unsubscribe,
  publicFile: publicFilesService.get,
  verifyWebhook: githubSyncService.verifyWebhook,
  verifyProxyToken: proxyTokenService.verify,
  trustProxy: config.trustProxy,
};

let settings: Partial<AppSettings>;
let observed: WidgetVersionObservationInput[];

beforeEach(() => {
  settings = {
    appUrl: 'http://localhost',
    enforceHttps: false,
    rateLimitPerMinute: 100,
    reporterPortalLimits: DEFAULT_REPORTER_PORTAL_LIMITS,
  };
  settingsCacheService.getAll = async () => settings as AppSettings;
  observed = [];
  widgetPackageCompatibilityService.observe = async (input) => {
    observed.push(input);
    return Result.ok(undefined);
  };
  clearAllRateLimits();
});

afterEach(() => {
  settingsCacheService.getAll = original.getAll;
  authService.validateSession = original.validateSession;
  authService.logout = original.logout;
  twoFactorService.describeUser = original.describeUser;
  twoFactorService.getStatus = original.getStatus;
  brandingService.getBrandingConfig = original.getBrandingConfig;
  projectsService.validateWidgetAccess = original.validateWidgetAccess;
  widgetPackageCompatibilityService.observe = original.observe;
  reporterSuppressionService.unsubscribe = original.unsubscribe;
  publicFilesService.get = original.publicFile;
  githubSyncService.verifyWebhook = original.verifyWebhook;
  proxyTokenService.verify = original.verifyProxyToken;
  config.trustProxy = original.trustProxy;
  resetEEHooks();
  clearAllRateLimits();
});

function signIn(user: User = admin): void {
  authService.validateSession = async () => Result.ok({ user, session });
}

function staffRequest(path: string, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(
    createApp().request(`http://localhost${path}`, {
      ...init,
      headers: { cookie: 'session=sess_1', origin: 'http://localhost', ...init.headers },
    })
  );
}

async function errorCode(response: Response): Promise<string | undefined> {
  const text = await response.text();
  try {
    return (JSON.parse(text) as { error?: string }).error;
  } catch {
    return undefined;
  }
}

describe('API forms', () => {
  it('serves /api/v2 with the routes of /api', async () => {
    brandingService.getBrandingConfig = async () => Result.ok({ consoleThemeColors: {} } as never);
    for (const form of API_FORMS) {
      const response = await createApp().request(`${form}/branding/config`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ success: true });
    }
  });

  it('has no /api/v1 prefix', async () => {
    brandingService.getBrandingConfig = async () => Result.ok({ consoleThemeColors: {} } as never);
    for (const path of ['/api/v1/branding/config', '/api/v2/v2/branding/config']) {
      const response = await createApp().request(path);
      expect(response.status).toBe(404);
      expect(response.headers.get(LINK)).toBeNull();
      expect(await errorCode(response)).toBe('NOT_FOUND');
    }
  });

  it('leaves /health and /internal unversioned', async () => {
    const health = await createApp().request('/health');
    expect(health.status).toBe(200);
    expect(health.headers.get(LINK)).toBeNull();
    for (const path of ['/api/v2/health', '/api/v2/internal/proxy-check']) {
      expect((await createApp().request(path)).status).toBe(404);
    }
  });
});

describe('legacy names', () => {
  const colors = { lightButtonColor: '#123456' };

  it('are served on the unversioned API only', async () => {
    brandingService.getBrandingConfig = async () =>
      Result.ok({ consoleThemeColors: colors } as never);
    const [unversioned, versioned] = await Promise.all(
      API_FORMS.map(async (form) => {
        const response = await createApp().request(`${form}/branding/config`);
        return ((await response.json()) as { config: Record<string, unknown> }).config;
      })
    );
    expect(unversioned).toMatchObject({ consoleThemeColors: colors, adminThemeColors: colors });
    expect(versioned).toEqual({ consoleThemeColors: colors });

    signIn();
    for (const form of API_FORMS) {
      const response = await staffRequest(`${form}/branding/admin-theme-colors`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(colors),
      });
      if (form === '/api') expect(response.status).not.toBe(404);
      else expect(response.status).toBe(404);
    }
  });
});

describe('Enterprise Edition routes', () => {
  beforeAll(async () => {
    await getEEPlugin()?.initialize();
  });

  it('answers on both forms alike, as they are mounted in the same router', async () => {
    signIn();
    const paths = [...getEERoutes().keys()];
    const statuses: number[] = [];
    for (const path of paths) {
      const [unversioned, versioned] = await Promise.all(
        API_FORMS.map((form) => staffRequest(`${form}${path}`))
      );
      expect(versioned.status, path).toBe(unversioned.status);
      expect(await versioned.text(), path).toBe(await unversioned.text());
      statuses.push(versioned.status);
    }
    if (paths.length > 0) expect(statuses.some((status) => status !== 404)).toBe(true);
  });

  it('serve the legacy branding alias on the unversioned API only', async () => {
    signIn();
    const request = (form: string) =>
      staffRequest(`${form}/branding/admin-theme-colors`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
    if (getEERoutes().has('/branding')) expect((await request('/api')).status).toBe(402);
    expect((await request('/api/v2')).status).toBe(404);
  });
});

describe('successor link', () => {
  beforeEach(() => {
    brandingService.getBrandingConfig = async () => Result.ok({ consoleThemeColors: {} } as never);
  });

  it('points unversioned responses at /api/v2 without the query', async () => {
    const response = await createApp().request('/api/branding/config?cache=1');
    expect(response.status).toBe(200);
    expect(response.headers.get(LINK)).toBe('</api/v2/branding/config>; rel="successor-version"');
  });

  it('is sent on errors and not-found responses', async () => {
    const unauthorized = await createApp().request('/api/reports');
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get(LINK)).toBe('</api/v2/reports>; rel="successor-version"');

    const missing = await createApp().request('/api/missing/route');
    expect(missing.status).toBe(404);
    expect(missing.headers.get(LINK)).toBe('</api/v2/missing/route>; rel="successor-version"');
  });

  it('keeps the requested encoding', async () => {
    const response = await createApp().request('/%61pi/branding/%63onfig');
    expect(response.status).toBe(200);
    expect(response.headers.get(LINK)).toBe('</api/v2/branding/%63onfig>; rel="successor-version"');
  });

  it('points the legacy theme colors route at the current route', async () => {
    const response = await createApp().request('/api/branding/admin-theme-colors', {
      method: 'PUT',
    });
    expect(response.headers.get(LINK)).toBe(
      '</api/v2/branding/console-theme-colors>; rel="successor-version"'
    );
  });

  it('is not sent on /api/v2 or other version prefixes', async () => {
    for (const path of [
      '/api/v2/branding/config',
      '/api/v2/reports',
      '/api/v2/missing',
      '/api/V1/reports',
      '/api/V2/reports',
    ]) {
      expect((await createApp().request(path)).headers.get(LINK)).toBeNull();
    }
  });

  it('is not sent on the addresses held outside BugPin', async () => {
    publicFilesService.get = async () => Result.fail('Not found', 'NOT_FOUND');
    githubSyncService.verifyWebhook = async () => Result.fail('Invalid signature', 'UNAUTHORIZED');
    reporterSuppressionService.unsubscribe = () => Result.fail('Invalid', 'INVALID_TOKEN');
    for (const form of API_FORMS) {
      for (const [path, init] of [
        [`${form}/webhooks/github/int_1`, { method: 'POST', body: '{}' }],
        [`${form}/public/files/rpt_1/screen.png`, {}],
        [`${form}/portal/unsubscribe?t=token`, {}],
      ] as const) {
        const response = await createApp().request(path, init);
        expect(response.status).toBeLessThan(500);
        expect(response.headers.get(LINK)).toBeNull();
      }
    }
  });

  it('reaches thrown errors and streamed responses', async () => {
    const app = new Hono();
    app.use('/api/*', successorVersionLink);
    app.get('/api/thrown', () => {
      throw new HTTPException(418, { message: 'thrown' });
    });
    app.get('/api/stream', (c) =>
      streamSSE(c, async (stream) => {
        await stream.writeSSE({ data: 'first' });
      })
    );

    const thrown = await app.request('/api/thrown');
    expect(thrown.status).toBe(418);
    expect(thrown.headers.get(LINK)).toBe('</api/v2/thrown>; rel="successor-version"');

    const streamed = await app.request('/api/stream');
    expect(streamed.headers.get('content-type')).toContain('text/event-stream');
    expect(streamed.headers.get(LINK)).toBe('</api/v2/stream>; rel="successor-version"');
    expect(await streamed.text()).toBe('data: first\n\n');
  });

  it('reaches the staff event stream without breaking it', async () => {
    signIn();
    for (const form of API_FORMS) {
      const response = await staffRequest(`${form}/events`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      expect(response.headers.get('x-accel-buffering')).toBe('no');
      expect(response.headers.get(LINK)).toBe(
        form === '/api' ? '</api/v2/events>; rel="successor-version"' : null
      );
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(': connected\n\n');
      await reader.cancel();
    }
  });
});

describe('path rules on both forms', () => {
  function registerTokenUser(): void {
    registerEEHooks({
      ...createDefaultHooks(),
      getApiTokenService: () => ({
        isApiAccessEnabled: () => true,
        validateToken: async () =>
          Result.ok({
            id: 'tok_1',
            userId: admin.id,
            name: 'CI',
            scopes: ['read', 'write'],
            createdAt: '2026-01-01',
            user: admin,
          }),
        hasScope: () => true,
      }),
    });
    twoFactorService.describeUser = async (user) => ({ ...user, twoFactorSetupRequired: false });
  }

  it.each(API_FORMS)('keeps API tokens away from credentials on %s', async (form) => {
    registerTokenUser();
    for (const path of [
      '/auth/portal-team-sign-in',
      '/auth/two-factor',
      '/tokens',
      '/settings/proxy-token',
    ]) {
      const response = await createApp().request(`${form}${path}`, {
        headers: { authorization: 'Bearer bp_token' },
      });
      expect(response.status, path).toBe(403);
      expect(await response.json()).toMatchObject({
        message: 'Use a session to manage credentials',
      });
    }
  });

  it.each(API_FORMS)('applies the forced password change allowlist on %s', async (form) => {
    signIn({ ...admin, mustChangePassword: true });
    authService.logout = async () => Result.ok(undefined);

    const blocked = await staffRequest(`${form}/reports`);
    expect(blocked.status).toBe(403);
    expect(await errorCode(blocked)).toBe('PASSWORD_CHANGE_REQUIRED');

    const logout = await staffRequest(`${form}/auth/logout`, { method: 'POST' });
    expect(logout.status).toBe(200);
    const change = await staffRequest(`${form}/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(await errorCode(change)).not.toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it.each(API_FORMS)('applies the two-factor setup allowlist on %s', async (form) => {
    signIn({ ...admin, twoFactorSetupRequired: true });
    twoFactorService.getStatus = async () => ({}) as never;

    const blocked = await staffRequest(`${form}/reports`);
    expect(blocked.status).toBe(403);
    expect(await errorCode(blocked)).toBe('TWO_FACTOR_SETUP_REQUIRED');

    const setup = await staffRequest(`${form}/auth/two-factor`);
    expect(setup.status).toBe(200);
  });

  it.each(API_FORMS)('routes the separate portal origin on %s', async (form) => {
    settings = {
      ...settings,
      appUrl: 'https://staff.example.test',
      portalBaseUrl: 'https://portal.example.test',
    };
    const request = (host: string, path: string) =>
      createApp().request(`https://${host}${form}${path}`);

    const portalOnStaff = await request('staff.example.test', '/portal/missing');
    expect(portalOnStaff.status).toBe(404);
    expect(await portalOnStaff.json()).toMatchObject({ message: 'Not found' });

    const staffOnPortal = await request('portal.example.test', '/reports');
    expect(staffOnPortal.status).toBe(404);
    expect(await staffOnPortal.json()).toMatchObject({ message: 'Not found' });

    const portalOnPortal = await request('portal.example.test', '/portal/missing');
    expect(portalOnPortal.status).toBe(404);
    expect(await portalOnPortal.json()).toMatchObject({
      message: 'Route GET /api/portal/missing not found',
    });
  });

  it.each(API_FORMS)('limits a trusted portal frontend to the portal API on %s', async (form) => {
    config.trustProxy = 'token';
    proxyTokenService.verify = () => Result.ok(true);
    const request = (path: string) =>
      createApp().request(`http://localhost${form}${path}`, {
        headers: { 'X-BugPin-Proxy-Token': 'token', 'X-BugPin-Frontend': 'portal' },
      });

    const staff = await request('/reports');
    expect(staff.status).toBe(404);
    expect(await staff.json()).toMatchObject({ message: 'Not found' });

    const portal = await request('/portal/missing');
    expect(portal.status).toBe(404);
    expect(await portal.json()).toMatchObject({
      message: 'Route GET /api/portal/missing not found',
    });
  });

  it.each(API_FORMS)('accepts unsubscribe posts without an origin on %s', async (form) => {
    reporterSuppressionService.unsubscribe = () => Result.fail('Invalid', 'INVALID_TOKEN');
    const unsubscribe = await createApp().request(`${form}/portal/unsubscribe?t=token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(unsubscribe.status).toBe(400);
    expect(await errorCode(unsubscribe)).toBeUndefined();

    const other = await createApp().request(`${form}/portal/auth/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(other.status).toBe(403);
    expect(await errorCode(other)).toBe('ORIGIN_REJECTED');
  });

  it.each(API_FORMS)('allows any origin on the widget API only, on %s', async (form) => {
    projectsService.validateWidgetAccess = async () =>
      Result.fail('Invalid API key', 'INVALID_API_KEY');
    brandingService.getBrandingConfig = async () => Result.ok({ consoleThemeColors: {} } as never);
    const widget = await createApp().request(`${form}/widget/config/key`, {
      headers: { origin: 'https://customer.example' },
    });
    expect(widget.headers.get('access-control-allow-origin')).toBe('*');

    const staff = await createApp().request(`${form}/branding/config`, {
      headers: { origin: 'https://customer.example' },
    });
    expect(staff.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('unversioned widget API', () => {
  const unsupported = {
    success: false,
    error: 'WIDGET_UNSUPPORTED',
    message:
      'This bug report widget is outdated, so your report could not be sent. Reload the page, or contact the site owner.',
  };

  beforeEach(() => {
    projectsService.validateWidgetAccess = async () => Result.ok(project);
  });

  it('refuses requests with 410 and the widget CORS headers', async () => {
    for (const [path, init] of [
      ['/api/widget/config/key', {}],
      ['/api/widget/submit', { method: 'POST', body: 'x' }],
    ] as const) {
      const response = await createApp().request(path, {
        ...init,
        headers: { origin: 'https://customer.example', 'x-api-key': 'key' },
      });
      expect(response.status).toBe(410);
      expect(await response.json()).toEqual(unsupported);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      expect(response.headers.get('access-control-expose-headers')).toContain('X-RateLimit-Limit');
    }
  });

  it('records the package version before refusing the config request', async () => {
    const response = await createApp().request(
      '/api/widget/config/key?widgetVersion=1.2.1&integration=npm',
      { headers: { origin: 'https://customer.example', referer: 'https://customer.example/app' } }
    );
    expect(response.status).toBe(410);
    expect(observed).toEqual([
      {
        projectId: 'prj_1',
        version: '1.2.1',
        origin: 'https://customer.example',
        referer: 'https://customer.example/app',
      },
    ]);
  });

  it('refuses without recording widgets that send no version or an unknown key', async () => {
    const unversioned = await createApp().request('/api/widget/config/key?integration=npm');
    expect(unversioned.status).toBe(410);

    projectsService.validateWidgetAccess = async () =>
      Result.fail('Invalid API key', 'INVALID_API_KEY');
    const unknown = await createApp().request(
      '/api/widget/config/key?widgetVersion=1.2.1&integration=npm'
    );
    expect(unknown.status).toBe(410);

    const submit = await createApp().request('/api/widget/submit?widgetVersion=1.2.1', {
      method: 'POST',
      body: 'x',
    });
    expect(submit.status).toBe(410);
    expect(observed).toEqual([]);
  });

  it('still refuses when the version cannot be recorded', async () => {
    projectsService.validateWidgetAccess = async () => {
      throw new Error('database unavailable');
    };
    const response = await createApp().request(
      '/api/widget/config/key?widgetVersion=1.2.1&integration=npm'
    );
    expect(response.status).toBe(410);
  });

  it.each(API_FORMS)('answers the preflight request on %s', async (form) => {
    const response = await createApp().request(`${form}/widget/submit`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://customer.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-api-key',
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('access-control-allow-methods')).toBe('GET,POST,OPTIONS');
    expect(response.headers.get('access-control-allow-headers')).toBe('Content-Type,X-API-Key');
  });

  it('serves /api/v2/widget and records the version once', async () => {
    projectsService.validateWidgetAccess = async () =>
      Result.fail('Project is inactive', 'PROJECT_INACTIVE');
    const config = await createApp().request(
      '/api/v2/widget/config/key?widgetVersion=2.0.0&integration=npm'
    );
    expect(config.status).toBe(403);
    expect(await errorCode(config)).toBe('PROJECT_INACTIVE');

    const submit = await createApp().request('/api/v2/widget/submit', { method: 'POST' });
    expect(submit.status).toBe(401);
    expect(observed).toEqual([]);
  });
});

describe('versioned widget API', () => {
  const originalConfig = { ...config };
  let directory: string;
  let apiKey: string;
  let projectId: string;

  beforeEach(async () => {
    projectsService.validateWidgetAccess = original.validateWidgetAccess;
    closeDatabase();
    directory = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-api-versioning-'));
    Object.assign(config, {
      dataDir: directory,
      dbPath: path.join(directory, 'bugpin.db'),
      screenshotsDir: path.join(directory, 'screenshots'),
      attachmentsDir: path.join(directory, 'attachments'),
      brandingDir: path.join(directory, 'branding'),
      avatarsDir: path.join(directory, 'avatars'),
    });
    await initDatabase();
    await initSchema();
    await runMigrations();
    const shop = await projectsRepo.create({ name: 'Shop' });
    apiKey = shop.apiKey;
    projectId = shop.id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
    Object.assign(config, originalConfig);
  });

  it.each(API_FORMS)(
    'omits standalone invitation and widget color settings on %s',
    async (form) => {
      signIn();
      for (const [method, path] of [
        ['GET', '/widget-invitations'],
        ['PUT', '/widget-invitations'],
        ['GET', '/widget-invitations/' + projectId],
        ['PUT', '/widget-invitations/' + projectId],
        ['PUT', '/branding/widget-primary-colors'],
      ]) {
        const response = await staffRequest(form + path, { method });
        expect(response.status, method + ' ' + path).toBe(404);
        expect(await errorCode(response)).toBe('NOT_FOUND');
      }
      const branding = await staffRequest(form + '/branding/config');
      expect(branding.status).toBe(200);
      const { config } = (await branding.json()) as { config: Record<string, unknown> };
      expect(config).toHaveProperty('consoleThemeColors');
      expect(config).not.toHaveProperty('widgetPrimaryColors');
    }
  );

  it.each(API_FORMS)(
    'excludes widget settings from project and instance settings on %s',
    async (form) => {
      signIn();
      const retired = {
        widget: { enabled: false },
        widgetLauncherButton: { showCaptureItems: true },
        widgetDialog: { lightButtonColor: '#112233' },
        widgetDialogContent: { showPriority: false },
        screenshot: { enableLiveAnnotation: false },
        diagnostics: { networkCapture: false },
        language: { mode: 'manual', defaultLanguage: 'de' },
        activityCapture: false,
        consoleCapture: false,
        networkCapture: false,
        storageKeysCapture: true,
        invitationOverrides: { invitations: [] },
        widgetInvitations: { invitations: [] },
        widget_launcher_button: {},
        widget_invitations: {},
        promptOverrides: {},
      };
      const independent: Project['settings'] = {
        correspondenceLanguage: 'fr',
        uploadLimits: { maxImageUploadSizeMb: 8 },
      };
      getDb().run('UPDATE projects SET settings = ? WHERE id = ?', [
        JSON.stringify({ ...retired, ...independent }),
        projectId,
      ]);
      const projectPath = form + '/projects/' + projectId;
      const write = (method: string, path: string, body: unknown) =>
        staffRequest(path, {
          method,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      for (const [key, value] of Object.entries(retired)) {
        const changes = { correspondenceLanguage: 'es', [key]: value };
        for (const response of [
          await write('PUT', form + '/settings', changes),
          await write('PATCH', projectPath, { settings: changes }),
          await write('POST', form + '/projects', { name: 'Invalid', settings: changes }),
        ]) {
          expect(response.status, key).toBe(400);
          expect(await errorCode(response), key).toBe('VALIDATION_ERROR');
        }
      }
      const global = await staffRequest(form + '/settings');
      expect(global.status).toBe(200);
      const body = (await global.json()) as { settings: AppSettings };
      expect(body.settings.correspondenceLanguage).toBe('en');
      for (const key of Object.keys(retired)) expect(body.settings).not.toHaveProperty(key);
      const detail = await staffRequest(projectPath);
      expect(detail.status).toBe(200);
      expect(((await detail.json()) as { project: Project }).project.settings).toEqual(independent);
      const list = await staffRequest(form + '/projects');
      expect(list.status).toBe(200);
      const { projects } = (await list.json()) as { projects: Project[] };
      expect(projects.map((project) => project.settings)).toEqual([independent]);
    }
  );

  it('serves invitation preferences on the widget API', async () => {
    const preferences = { firstVisit: Date.now(), never: true, pauses: [] };
    const response = await createApp().request('/api/v2/widget/invitation-preferences', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ visitorKey: 'a'.repeat(64), preferences }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, preferences });
  });

  it('serves the widget config on /api/v2 and records the version once', async () => {
    const response = await createApp().request(
      `/api/v2/widget/config/${apiKey}?widgetVersion=2.0.0&integration=npm`,
      { headers: { origin: 'https://customer.example' } }
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get(LINK)).toBeNull();
    expect(await response.json()).toMatchObject({
      success: true,
      config: { projectName: 'Shop' },
    });
    await Promise.resolve();
    expect(observed).toEqual([
      { projectId: expect.any(String), version: '2.0.0', origin: 'https://customer.example' },
    ]);
  });

  it('refuses the same request on the unversioned path after recording it', async () => {
    const response = await createApp().request(
      `/api/widget/config/${apiKey}?widgetVersion=1.2.1&integration=npm`,
      { headers: { origin: 'https://customer.example' } }
    );
    expect(response.status).toBe(410);
    expect(response.headers.get(LINK)).toBe(
      `</api/v2/widget/config/${apiKey}>; rel="successor-version"`
    );
    expect(observed).toEqual([
      { projectId: expect.any(String), version: '1.2.1', origin: 'https://customer.example' },
    ]);
  });
});
