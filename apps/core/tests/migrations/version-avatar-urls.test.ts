import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { config } from '../../src/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../src/database/database';

const MIGRATION_NAME = '025_version_avatar_urls.sql';
const originalConfig = { ...config };

const avatars: Record<string, string | null> = {
  usr_uploaded: '/api/users/me/avatar/usr_uploaded-1700000000000.png',
  usr_current: '/api/v2/users/me/avatar/usr_current-1700000000000.png',
  usr_external: 'https://cdn.example.test/api/users/me/avatar/photo.png',
  usr_other_path: '/api/users/me/avatar-photo.png',
  usr_case: '/API/users/me/avatar/upper.png',
  usr_cleared: '',
  usr_none: null,
};

function avatarUrls(): Record<string, string | null> {
  const rows = getDb().query('SELECT id, avatar_url FROM users ORDER BY id').all() as {
    id: string;
    avatar_url: string | null;
  }[];
  return Object.fromEntries(rows.map((row) => [row.id, row.avatar_url]));
}

describe('Migration 025: point stored avatar links at /api/v2', () => {
  let directory: string;

  beforeEach(async () => {
    closeDatabase();
    directory = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-avatar-url-migration-'));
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
    getDb().query('DELETE FROM migrations WHERE name = ?').run(MIGRATION_NAME);
    const insert = getDb().query(
      "INSERT INTO users (id, email, password_hash, name, avatar_url) VALUES (?, ?, 'hash', 'User', ?)"
    );
    for (const [id, avatarUrl] of Object.entries(avatars))
      insert.run(id, `${id}@example.test`, avatarUrl);
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
    Object.assign(config, originalConfig);
  });

  it('rewrites only the avatar links core generated for uploads', async () => {
    await runMigrations();

    expect(avatarUrls()).toEqual({
      ...avatars,
      usr_uploaded: '/api/v2/users/me/avatar/usr_uploaded-1700000000000.png',
    });
    expect(getDb().query('SELECT 1 FROM migrations WHERE name = ?').get(MIGRATION_NAME)).not.toBe(
      null
    );
  });

  it('leaves the links unchanged when it runs again', async () => {
    await runMigrations();
    const migrated = avatarUrls();
    getDb().query('DELETE FROM migrations WHERE name = ?').run(MIGRATION_NAME);

    await runMigrations();

    expect(avatarUrls()).toEqual(migrated);
  });
});
