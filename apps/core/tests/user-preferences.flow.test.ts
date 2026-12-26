import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';
import { config } from '../src/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../src/database/database';
import {
  notificationPreferencesRepo,
  projectNotificationDefaultsRepo,
} from '../src/database/repositories/notification-preferences.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { notificationsService } from '../src/services/notifications.service';
import { settingsCacheService } from '../src/services/settings-cache.service';
import { userPreferencesService } from '../src/services/user-preferences.service';
import { logger } from '../src/utils/logger';
import type { User } from '../../../packages/shared/src/types';

const originalConfig = { ...config };
const originalLogger = { ...logger };
let tempDir = '';
let user: User;
let otherUser: User;

async function createUser(): Promise<User> {
  return usersRepo.create({
    email: `user-${crypto.randomUUID()}@example.test`,
    passwordHash: 'hash',
    name: 'User',
    role: 'viewer',
  });
}

beforeAll(async () => {
  logger.info = () => undefined;
  logger.warn = () => undefined;
  tempDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-user-preferences-'));
  Object.assign(config, { dataDir: tempDir, dbPath: path.join(tempDir, 'bugpin.db') });
  await initDatabase();
  await initSchema();
  await runMigrations();
});

afterAll(() => {
  settingsCacheService.invalidate();
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
  Object.assign(config, originalConfig);
  Object.assign(logger, originalLogger);
});

beforeEach(async () => {
  user = await createUser();
  otherUser = await createUser();
});

describe('user preferences', () => {
  it('starts empty and stores preferences per user', async () => {
    expect(await userPreferencesService.get(user.id)).toEqual({ success: true, value: {} });

    const saved = await userPreferencesService.update(user.id, { sidebarWidth: 320 });
    expect(saved.success && saved.value).toEqual({ sidebarWidth: 320 });

    const loaded = await userPreferencesService.get(user.id);
    expect(loaded.success && loaded.value).toEqual({ sidebarWidth: 320 });
    const others = await userPreferencesService.get(otherUser.id);
    expect(others.success && others.value).toEqual({});
  });

  it('overwrites a stored value on update', async () => {
    await userPreferencesService.update(user.id, { sidebarWidth: 300 });
    await userPreferencesService.update(user.id, { sidebarWidth: 400 });

    const loaded = await userPreferencesService.get(user.id);
    expect(loaded.success && loaded.value).toEqual({ sidebarWidth: 400 });
  });

  it('removes preferences together with the user', async () => {
    await userPreferencesService.update(user.id, { sidebarWidth: 300 });
    await usersRepo.delete(user.id);

    const loaded = await userPreferencesService.get(user.id);
    expect(loaded.success && loaded.value).toEqual({});
  });
});

describe('notification preferences across projects', () => {
  beforeEach(() => {
    settingsCacheService.invalidate();
    getDb().exec('DELETE FROM projects');
  });

  it('updates existing rows and applies defaults to new rows in project order', async () => {
    const db = getDb();
    db.exec(`
      INSERT INTO projects (id, name, api_key_hash, api_key_prefix, position, is_active, deleted_at) VALUES
        ('existing', 'Existing', 'h1', 'key', 2, 1, NULL),
        ('deleted', 'Deleted', 'h2', 'key', 0, 1, '2025-01-01'),
        ('global', 'Global', 'h3', 'key', 3, 1, NULL),
        ('inactive', 'Inactive', 'h4', 'key', 1, 0, NULL);
    `);
    const defaults = (await settingsCacheService.getAll()).notifications;
    await projectNotificationDefaultsRepo.upsert('inactive', {
      defaultNotifyOnNewFeedback: !defaults.notifyOnNewFeedback,
      defaultEmailEnabled: true,
    });
    const existing = await notificationPreferencesRepo.upsert(
      user.id,
      'existing',
      { notifyOnAssignment: false },
      defaults
    );
    const deleted = await notificationPreferencesRepo.upsert(user.id, 'deleted', {}, defaults);
    const other = await notificationPreferencesRepo.upsert(otherUser.id, 'existing', {}, defaults);
    db.run('UPDATE notification_preferences SET updated_at = ? WHERE id = ?', ['old', existing.id]);

    const result = await notificationsService.updateAllUserPreferences(user.id, {
      emailEnabled: false,
      notifyOnDeletion: false,
    });
    if (!result.success) throw new Error(result.error);
    expect(result.value.map((row) => row.projectId)).toEqual(['inactive', 'existing', 'global']);
    const [inactive, updated, global] = result.value;
    expect(inactive.notifyOnNewFeedback).toBe(!defaults.notifyOnNewFeedback);
    expect(global.notifyOnNewFeedback).toBe(defaults.notifyOnNewFeedback);
    expect(inactive.createdAt).toBe(inactive.updatedAt);
    expect(global.createdAt).toBe(global.updatedAt);
    expect(updated).toEqual({
      ...existing,
      emailEnabled: false,
      notifyOnDeletion: false,
      updatedAt: expect.any(String),
    });
    expect(updated.updatedAt).not.toBe('old');
    for (const row of result.value) {
      expect(row.emailEnabled).toBe(false);
      expect(row.notifyOnDeletion).toBe(false);
      const saved = await notificationPreferencesRepo.findByUserAndProject(user.id, row.projectId);
      expect(saved).toEqual(row);
    }
    expect(await notificationPreferencesRepo.findByUserAndProject(user.id, 'deleted')).toEqual(
      deleted
    );
    expect(
      await notificationPreferencesRepo.findByUserAndProject(otherUser.id, 'existing')
    ).toEqual(other);
  });

  it('propagates a later write error and keeps just the earlier projects committed', async () => {
    const db = getDb();
    db.exec(`
      INSERT INTO projects (id, name, api_key_hash, api_key_prefix, position) VALUES
        ('first', 'First', 'h1', 'key', 1),
        ('second', 'Second', 'h2', 'key', 2),
        ('third', 'Third', 'h3', 'key', 3);
      CREATE TEMP TRIGGER fail_second BEFORE INSERT ON notification_preferences
      WHEN NEW.project_id = 'second' BEGIN SELECT RAISE(ABORT, 'second failed'); END;
    `);
    try {
      await expect(notificationsService.updateAllUserPreferences(user.id, {})).rejects.toThrow(
        'second failed'
      );
      const saved = await notificationPreferencesRepo.findByUser(user.id);
      expect(saved.map((row) => row.projectId)).toEqual(['first']);
    } finally {
      db.exec('DROP TRIGGER fail_second');
    }
  });

  it('returns an empty list without projects and preserves foreign key errors', async () => {
    expect(await notificationsService.updateAllUserPreferences('missing', {})).toEqual({
      success: true,
      value: [],
    });
    getDb().exec(
      "INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('p', 'Project', 'h', 'key')"
    );
    await expect(notificationsService.updateAllUserPreferences('missing', {})).rejects.toThrow(
      'FOREIGN KEY'
    );
  });
});
