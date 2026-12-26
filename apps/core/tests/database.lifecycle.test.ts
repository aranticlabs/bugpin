import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';
import { config } from '../src/config';
import { filesRepo } from '../src/database/repositories/files.repo';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
  transaction,
} from '../src/database/database';

const originalConfig = { ...config };
let tempDir = '';
const migrationsDir = path.resolve(import.meta.dir, '../src/database/migrations');

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-'));
  Object.assign(config, {
    dataDir: tempDir,
    dbPath: path.join(tempDir, 'bugpin.db'),
    uploadsDir: path.join(tempDir, 'uploads'),
    screenshotsDir: path.join(tempDir, 'uploads', 'screenshots'),
    attachmentsDir: path.join(tempDir, 'uploads', 'attachments'),
    brandingDir: path.join(tempDir, 'uploads', 'branding'),
    avatarsDir: path.join(tempDir, 'uploads', 'avatars'),
  });
});

afterAll(() => {
  closeDatabase();
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  Object.assign(config, originalConfig);
});

beforeEach(() => {
  closeDatabase();
});

describe('database lifecycle', () => {
  it('throws when accessing db before initialization', () => {
    expect(() => getDb()).toThrow('Database not initialized. Call initDatabase() first.');
  });

  it('throws when initializing schema without a database', async () => {
    await expect(initSchema()).rejects.toThrow('Database not initialized');
  });

  it('creates missing data directory on init', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-missing-'));
    const dataDir = path.join(baseDir, 'data');

    Object.assign(config, {
      dataDir,
      dbPath: path.join(dataDir, 'bugpin.db'),
      uploadsDir: path.join(dataDir, 'uploads'),
      screenshotsDir: path.join(dataDir, 'uploads', 'screenshots'),
      attachmentsDir: path.join(dataDir, 'uploads', 'attachments'),
      brandingDir: path.join(dataDir, 'uploads', 'branding'),
      avatarsDir: path.join(dataDir, 'uploads', 'avatars'),
    });

    try {
      await initDatabase();
      expect(fs.existsSync(dataDir)).toBe(true);
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  it('initializes database and schema', async () => {
    await initDatabase();
    await initSchema();

    const db = getDb();
    const table = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'")
      .get() as { name?: string } | undefined;

    expect(table?.name).toBe('projects');
    expect(fs.existsSync(config.screenshotsDir)).toBe(true);
  });

  it('installs the reporter ordering index on fresh and existing databases', async () => {
    await initDatabase();
    await initSchema();
    const db = getDb();
    const columns = () =>
      db
        .query("SELECT name FROM pragma_index_info('idx_reporters_created_id') ORDER BY seqno")
        .all();
    const order = [{ name: 'created_at' }, { name: 'id' }];
    expect(columns()).toEqual(order);

    await runMigrations();
    db.exec('DROP INDEX idx_reporters_created_id');
    await initSchema();
    expect(columns()).toEqual(order);
  });

  it('surfaces a full disk and retries the reporter index on the next startup', async () => {
    const originalPath = config.dbPath;
    Object.assign(config, { dbPath: path.join(tempDir, 'reporter-upgrade.db') });
    try {
      await initDatabase();
      await initSchema();
      await runMigrations();
      const db = getDb();
      db.exec(`
        DROP INDEX idx_reporters_created_id;
        INSERT INTO reporters (id, email, display_name) VALUES ('a', 'a@example.com', 'A');
        VACUUM;
      `);
      const migrations = db.query('SELECT * FROM migrations ORDER BY id').all();
      const index = () =>
        getDb()
          .query("SELECT name FROM sqlite_schema WHERE name = 'idx_reporters_created_id'")
          .get();

      // With no free pages after VACUUM, the index needs to grow the database.
      const { page_count } = db.query<{ page_count: number }, []>('PRAGMA page_count').get()!;
      db.exec(`PRAGMA max_page_count = ${page_count}`);
      await expect(initSchema()).rejects.toMatchObject({ code: 'SQLITE_FULL' });
      expect(index()).toBeNull();

      // Reopening removes the connection-local page limit.
      closeDatabase();
      await initDatabase();
      await initSchema();
      await runMigrations();
      expect(index()).not.toBeNull();
      expect(getDb().query('SELECT id FROM reporters').all()).toEqual([{ id: 'a' }]);
      expect(getDb().query('SELECT * FROM migrations ORDER BY id').all()).toEqual(migrations);
    } finally {
      closeDatabase();
      Object.assign(config, { dbPath: originalPath });
    }
  });

  it('adds missing report source column before creating source indexes', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-legacy-reports-'));

    Object.assign(config, {
      dataDir: baseDir,
      dbPath: path.join(baseDir, 'bugpin.db'),
      uploadsDir: path.join(baseDir, 'uploads'),
      screenshotsDir: path.join(baseDir, 'uploads', 'screenshots'),
      attachmentsDir: path.join(baseDir, 'uploads', 'attachments'),
      brandingDir: path.join(baseDir, 'uploads', 'branding'),
      avatarsDir: path.join(baseDir, 'uploads', 'avatars'),
    });

    try {
      await initDatabase();

      const db = getDb();
      db.exec(`
        CREATE TABLE reports (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT,
          status TEXT DEFAULT 'open' NOT NULL,
          priority TEXT DEFAULT 'medium' NOT NULL,
          annotations JSON,
          metadata JSON NOT NULL,
          reporter_email TEXT,
          reporter_name TEXT,
          assigned_to TEXT,
          custom_fields JSON DEFAULT '{}',
          created_at TEXT DEFAULT (datetime('now')) NOT NULL,
          updated_at TEXT DEFAULT (datetime('now')) NOT NULL,
          resolved_at TEXT,
          resolved_by TEXT,
          closed_at TEXT,
          forwarded_to JSON DEFAULT '[]',
          github_sync_status TEXT NULL,
          github_sync_error TEXT NULL,
          github_issue_number INTEGER NULL,
          github_issue_url TEXT NULL,
          github_synced_at TEXT NULL
        )
      `);

      await initSchema();

      const sourceColumn = db
        .query("SELECT name FROM pragma_table_info('reports') WHERE name = 'source'")
        .get() as { name?: string } | undefined;
      const sourceIndex = db
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_reports_source'"
        )
        .get() as { name?: string } | undefined;

      expect(sourceColumn?.name).toBe('source');
      expect(sourceIndex?.name).toBe('idx_reports_source');
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  it('upgrades file metadata without changing older attachments and persists recording quality', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-media-'));
    Object.assign(config, { dataDir: baseDir, dbPath: path.join(baseDir, 'bugpin.db') });
    try {
      await initDatabase();
      await initSchema();
      const db = getDb();
      db.exec(`
        ALTER TABLE files DROP COLUMN captured_at;
        ALTER TABLE files DROP COLUMN duration_ms;
        ALTER TABLE files DROP COLUMN recording_quality;
        INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('media-project', 'Media', 'media-hash', 'media-key');
        INSERT INTO reports (id, project_id, title, metadata) VALUES ('media-report', 'media-project', 'Media report', '{}');
        INSERT INTO files (id, report_id, type, filename, path, mime_type, size_bytes) VALUES ('legacy', 'media-report', 'video', 'old.webm', 'old.webm', 'video/webm', 1);
      `);
      await runMigrations();
      expect(await filesRepo.findById('legacy')).toMatchObject({
        recordingQuality: undefined,
        durationMs: undefined,
        capturedAt: undefined,
      });
      const metadata = {
        recordingQuality: 'high' as const,
        capturedAt: '2026-11-08T14:00:00.000Z',
        durationMs: 24000,
        width: 1920,
        height: 1080,
      };
      const file = await filesRepo.create({
        reportId: 'media-report',
        type: 'video',
        filename: 'clip.webm',
        path: 'clip.webm',
        mimeType: 'video/webm',
        sizeBytes: 1024,
        ...metadata,
      });
      expect(await filesRepo.findById(file.id)).toMatchObject(metadata);
      await runMigrations();
      expect(await filesRepo.findById(file.id)).toMatchObject(metadata);
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  it('completes a partially applied metadata migration and records it once', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-media-partial-'));
    Object.assign(config, { dataDir: baseDir, dbPath: path.join(baseDir, 'bugpin.db') });
    try {
      await initDatabase();
      await initSchema();
      await runMigrations();
      const db = getDb();
      db.exec(`
        ALTER TABLE files DROP COLUMN captured_at;
        ALTER TABLE files DROP COLUMN recording_quality;
        DELETE FROM migrations WHERE name = '008_add_media_metadata.sql';
      `);
      const recorded = () =>
        db.query('SELECT name FROM migrations WHERE name = ?').all('008_add_media_metadata.sql');
      expect(recorded()).toHaveLength(0);
      await runMigrations();
      const columns = (db.query('PRAGMA table_info(files)').all() as { name: string }[]).map(
        ({ name }) => name
      );
      expect(columns).toEqual(
        expect.arrayContaining(['captured_at', 'duration_ms', 'recording_quality'])
      );
      expect(recorded()).toHaveLength(1);
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  describe('database changed by a newer version', () => {
    const newerMigration = '999_from_a_newer_version.sql';

    async function withNewerDatabase(
      run: (baseDir: string) => Promise<void>,
      overrides: Partial<typeof config> = {}
    ): Promise<void> {
      const snapshot = { ...config };
      const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-newer-'));
      Object.assign(config, {
        dataDir: baseDir,
        dbPath: path.join(baseDir, 'bugpin.db'),
        ...overrides,
      });
      try {
        await initDatabase();
        await initSchema();
        await runMigrations();
        getDb().run('INSERT INTO migrations (name) VALUES (?)', [newerMigration]);
        await run(baseDir);
      } finally {
        closeDatabase();
        fs.rmSync(baseDir, { recursive: true, force: true });
        Object.assign(config, snapshot);
      }
    }

    it('refuses to initialize the schema or run migrations', async () => {
      await withNewerDatabase(async () => {
        const expected = `Migrations unknown to this version: ${newerMigration}.`;
        await expect(initSchema()).rejects.toThrow(expected);
        await expect(runMigrations()).rejects.toThrow(expected);
        await expect(initSchema()).rejects.toThrow(`cannot be used with BugPin ${config.version}`);
      });
    });

    it('names the pre-upgrade snapshots stored beside the database', async () => {
      await withNewerDatabase(async (baseDir) => {
        const snapshotPath = path.join(baseDir, 'bugpin.db.pre-upgrade-008-example-first.bak');
        fs.writeFileSync(snapshotPath, '');
        fs.writeFileSync(path.join(baseDir, 'unrelated.bak'), '');

        const error = await initSchema().then(
          () => null,
          (reason: unknown) => reason
        );
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain(`Pre-upgrade snapshots found: ${snapshotPath}.`);
        expect((error as Error).message).not.toContain('unrelated.bak');
      });
    });

    it('leaves the database untouched when it refuses to start', async () => {
      await withNewerDatabase(async () => {
        const db = getDb();
        db.exec("DELETE FROM settings WHERE key = 'app_name'");
        await expect(initSchema()).rejects.toThrow();
        expect(db.query("SELECT 1 FROM settings WHERE key = 'app_name'").get()).toBeNull();
      });
    });

    it('continues with a warning in development', async () => {
      await withNewerDatabase(
        async () => {
          await initSchema();
          await runMigrations();
        },
        { isDev: true }
      );
    });
  });

  it('runs migrations when none exist', async () => {
    await initDatabase();
    await initSchema();
    await runMigrations();

    const table = getDb()
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'widget_version_observations'"
      )
      .get() as { name?: string } | undefined;
    expect(table?.name).toBe('widget_version_observations');
  });

  it('adds widget observations to an existing pre-migration database', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-widget-migration-'));

    Object.assign(config, {
      dataDir: baseDir,
      dbPath: path.join(baseDir, 'bugpin.db'),
      uploadsDir: path.join(baseDir, 'uploads'),
      screenshotsDir: path.join(baseDir, 'uploads', 'screenshots'),
      attachmentsDir: path.join(baseDir, 'uploads', 'attachments'),
      brandingDir: path.join(baseDir, 'uploads', 'branding'),
      avatarsDir: path.join(baseDir, 'uploads', 'avatars'),
    });

    try {
      await initDatabase();
      const db = getDb();
      db.exec(
        fs.readFileSync(path.resolve(import.meta.dir, './fixtures/pre-portal-schema.sql'), 'utf8')
      );
      db.exec(
        "DROP TABLE widget_version_observations; DELETE FROM migrations WHERE name = '005_add_widget_version_observations.sql';"
      );

      await runMigrations();

      const table = db
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'widget_version_observations'"
        )
        .get() as { name?: string } | undefined;
      expect(table?.name).toBe('widget_version_observations');
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  it('adds the password fields to existing users without requiring a change', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-password-migration-'));

    Object.assign(config, {
      dataDir: baseDir,
      dbPath: path.join(baseDir, 'bugpin.db'),
    });

    try {
      await initDatabase();
      const db = getDb();
      db.exec(
        fs.readFileSync(path.resolve(import.meta.dir, './fixtures/pre-portal-schema.sql'), 'utf8')
      );
      db.exec(`ALTER TABLE users DROP COLUMN must_change_password;
        ALTER TABLE users DROP COLUMN password_changed_at;
        INSERT INTO users (id, email, name, password_hash) VALUES ('usr_existing', 'staff@example.com', 'Staff', 'hash');
        DELETE FROM migrations WHERE name = '006_add_user_password_fields.sql';`);

      await runMigrations();

      const row = db
        .query('SELECT must_change_password FROM users WHERE id = ?')
        .get('usr_existing') as { must_change_password: number };
      expect(row.must_change_password).toBe(0);
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  it('lets projects with untouched diagnostics follow the instance defaults', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-diagnostics-migration-'));
    Object.assign(config, { dataDir: baseDir, dbPath: path.join(baseDir, 'bugpin.db') });

    try {
      await initDatabase();
      await initSchema();
      const db = getDb();
      const insert = db.prepare(
        'INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings) VALUES (?, ?, ?, ?, ?)'
      );
      const untouched = {
        activityCapture: true,
        consoleCapture: true,
        networkCapture: true,
        storageKeysCapture: false,
        screenshot: { maxScreenshotSize: 5 },
      };
      insert.run('prj_untouched', 'Untouched', 'hash_1', 'pre_1', JSON.stringify(untouched));
      insert.run(
        'prj_restricted',
        'Restricted',
        'hash_2',
        'pre_2',
        JSON.stringify({ ...untouched, networkCapture: false })
      );
      insert.run('prj_empty', 'Empty', 'hash_3', 'pre_3', '{}');

      db.exec(
        fs.readFileSync(path.join(migrationsDir, '011_inherit_default_diagnostics.sql'), 'utf8')
      );

      const settingsOf = (id: string) =>
        JSON.parse(
          (db.query('SELECT settings FROM projects WHERE id = ?').get(id) as { settings: string })
            .settings
        );
      expect(settingsOf('prj_untouched')).toEqual({ screenshot: { maxScreenshotSize: 5 } });
      expect(settingsOf('prj_restricted')).toEqual({ ...untouched, networkCapture: false });
      expect(settingsOf('prj_empty')).toEqual({});
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  it('records the password fields migration when the schema already has the columns', async () => {
    const snapshot = { ...config };
    const baseDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-password-bootstrap-'));

    Object.assign(config, {
      dataDir: baseDir,
      dbPath: path.join(baseDir, 'bugpin.db'),
    });

    try {
      await initDatabase();
      await initSchema();
      await runMigrations();

      const applied = getDb()
        .query('SELECT name FROM migrations WHERE name = ?')
        .get('006_add_user_password_fields.sql') as { name?: string } | undefined;
      expect(applied?.name).toBe('006_add_user_password_fields.sql');
    } finally {
      closeDatabase();
      fs.rmSync(baseDir, { recursive: true, force: true });
      Object.assign(config, snapshot);
    }
  });

  it('skips migrations when directory is missing', async () => {
    await initDatabase();
    await initSchema();

    // Only run this test if migrations directory exists
    if (!fs.existsSync(migrationsDir)) {
      // Directory already doesn't exist, just verify migrations run without error
      await runMigrations();
      return;
    }

    const backupDir = `${migrationsDir}-bak`;
    fs.renameSync(migrationsDir, backupDir);

    try {
      await runMigrations();
    } finally {
      fs.renameSync(backupDir, migrationsDir);
    }
  });

  it('applies pending migrations', async () => {
    // Skip test if migrations directory doesn't exist
    if (!fs.existsSync(migrationsDir)) {
      return;
    }

    await initDatabase();
    await initSchema();

    const db = getDb();
    const migrationName = `999-test-${Date.now()}.sql`;
    const migrationPath = path.join(migrationsDir, migrationName);

    fs.writeFileSync(migrationPath, 'CREATE TABLE IF NOT EXISTS test_migration (id INTEGER);');

    try {
      await runMigrations();
      const applied = db.query('SELECT name FROM migrations WHERE name = ?').get(migrationName) as
        { name?: string } | undefined;
      expect(applied?.name).toBe(migrationName);
    } finally {
      fs.rmSync(migrationPath, { force: true });
      db.run('DELETE FROM migrations WHERE name = ?', [migrationName]);
    }
  });

  it('throws when migration SQL fails', async () => {
    // Skip test if migrations directory doesn't exist
    if (!fs.existsSync(migrationsDir)) {
      return;
    }

    await initDatabase();
    await initSchema();

    const migrationName = `999-bad-${Date.now()}.sql`;
    const migrationPath = path.join(migrationsDir, migrationName);
    fs.writeFileSync(migrationPath, 'INVALID SQL;');

    try {
      await expect(runMigrations()).rejects.toThrow();
    } finally {
      fs.rmSync(migrationPath, { force: true });
    }
  });

  it('rolls back transactions on errors', async () => {
    await initDatabase();
    await initSchema();
    const db = getDb();
    expect(() =>
      transaction(() => {
        db.run(
          'INSERT INTO projects (id, name, api_key, settings, reports_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [
            'proj_tx',
            'Tx Project',
            'proj_tx_key',
            '{}',
            0,
            new Date().toISOString(),
            new Date().toISOString(),
          ]
        );
        throw new Error('boom');
      })
    ).toThrow();

    const count = db.query('SELECT COUNT(*) as count FROM projects').get() as { count: number };
    expect(count.count).toBe(0);
  });
});
