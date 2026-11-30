import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { Hono } from '../../node_modules/hono';
import { config } from '../../src/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../src/database/database';
import { DEFAULT_CONSOLE_BUTTON } from '../../src/database/repositories/settings.repo';
import { settingsRoutes } from '../../src/routes/api/settings';
import { authService } from '../../src/services/auth.service';
import { brandingService } from '../../src/services/branding.service';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { settingsService } from '../../src/services/settings.service';
import { getEELicenseService } from '../../src/utils/ee';
import { Result } from '../../src/utils/result';
import type { ConsoleButtonColors, User } from '../../../../packages/shared/src/types';

const MIGRATION_NAME = '024_rename_admin_button_setting.sql';
const originalConfig = { ...config };
const originalAuthService = { ...authService };
const licenseService = getEELicenseService()!;
const originalHasFeature = licenseService.hasFeature;

const custom: ConsoleButtonColors = {
  lightButtonColor: '#7c3aed',
  lightTextColor: '#fefefe',
  lightButtonHoverColor: '#6d28d9',
  lightTextHoverColor: '#fdfdfd',
  darkButtonColor: '#c4b5fd',
  darkTextColor: '#1e1b4b',
  darkButtonHoverColor: '#ddd6fe',
  darkTextHoverColor: '#1e1b4c',
};

function settingRow(key: string): unknown {
  const row = getDb().query('SELECT value FROM settings WHERE key = ?').get(key) as {
    value: string;
  } | null;
  return row ? JSON.parse(row.value) : null;
}

function writeSetting(key: string, value: unknown): void {
  getDb()
    .query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run(key, JSON.stringify(value));
}

/** Returns the database to the state of an installation that has not applied this migration */
function markMigrationPending(): void {
  getDb().query('DELETE FROM migrations WHERE name = ?').run(MIGRATION_NAME);
  getDb().query("DELETE FROM settings WHERE key = 'console_button'").run();
}

async function upgrade(): Promise<void> {
  await runMigrations();
  settingsCacheService.invalidate();
}

function createApp() {
  const app = new Hono();
  app.route('/settings', settingsRoutes);
  return app;
}

describe('Migration 024: store Admin Console button colors under console_button', () => {
  let directory: string;

  beforeEach(async () => {
    closeDatabase();
    settingsCacheService.invalidate();
    directory = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-console-button-migration-'));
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

  it('keeps custom button colors through an upgrade and serves them as consoleButton', async () => {
    markMigrationPending();
    writeSetting('admin_button', custom);

    await upgrade();

    expect(settingRow('admin_button')).toBeNull();
    expect(settingRow('console_button')).toEqual(custom);
    expect(getDb().query('SELECT 1 FROM migrations WHERE name = ?').get(MIGRATION_NAME)).not.toBe(
      null
    );

    const settings = await settingsService.getAll();
    expect(settings.success && settings.value.consoleButton).toEqual(custom);
    const branding = await brandingService.getBrandingConfig();
    expect(branding.success && branding.value.consoleThemeColors).toEqual(custom);

    const app = createApp();
    const settingsResponse = await app.request('http://localhost/settings', {
      headers: { cookie: 'session=sess_1' },
    });
    expect(settingsResponse.status).toBe(200);
    const settingsBody = (await settingsResponse.json()) as {
      settings: { consoleButton: ConsoleButtonColors };
    };
    expect(settingsBody.settings.consoleButton).toEqual(custom);
  });

  it('merges partially stored colors with the defaults after the upgrade', async () => {
    markMigrationPending();
    writeSetting('admin_button', { lightButtonColor: '#123456' });

    await upgrade();

    const settings = await settingsService.getAll();
    expect(settings.success && settings.value.consoleButton).toEqual({
      ...DEFAULT_CONSOLE_BUTTON,
      lightButtonColor: '#123456',
    });
  });

  it('keeps an existing console_button row and removes admin_button', async () => {
    markMigrationPending();
    writeSetting('admin_button', custom);
    writeSetting('console_button', { ...DEFAULT_CONSOLE_BUTTON, darkButtonColor: '#abcdef' });

    await upgrade();

    expect(settingRow('admin_button')).toBeNull();
    expect(settingRow('console_button')).toEqual({
      ...DEFAULT_CONSOLE_BUTTON,
      darkButtonColor: '#abcdef',
    });
  });

  it('changes nothing on an installation without stored button colors', async () => {
    markMigrationPending();

    await upgrade();

    expect(settingRow('admin_button')).toBeNull();
    expect(settingRow('console_button')).toBeNull();
    const settings = await settingsService.getAll();
    expect(settings.success && settings.value.consoleButton).toEqual(DEFAULT_CONSOLE_BUTTON);
  });

  it('is recorded on a fresh installation without writing either key', () => {
    expect(getDb().query('SELECT 1 FROM migrations WHERE name = ?').get(MIGRATION_NAME)).not.toBe(
      null
    );
    expect(settingRow('admin_button')).toBeNull();
    expect(settingRow('console_button')).toBeNull();
  });
});
