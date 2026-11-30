import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { Context, Hono } from '../../node_modules/hono';
import { config } from '../../src/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../src/database/database';
import {
  DEFAULT_CONSOLE_BUTTON,
  settingsRepo,
} from '../../src/database/repositories/settings.repo';
import { settingsRoutes } from '../../src/routes/api/settings';
import { authService } from '../../src/services/auth.service';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { getEELicenseService } from '../../src/utils/ee';
import {
  acceptLegacySettingsNames,
  withLegacyBrandingConfigFields,
  withLegacySettingsNames,
} from '../../src/utils/legacy-api-names';
import { Result } from '../../src/utils/result';
import type { ConsoleButtonColors, User } from '../../../../packages/shared/src/types';

const originalConfig = { ...config };
const originalAuthService = { ...authService };
const licenseService = getEELicenseService()!;
const originalHasFeature = licenseService.hasFeature;

interface SettingsBody {
  settings: { consoleButton: ConsoleButtonColors; adminButton: ConsoleButtonColors };
}

function storedKeys(): string[] {
  return (
    getDb()
      .query("SELECT key FROM settings WHERE key IN ('admin_button', 'console_button')")
      .all() as { key: string }[]
  ).map((row) => row.key);
}

const unversioned = new Context(new Request('http://localhost/api/settings'));
const versioned = new Context(new Request('http://localhost/api/v2/settings'));

async function putSettings(body: unknown): Promise<Response> {
  const app = new Hono();
  app.route('/settings', settingsRoutes);
  return app.request('http://localhost/settings', {
    method: 'PUT',
    headers: {
      cookie: 'session=sess_1',
      origin: 'http://localhost',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

describe('acceptLegacySettingsNames', () => {
  it('leaves bodies without adminButton unchanged', () => {
    const body = { appName: 'BugPin' };
    expect(acceptLegacySettingsNames(body, unversioned)).toBe(body);
    expect(acceptLegacySettingsNames(null, unversioned)).toBeNull();
    expect(acceptLegacySettingsNames('text', unversioned)).toBe('text');
    const list = [{ adminButton: {} }];
    expect(acceptLegacySettingsNames(list, unversioned)).toBe(list);
  });

  it('reads adminButton as consoleButton', () => {
    expect(
      acceptLegacySettingsNames({ appName: 'BugPin', adminButton: { a: 1 } }, unversioned)
    ).toEqual({
      appName: 'BugPin',
      consoleButton: { a: 1 },
    });
  });

  it('prefers consoleButton when both are sent', () => {
    expect(
      acceptLegacySettingsNames({ adminButton: { a: 1 }, consoleButton: { b: 2 } }, unversioned)
    ).toEqual({
      consoleButton: { b: 2 },
    });
  });

  it('leaves adminButton in place on /api/v2', () => {
    const body = { adminButton: { a: 1 } };
    expect(acceptLegacySettingsNames(body, versioned)).toBe(body);
  });
});

describe('legacy response fields', () => {
  const colors = { ...DEFAULT_CONSOLE_BUTTON };

  it('adds adminButton and adminThemeColors on the unversioned API only', () => {
    expect(withLegacySettingsNames(unversioned, { consoleButton: colors })).toEqual({
      consoleButton: colors,
      adminButton: colors,
    });
    expect(withLegacySettingsNames(versioned, { consoleButton: colors })).toEqual({
      consoleButton: colors,
    });
    expect(withLegacyBrandingConfigFields(unversioned, { consoleThemeColors: colors })).toEqual({
      consoleThemeColors: colors,
      adminThemeColors: colors,
    });
    expect(withLegacyBrandingConfigFields(versioned, { consoleThemeColors: colors })).toEqual({
      consoleThemeColors: colors,
    });
  });
});

describe('legacy settings names on the unversioned API', () => {
  let directory: string;

  beforeEach(async () => {
    closeDatabase();
    settingsCacheService.invalidate();
    directory = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-legacy-names-'));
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
    await settingsRepo.updateAll({ appUrl: 'http://localhost' });
    settingsCacheService.invalidate();
    licenseService.hasFeature = () => true;
    authService.validateSession = async () =>
      Result.ok({
        user: { id: 'usr_1', role: 'admin', isActive: true } as User,
        session: { id: 'sess_1' } as never,
      });
  });

  afterEach(() => {
    closeDatabase();
    settingsCacheService.invalidate();
    licenseService.hasFeature = originalHasFeature;
    Object.assign(authService, originalAuthService);
    fs.rmSync(directory, { recursive: true, force: true });
    Object.assign(config, originalConfig);
  });

  it('stores adminButton as consoleButton and returns both fields', async () => {
    const res = await putSettings({ adminButton: { lightButtonColor: '#123456' } });

    expect(res.status).toBe(200);
    const expected = { ...DEFAULT_CONSOLE_BUTTON, lightButtonColor: '#123456' };
    const body = (await res.json()) as SettingsBody;
    expect(body.settings.consoleButton).toEqual(expected);
    expect(body.settings.adminButton).toEqual(expected);
    expect(storedKeys()).toEqual(['console_button']);
    expect((await settingsRepo.getAll()).consoleButton).toEqual(expected);
  });

  it('uses consoleButton and ignores adminButton when both are sent', async () => {
    const res = await putSettings({
      adminButton: { lightButtonColor: '#111111', darkButtonColor: '#222222' },
      consoleButton: { lightButtonColor: '#333333' },
    });

    expect(res.status).toBe(200);
    const expected = { ...DEFAULT_CONSOLE_BUTTON, lightButtonColor: '#333333' };
    const body = (await res.json()) as SettingsBody;
    expect(body.settings.consoleButton).toEqual(expected);
    expect(body.settings.adminButton).toEqual(expected);
    expect(storedKeys()).toEqual(['console_button']);
  });

  it('validates adminButton like consoleButton', async () => {
    const res = await putSettings({ adminButton: { lightButtonColor: 'red' } });

    expect(res.status).toBe(400);
    expect(storedKeys()).toEqual([]);
  });

  it('requires custom branding for adminButton as for consoleButton', async () => {
    licenseService.hasFeature = () => false;

    const res = await putSettings({ adminButton: { lightButtonColor: '#123456' } });

    expect(res.status).toBe(402);
    expect(storedKeys()).toEqual([]);
  });

  it('rejects adminButton on /api/v2 and returns only consoleButton', async () => {
    const app = new Hono();
    app.route('/api/v2/settings', settingsRoutes);
    const request = (body: unknown) =>
      app.request('http://localhost/api/v2/settings', {
        method: 'PUT',
        headers: {
          cookie: 'session=sess_1',
          origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });

    const rejected = await request({ adminButton: { lightButtonColor: '#123456' } });
    expect(rejected.status).toBe(400);
    expect(storedKeys()).toEqual([]);

    const accepted = await request({ consoleButton: { lightButtonColor: '#123456' } });
    expect(accepted.status).toBe(200);
    const body = (await accepted.json()) as { settings: Record<string, unknown> };
    expect(body.settings.consoleButton).toEqual({
      ...DEFAULT_CONSOLE_BUTTON,
      lightButtonColor: '#123456',
    });
    expect(body.settings).not.toHaveProperty('adminButton');

    const read = await app.request('http://localhost/api/v2/settings', {
      headers: { cookie: 'session=sess_1' },
    });
    expect(read.status).toBe(200);
    expect(((await read.json()) as { settings: object }).settings).not.toHaveProperty(
      'adminButton'
    );
  });

  it('returns both fields from GET with the same value', async () => {
    await settingsRepo.updateAll({
      consoleButton: { ...DEFAULT_CONSOLE_BUTTON, darkButtonColor: '#abcdef' },
    });
    const app = new Hono();
    app.route('/settings', settingsRoutes);

    const res = await app.request('http://localhost/settings', {
      headers: { cookie: 'session=sess_1' },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as SettingsBody;
    expect(body.settings.consoleButton.darkButtonColor).toBe('#abcdef');
    expect(body.settings.adminButton).toEqual(body.settings.consoleButton);
  });
});
