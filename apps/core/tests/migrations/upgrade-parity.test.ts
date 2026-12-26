import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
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
import { MigrationRunner } from '../../src/database/migration-runner';
import { REPORTERS_SCHEMA } from '../../src/database/portal-schema';
import { gamificationRepo } from '../../src/database/repositories/gamification.repo';
import { reportsRepo } from '../../src/database/repositories/reports.repo';
import { usersRepo } from '../../src/database/repositories/users.repo';
import { settingsRepo } from '../../src/database/repositories/settings.repo';
import { gamificationService } from '../../src/services/gamification.service';
import { DEFAULT_REPORTER_PORTAL_LIMITS } from '../../../../packages/shared/src/types';

const originalConfig = { ...config };
let directory: string;
const fixture = fs.readFileSync(
  path.resolve(import.meta.dir, '../fixtures/pre-portal-schema.sql'),
  'utf8'
);

beforeEach(() => {
  closeDatabase();
  directory = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-upgrade-parity-'));
  Object.assign(config, {
    dataDir: directory,
    dbPath: path.join(directory, 'bugpin.db'),
    screenshotsDir: path.join(directory, 'screenshots'),
    attachmentsDir: path.join(directory, 'attachments'),
    brandingDir: path.join(directory, 'branding'),
    avatarsDir: path.join(directory, 'avatars'),
  });
});

afterEach(() => {
  closeDatabase();
  fs.rmSync(directory, { recursive: true, force: true });
  Object.assign(config, originalConfig);
});

function schema(db: Database): unknown[] {
  return db.query('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name').all();
}

it('bootstraps a fresh installation without retaining an empty upgrade snapshot', async () => {
  await initDatabase();
  await initSchema();
  expect(fs.readdirSync(directory).filter((name) => name.endsWith('.bak'))).toEqual([]);
  await runMigrations();
  expect(fs.readdirSync(directory).filter((name) => name.endsWith('.bak'))).toEqual([]);
  const files = fs
    .readdirSync(config.migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  expect(getDb().query('SELECT name FROM migrations ORDER BY name').all()).toEqual(
    files.map((name) => ({ name }))
  );
  closeDatabase();
  await initDatabase();
  await initSchema();
  await runMigrations();
  expect(fs.readdirSync(directory).filter((name) => name.endsWith('.bak'))).toEqual([]);
});

it('produces identical sqlite_schema for a fresh bootstrap and an existing installation', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  // Portal lists pin this index and probe its first two keys without reading report rows.
  expect(
    getDb()
      .query("SELECT name FROM pragma_index_info('idx_reports_reporter') ORDER BY seqno LIMIT 2")
      .all()
  ).toEqual([{ name: 'reporter_id' }, { name: 'project_id' }]);
  const fresh = schema(getDb());
  closeDatabase();

  config.dbPath = path.join(directory, 'upgraded.db');
  await initDatabase();
  getDb().exec(fixture);
  await initSchema();
  await runMigrations();
  expect(schema(getDb())).toEqual(fresh);
});

it('preserves the dashboard project/status lookup when adding the stats index', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  getDb().exec(`DROP INDEX idx_reports_project_priority_status;
    CREATE INDEX idx_reports_project ON reports(project_id);`);

  // The multi-project dashboard filters by status and a JSON list of project IDs.
  const dashboardLookup = () =>
    getDb()
      .query<{ detail: string }, [string]>(
        `EXPLAIN QUERY PLAN SELECT COUNT(*) FROM actionable_reports
         WHERE status IN ('open', 'in_progress') AND project_id IN (SELECT value FROM json_each(?))`
      )
      .all('["shop", "support"]')
      .find((row) => row.detail.includes('SEARCH reports'))?.detail;
  const before = dashboardLookup();
  expect(before).toContain('idx_reports_project_status');
  closeDatabase();

  await initDatabase();
  await initSchema();
  const db = getDb();
  expect(dashboardLookup()).toBe(before);
  expect(
    db.query("SELECT 1 FROM sqlite_schema WHERE name = 'idx_reports_project'").get()
  ).toBeNull();
  expect(
    db
      .query(
        "SELECT name FROM pragma_index_info('idx_reports_project_priority_status') ORDER BY seqno"
      )
      .values()
      .flat()
  ).toEqual(['project_id', 'priority', 'status']);
});

it('rolls back the stats index replacement on SQLITE_FULL and retries on restart', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  const db = getDb();
  db.exec(`DROP INDEX idx_reports_project_priority_status;
    CREATE INDEX idx_reports_project ON reports(project_id);
    INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('shop', 'Shop', 'hash', 'prefix');
    WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<2048)
    INSERT INTO reports (id, project_id, title, metadata, status, priority)
    SELECT 'r'||i, 'shop', 'Title', '{}', 'awaiting_customer_confirmation', 'high' FROM seq;`);
  const before = await reportsRepo.getStats();
  const indexes = () =>
    getDb()
      .query(
        "SELECT name FROM sqlite_schema WHERE name IN ('idx_reports_project', 'idx_reports_project_priority_status')"
      )
      .values()
      .flat();

  // The wider index needs more pages than the old one releases. Limit only this connection.
  const { page_count } = db.query<{ page_count: number }, []>('PRAGMA page_count').get()!;
  db.exec(`PRAGMA max_page_count = ${page_count}`);
  await expect(initSchema()).rejects.toMatchObject({ code: 'SQLITE_FULL' });
  expect(db.inTransaction).toBe(false);
  expect(indexes()).toEqual(['idx_reports_project']);
  expect(db.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  closeDatabase();

  await initDatabase();
  expect(indexes()).toEqual(['idx_reports_project']);
  await initSchema();
  await runMigrations();
  expect(indexes()).toEqual(['idx_reports_project_priority_status']);
  expect(await reportsRepo.getStats()).toEqual(before);
  expect(getDb().query('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('repairs a missing board-position index without reranking existing positions', async () => {
  await initDatabase();
  const db = getDb();
  db.exec(fixture);
  db.exec(`INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');
    INSERT INTO reports (rowid, id, project_id, title, metadata, board_position) VALUES
      (7, 'first', 'project', 'First report', '{}', 44.5), (42, 'second', 'project', 'Second report', '{}', -3.25);
    DROP INDEX idx_reports_status_board_position;
    DELETE FROM migrations WHERE name = '012_add_report_board_position.sql';`);
  const rows = db.query('SELECT rowid, * FROM reports ORDER BY rowid').all();
  const before = schema(db);
  const custom = path.join(directory, 'migrations');
  fs.mkdirSync(custom);
  const name = '012_add_report_board_position.sql';
  fs.copyFileSync(path.join(config.migrationsDir, name), path.join(custom, name));
  const statements = spyOn(db, 'exec');
  try {
    new MigrationRunner(db, custom).run();
    expect(db.query('SELECT rowid, * FROM reports ORDER BY rowid').all()).toEqual(rows);
    expect(
      db
        .query(
          "SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name != 'idx_reports_status_board_position' ORDER BY type, name"
        )
        .all()
    ).toEqual(before);
    expect(
      db
        .query("SELECT sql FROM sqlite_schema WHERE name = 'idx_reports_status_board_position'")
        .get()
    ).toEqual({
      sql: 'CREATE INDEX idx_reports_status_board_position ON reports(status, board_position)',
    });
    expect(
      statements.mock.calls.some(([sql]) => /(?:ALTER|DROP)\s+TABLE|UPDATE\s+reports/i.test(sql))
    ).toBe(false);
    expect(db.query('SELECT name FROM migrations WHERE name = ?').get(name)).toEqual({ name });
  } finally {
    statements.mockRestore();
  }
});

it('repairs missing portal indexes without rebuilding an already matching reports table', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  const db = getDb();
  db.exec(`INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');
    INSERT INTO reports (rowid, id, project_id, source, title, description, original_description, board_position, claimable_email, metadata)
      VALUES (37, 'report', 'project', 'portal', 'Portal report', 'Staff edit', 'As submitted', 42.5, 'reporter@example.com', '{}');
    DROP INDEX idx_reports_reporter;
    DROP INDEX idx_reports_claimable;
    DROP INDEX idx_reports_reporter_activity;
    DELETE FROM migrations WHERE name = '015_rebuild_reports_for_portal.sql';`);
  const rows = db.query('SELECT rowid, * FROM reports ORDER BY rowid').all();
  const before = schema(db);
  const search = db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Portal'").all();
  const custom = path.join(directory, 'migrations');
  fs.mkdirSync(custom);
  const name = '015_rebuild_reports_for_portal.sql';
  fs.copyFileSync(path.join(config.migrationsDir, name), path.join(custom, name));
  const statements = spyOn(db, 'exec');
  try {
    new MigrationRunner(db, custom).run();
    expect(db.query('SELECT rowid, * FROM reports ORDER BY rowid').all()).toEqual(rows);
    expect(
      db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Portal'").all()
    ).toEqual(search);
    expect(
      db
        .query(
          "SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT IN ('idx_reports_reporter', 'idx_reports_claimable', 'idx_reports_reporter_activity') ORDER BY type, name"
        )
        .all()
    ).toEqual(before);
    expect(
      db
        .query(
          "SELECT name FROM sqlite_schema WHERE name IN ('idx_reports_reporter', 'idx_reports_claimable', 'idx_reports_reporter_activity') ORDER BY name"
        )
        .all()
    ).toEqual([
      { name: 'idx_reports_claimable' },
      { name: 'idx_reports_reporter' },
      { name: 'idx_reports_reporter_activity' },
    ]);
    expect(
      statements.mock.calls.some(([sql]) => /(?:ALTER|DROP)\s+TABLE|UPDATE\s+reports/i.test(sql))
    ).toBe(false);
    expect(db.query('SELECT name FROM migrations WHERE name = ?').get(name)).toEqual({ name });
  } finally {
    statements.mockRestore();
  }
});

it('retains the named indexes required by the portal operator project lookup after upgrade', async () => {
  await initDatabase();
  const db = getDb();
  db.exec(fixture);
  await initSchema();
  await runMigrations();
  expect(
    db
      .query(
        `SELECT name, partial FROM pragma_index_list('reports')
         WHERE name IN ('idx_reports_claimable', 'idx_reports_project_status', 'idx_reports_reporter')
         ORDER BY name`
      )
      .all()
  ).toEqual([
    { name: 'idx_reports_claimable', partial: 1 },
    { name: 'idx_reports_project_status', partial: 0 },
    { name: 'idx_reports_reporter', partial: 1 },
  ]);
});

it('takes its snapshot before bootstrap writes and leaves existing rows and FTS results unchanged', async () => {
  await initDatabase();
  const db = getDb();
  db.exec(fixture);
  db.exec(`INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');
    INSERT INTO users (id, email, password_hash, name, role) VALUES ('staff', 'staff@example.com', 'hash', 'Staff', 'editor');
    INSERT INTO reports (rowid, id, project_id, title, description, metadata, board_position, resolved_by, resolved_at)
      VALUES (7, 'first', 'project', 'Searchable report', 'Original text', '{}', 2.5, 'staff', '2026-01-02');
    INSERT INTO reports (rowid, id, project_id, title, metadata, board_position)
      VALUES (42, 'second', 'project', 'Another report', '{}', -1.5);
    INSERT INTO report_history (id, report_id, user_id, action) VALUES ('history', 'first', 'staff', 'created');
    INSERT INTO reporter_messages (id, report_id, user_id, message) VALUES ('message', 'first', 'staff', 'A reply');
    INSERT INTO files (id, report_id, type, filename, path, mime_type, size_bytes)
      VALUES ('file', 'first', 'attachment', 'image.png', 'image.png', 'image/png', 123);
    INSERT INTO user_recent_reports VALUES ('staff', 'first', '2026-01-02');
    INSERT INTO user_pinned_projects (user_id, project_id, position) VALUES ('staff', 'project', 3);
    DELETE FROM migrations WHERE name = '004_add_report_history.sql';
    DROP INDEX idx_report_history_report_id;`);
  db.exec(`UPDATE reports SET created_at = '2026-01-01', updated_at = '2026-01-02';
    INSERT INTO settings (key, value) VALUES ('gamification_enabled', 'true');
    CREATE VIEW report_view AS SELECT id, title FROM reports;
    CREATE VIEW history_view AS SELECT report_id, action FROM report_history;`);
  const tables = [
    'reports',
    'report_history',
    'files',
    'user_recent_reports',
    'user_pinned_projects',
    'projects',
    'users',
  ];
  const queries = tables.map((table) => {
    const columns = db
      .query<{ name: string }, [string]>('SELECT name FROM pragma_table_info(?)')
      .all(table)
      .map(({ name }) => `"${name}"`);
    return `SELECT rowid, ${columns.join(', ')} FROM ${table} ORDER BY rowid`;
  });
  const rows = queries.map((sql) => db.query(sql).all());
  const staff = await usersRepo.findById('staff');
  if (!staff) throw new Error('Staff fixture missing');
  const now = Date.parse('2026-02-01');
  const legacyMessageTimes = db
    .query<{ userId: string; reportId: string; at: string }, []>(
      'SELECT user_id AS userId, report_id AS reportId, sent_at AS at FROM reporter_messages ORDER BY sent_at ASC'
    )
    .all();
  const messageTimes = spyOn(gamificationRepo, 'listReporterMessageTimes').mockReturnValue(
    legacyMessageTimes
  );
  db.exec(
    'CREATE TEMP VIEW actionable_reports AS SELECT *, created_at AS intake_at, NULL AS promoted_at FROM reports'
  );
  let xp: Awaited<ReturnType<typeof gamificationService.getPersonal>>;
  try {
    xp = await gamificationService.getPersonal(
      staff,
      gamificationRepo.listUserResolutions(['staff']),
      now
    );
  } finally {
    db.exec('DROP VIEW temp.actionable_reports');
    messageTimes.mockRestore();
  }
  if (!xp.success || !xp.value) throw new Error('XP fixture must be active');
  expect(xp.value.progress.xp).toBeGreaterThan(0);
  const search = db
    .query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'")
    .all();

  await initSchema();
  await runMigrations();
  expect(queries.map((sql) => db.query(sql).all())).toEqual(rows);
  expect(
    db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'").all()
  ).toEqual(search);
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(
    await gamificationService.getPersonal(
      staff,
      gamificationRepo.listUserResolutions(['staff']),
      now
    )
  ).toEqual(xp);
  expect(db.query('SELECT * FROM report_view').all()).toHaveLength(2);
  expect(db.query('SELECT * FROM history_view').all()).toHaveLength(1);
  expect(
    db
      .query(
        'SELECT original_description, original_description_backfilled, reporter_id, claimable_email FROM reports ORDER BY rowid'
      )
      .all()
  ).toEqual([
    {
      original_description: 'Original text',
      original_description_backfilled: 1,
      reporter_id: null,
      claimable_email: null,
    },
    {
      original_description: null,
      original_description_backfilled: 1,
      reporter_id: null,
      claimable_email: null,
    },
  ]);
  for (const table of [
    'reporters',
    'reporter_sessions',
    'reporter_auth_tokens',
    'reporter_email_suppressions',
  ]) {
    expect(db.query(`SELECT * FROM ${table}`).all()).toEqual([]);
  }
  expect(
    db
      .query(
        'SELECT category_id, original_category_id, original_category_label, original_category_preset FROM reports'
      )
      .all()
  ).toEqual([
    {
      category_id: null,
      original_category_id: null,
      original_category_label: null,
      original_category_preset: null,
    },
    {
      category_id: null,
      original_category_id: null,
      original_category_label: null,
      original_category_preset: null,
    },
  ]);
  expect(
    (await settingsRepo.getAll()).categories.categories
      .filter((item) => item.portalVisible)
      .map((item) => item.id)
  ).toEqual(['bug-report']);
  expect((await reportsRepo.findById('first'))?.originalDescriptionBackfilled).toBe(true);
  const upgraded = schema(db);
  await initSchema();
  await runMigrations();
  expect(schema(db)).toEqual(upgraded);
  db.exec(
    "UPDATE reports SET title = 'Updated search', description = 'Staff edit' WHERE id = 'first';"
  );
  expect(db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Updated'").all()).toEqual(
    [{ rowid: 7 }]
  );
  expect(
    db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'").all()
  ).toEqual([]);
  expect((await reportsRepo.findById('first'))?.originalDescription).toBe('Original text');

  const [name] = fs.readdirSync(directory).filter((name) => name.endsWith('.bak'));
  const backup = new Database(path.join(directory, name), { readonly: true });
  try {
    expect(
      backup
        .query("SELECT name FROM sqlite_schema WHERE name = 'idx_report_history_report_id'")
        .get()
    ).toBeNull();
    expect(
      backup.query("SELECT name FROM migrations WHERE name = '004_add_report_history.sql'").get()
    ).toBeNull();
    expect(
      backup.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'").all()
    ).toEqual(search);
    expect(backup.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  } finally {
    backup.close();
  }
  closeDatabase();
  config.dbPath = path.join(directory, 'fresh.db');
  await initDatabase();
  await initSchema();
  await runMigrations();
  getDb().exec(`CREATE VIEW report_view AS SELECT id, title FROM reports;
    CREATE VIEW history_view AS SELECT report_id, action FROM report_history;`);
  expect(schema(getDb())).toEqual(upgraded);
});

it('rolls back a failing reports rebuild and leaves a verified restorable backup', async () => {
  await initDatabase();
  const db = getDb();
  db.exec(fixture);
  db.exec(REPORTERS_SCHEMA);
  db.exec("INSERT INTO migrations (name) VALUES ('014_add_reporters.sql');");
  db.exec(`INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');
    INSERT INTO reports (rowid, id, project_id, title, description, metadata) VALUES (13, 'report', 'project', 'Searchable report', 'Original', '{}');`);
  const before = schema(db);
  const custom = path.join(directory, 'migrations');
  fs.mkdirSync(custom);
  const name = '015_rebuild_reports_for_portal.sql';
  fs.writeFileSync(
    path.join(custom, name),
    fs.readFileSync(path.join(config.migrationsDir, name), 'utf8') + '\nINVALID SQL;'
  );
  expect(() => new MigrationRunner(db, custom).run()).toThrow();
  expect(schema(db)).toEqual(before);
  expect(
    db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'").all()
  ).toEqual([{ rowid: 13 }]);
  expect(db.query('SELECT name FROM migrations WHERE name = ?').get(name)).toBeNull();
  const [backupName] = fs.readdirSync(directory).filter((name) => name.endsWith('.bak'));
  const restored = path.join(directory, 'restored.db');
  fs.copyFileSync(path.join(directory, backupName), restored);
  const backup = new Database(restored);
  try {
    expect(backup.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(backup.query('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(schema(backup)).toEqual(before);
    expect(backup.query('SELECT rowid, description FROM reports').all()).toEqual([
      { rowid: 13, description: 'Original' },
    ]);
    expect(
      backup.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'").all()
    ).toEqual([{ rowid: 13 }]);
  } finally {
    backup.close();
  }
});

it('preserves a newly submitted original description through staff edits', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  getDb().exec(
    "INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');"
  );
  const report = await reportsRepo.create({
    projectId: 'project',
    title: 'New report',
    description: 'As submitted',
    metadata: { timestamp: '2026-01-01' },
  });
  expect(report.originalDescription).toBe('As submitted');
  expect(report.originalDescriptionBackfilled).toBe(false);
  expect(report.reporterId).toBeUndefined();
  expect(report.claimableEmail).toBeUndefined();
  await reportsRepo.update(report.id, { description: 'Staff edit' });
  expect((await reportsRepo.findById(report.id))?.originalDescription).toBe('As submitted');
  const settings = await settingsRepo.getAll();
  expect(settings.portalBaseUrl).toBe('');
  expect(settings.reporterPortalLimits).toEqual(DEFAULT_REPORTER_PORTAL_LIMITS);
  const limits = { ...DEFAULT_REPORTER_PORTAL_LIMITS, uploadMbPerReporterPerDay: 500 };
  const saved = await settingsRepo.updateAll({
    portalBaseUrl: 'https://portal.example.com',
    reporterPortalLimits: limits,
  });
  expect(saved.portalBaseUrl).toBe('https://portal.example.com');
  expect(saved.reporterPortalLimits).toEqual(limits);
  expect(await settingsRepo.get('portal_base_url')).toBe('https://portal.example.com');
});

it('enforces reporter identity, token, and session constraints and deletion relationships', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  const db = getDb();
  db.exec(`INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');
    INSERT INTO users (id, email, name, password_hash) VALUES ('staff', 'staff@example.com', 'Staff', 'hash');
    INSERT INTO reporters (id, email, display_name, suspended_by_user_id, sessions_revoked_by_user_id)
      VALUES ('reporter', 'reporter@example.com', 'Reporter', 'staff', 'staff');
    INSERT INTO reports (id, project_id, source, title, metadata, reporter_id)
      VALUES ('report', 'project', 'portal', 'Portal report', '{}', 'reporter');
    INSERT INTO reporter_sessions (id, token_hash, reporter_id, expires_at, absolute_expires_at)
      VALUES ('session', 'session-hash', 'reporter', '2030-01-01', '2030-03-01');
    INSERT INTO reporter_auth_tokens (id, token_hash, email, purpose, source, report_id, expires_at)
      VALUES ('token', 'token-hash', 'reporter@example.com', 'login', 'request', 'report', '2030-01-01');
    INSERT INTO reporter_email_suppressions (email, source) VALUES ('reporter@example.com', 'unsubscribe');`);
  expect(() =>
    db.run(
      "INSERT INTO reporters (id, email, display_name) VALUES ('other', 'reporter@example.com', 'Other')"
    )
  ).toThrow();
  expect(() =>
    db.run(
      "INSERT INTO reporter_sessions (id, token_hash, reporter_id, expires_at, absolute_expires_at) VALUES ('other', 'session-hash', 'reporter', '2030-01-01', '2030-03-01')"
    )
  ).toThrow();
  expect(() => db.run("UPDATE reporter_auth_tokens SET purpose = 'update'")).toThrow();
  expect(() => db.run("UPDATE reporter_auth_tokens SET source = 'staff'")).toThrow();
  expect(() => db.run("UPDATE reporter_email_suppressions SET source = 'staff'")).toThrow();
  expect(() => db.run("UPDATE reports SET source = 'unknown'")).toThrow();
  expect(() => db.run('UPDATE reports SET original_description_backfilled = 2')).toThrow();
  db.run("DELETE FROM users WHERE id = 'staff'");
  expect(
    db.query('SELECT suspended_by_user_id, sessions_revoked_by_user_id FROM reporters').get()
  ).toEqual({ suspended_by_user_id: null, sessions_revoked_by_user_id: null });
  db.run("DELETE FROM reporters WHERE id = 'reporter'");
  expect(db.query('SELECT reporter_id FROM reports').get()).toEqual({ reporter_id: null });
  expect(db.query('SELECT * FROM reporter_sessions').all()).toEqual([]);
  expect(db.query('SELECT email FROM reporter_email_suppressions').all()).toEqual([
    { email: 'reporter@example.com' },
  ]);
  db.run("DELETE FROM reports WHERE id = 'report'");
  expect(db.query('SELECT report_id FROM reporter_auth_tokens').get()).toEqual({ report_id: null });
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('accepts ownership and moderation history with a nullable staff author', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  const db = getDb();
  db.exec(`INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');
    INSERT INTO reports (id, project_id, title, metadata) VALUES ('report', 'project', 'Report', '{}');`);
  const actions = [
    'owner_assigned',
    'owner_removed',
    'claimable_set',
    'message_hidden',
    'message_unhidden',
    'feedback_reviewed',
    'feedback_reopened',
    'feedback_promoted',
    'category_changed',
  ];
  for (const action of actions) {
    db.run('INSERT INTO report_history (id, report_id, action, user_id) VALUES (?, ?, ?, NULL)', [
      action,
      'report',
      action,
    ]);
  }
  expect(db.query('SELECT action FROM report_history ORDER BY action').all()).toEqual(
    [...actions].sort().map((action) => ({ action }))
  );
  expect(() =>
    db.run(
      "INSERT INTO report_history (id, report_id, action) VALUES ('invalid', 'report', 'invalid')"
    )
  ).toThrow();
});

it('does not accept category columns as proof of the workflow schema', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  const db = getDb();
  const name = '022_custom_workflow_fields.sql';
  db.run('DELETE FROM migrations WHERE name = ?', [name]);
  db.exec('ALTER TABLE reports RENAME COLUMN priority TO unexpected_priority');
  const before = schema(db);
  expect(() => new MigrationRunner(db, config.migrationsDir).run()).toThrow();
  expect(db.query('SELECT name FROM migrations WHERE name = ?').get(name)).toBeNull();
  expect(schema(db)).toEqual(before);
});

it('rejects an incomplete preset lock table when recording category support', async () => {
  await initDatabase();
  await initSchema();
  await runMigrations();
  const db = getDb();
  const name = '026_report_categories.sql';
  db.run('DELETE FROM migrations WHERE name = ?', [name]);
  db.exec(
    'DROP TABLE category_preset_locks; CREATE TABLE category_preset_locks (id TEXT, preset TEXT)'
  );
  expect(() => new MigrationRunner(db, config.migrationsDir).run()).toThrow('expected schema');
  expect(db.query('SELECT name FROM migrations WHERE name = ?').get(name)).toBeNull();
});

it('preserves current and original categories, rowids and search when adding ratings', async () => {
  await initDatabase();
  await initSchema();
  const db = getDb();
  db.exec(`ALTER TABLE reports ADD COLUMN category_id TEXT;
    ALTER TABLE reports ADD COLUMN original_category_id TEXT;
    ALTER TABLE reports ADD COLUMN original_category_label TEXT;
    ALTER TABLE reports ADD COLUMN original_category_preset TEXT;
    INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('project', 'Project', 'hash', 'prefix');
    INSERT INTO reports (rowid,id,project_id,title,metadata,category_id,original_category_id,original_category_label,original_category_preset)
    VALUES (37,'existing','project','Searchable','{}','new','old','Original','custom'),
           (38,'legacy','project','Uncategorized','{}',NULL,NULL,NULL,NULL);`);
  const custom = path.join(directory, 'migrations');
  fs.mkdirSync(custom);
  const name = '027_submission_lifecycle.sql';
  fs.copyFileSync(path.join(config.migrationsDir, name), path.join(custom, name));
  new MigrationRunner(db, custom).run();
  const report = await reportsRepo.findById('existing');
  expect(report).toMatchObject({
    categoryId: 'new',
    originalCategoryId: 'old',
    originalCategoryLabel: 'Original',
    originalCategoryPreset: 'custom',
    originalDestination: 'reports',
    intakeAt: report?.createdAt,
    status: 'open',
    priority: 'medium',
  });
  expect(report?.rating).toBeUndefined();
  expect(
    db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'").all()
  ).toEqual([{ rowid: 37 }]);
  expect(
    (await reportsRepo.find({ categoryId: 'uncategorized' })).data.map((row) => row.id)
  ).toEqual(['legacy']);
  expect((await reportsRepo.find({ categoryId: 'new', search: 'Searchable' })).total).toBe(1);
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('upgrades existing reports through the category and rating migrations in sequence', async () => {
  const all = config.migrationsDir;
  const previous = path.join(directory, 'previous');
  fs.mkdirSync(previous);
  for (const name of fs.readdirSync(all).filter((file) => file.endsWith('.sql') && file < '026')) {
    fs.copyFileSync(path.join(all, name), path.join(previous, name));
  }
  config.migrationsDir = previous;
  await initDatabase();
  await initSchema();
  await runMigrations();
  const old = getDb();
  old.exec(`INSERT INTO projects (id, name, api_key_hash, api_key_prefix)
    VALUES ('shop', 'Shop', 'hash', 'prefix');
    INSERT INTO reports (rowid,id,project_id,title,metadata,created_at,status,priority)
    VALUES (37,'before','shop','Searchable legacy report','{}','2026-01-03T02:00:00.000Z','open','medium');`);
  expect(
    old
      .query("SELECT name FROM pragma_table_info('reports') WHERE name IN ('category_id','rating')")
      .all()
  ).toEqual([]);
  closeDatabase();
  config.migrationsDir = all;
  await initDatabase();
  await initSchema();
  await runMigrations();
  const db = getDb();
  expect(
    db
      .query("SELECT name FROM migrations WHERE name LIKE '026_%' OR name LIKE '027_%' ORDER BY id")
      .all()
  ).toEqual([{ name: '026_report_categories.sql' }, { name: '027_submission_lifecycle.sql' }]);
  expect(
    db
      .query(
        "SELECT rowid,category_id,original_category_id,original_destination,rating,intake_at FROM actionable_reports WHERE id='before'"
      )
      .get()
  ).toEqual({
    rowid: 37,
    category_id: null,
    original_category_id: null,
    original_destination: 'reports',
    rating: null,
    intake_at: '2026-01-03T02:00:00.000Z',
  });
  expect(
    db.query("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'Searchable'").all()
  ).toEqual([{ rowid: 37 }]);
  expect((await reportsRepo.find({ categoryId: 'uncategorized' })).total).toBe(1);
  expect(db.query("SELECT reports_count FROM projects WHERE id='shop'").get()).toEqual({
    reports_count: 1,
  });
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(db.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  const snapshots = fs.readdirSync(directory).filter((name) => name.endsWith('.bak'));
  expect(snapshots).toHaveLength(1);
  const backup = new Database(path.join(directory, snapshots[0]!), { readonly: true });
  try {
    expect(backup.query("SELECT rowid FROM reports WHERE id='before'").get()).toEqual({
      rowid: 37,
    });
    expect(
      backup
        .query(
          "SELECT name FROM pragma_table_info('reports') WHERE name IN ('category_id','rating')"
        )
        .all()
    ).toEqual([]);
  } finally {
    backup.close();
  }
});
