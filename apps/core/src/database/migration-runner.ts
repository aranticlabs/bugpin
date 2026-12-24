import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import {
  REPORTERS_SCHEMA,
  REPORTS_PORTAL_SCHEMA,
  REPORTS_SCHEMA,
  REPORT_HISTORY_SCHEMA,
  REPORT_PORTAL_INDEXES,
  REPORT_MESSAGES_SCHEMA,
  FILE_MESSAGE_INDEXES,
} from './portal-schema.js';
import { migrateWidgetProfiles, widgetProfilesSatisfied } from './widget-profiles-migration.js';
import { rebuildTable } from './table-rebuild.js';

// SQLite retains this formatting in sqlite_schema, so keep it stable across upgrades.
const MIGRATIONS_SCHEMA = `
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      applied_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `;

interface Migration {
  isSatisfied(db: Database): boolean;
  apply(db: Database, sql: string): void;
}

export function hasColumn(db: Database, table: string, column: string): boolean {
  return db.query('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column) !== null;
}

function hasObjects(db: Database, names: string[]): boolean {
  return names.every((name) => db.query('SELECT 1 FROM sqlite_schema WHERE name = ?').get(name));
}

function addMissingColumns(db: Database, sql: string): void {
  const statements = sql.replace(
    /ALTER TABLE (\w+) ADD COLUMN (\w+) [^;]+;/g,
    (statement, table: string, column: string) => (hasColumn(db, table, column) ? '' : statement)
  );
  if (statements.trim()) db.exec(statements);
}

function schemaMatches(db: Database, sql: string): boolean {
  return sql
    .split(';')
    .filter((statement) => statement.trim())
    .every((statement) => {
      const canonical = statement.trim().replace(' IF NOT EXISTS', '');
      const name = /^CREATE (?:TABLE|INDEX) (\w+)/.exec(canonical)?.[1];
      if (!name) throw new Error('Expected a CREATE TABLE or CREATE INDEX definition');
      return (
        db
          .query<{ sql: string }, [string]>('SELECT sql FROM sqlite_schema WHERE name = ?')
          .get(name)?.sql === canonical
      );
    });
}

const CATEGORY_COLUMNS = [
  'category_id',
  'original_category_id',
  'original_category_label',
  'original_category_preset',
];

// SQLite appends ALTER TABLE additions immediately before the closing parenthesis.
const REPORTS_CATEGORY_SCHEMA = REPORTS_SCHEMA.trim().replace(
  /\);$/,
  `, ${CATEGORY_COLUMNS.map((column) => column + ' TEXT').join(', ')});`
);

function hasCategorySchema(db: Database): boolean {
  const locks = db
    .query<{ matched: number }, []>(
      `SELECT count(*) AS matched FROM pragma_table_info('category_preset_locks')
     WHERE type = 'TEXT' AND "notnull" = 1
       AND ((name = 'id' AND pk = 1) OR (name = 'preset' AND pk = 0))`
    )
    .get();
  return (
    locks?.matched === 2 &&
    CATEGORY_COLUMNS.every((column) =>
      db
        .query(
          `SELECT 1 FROM pragma_table_info('reports')
        WHERE name = ? AND type = 'TEXT' AND "notnull" = 0 AND dflt_value IS NULL`
        )
        .get(column)
    )
  );
}

function hasWorkflowSchema(db: Database): boolean {
  return (
    schemaMatches(db, REPORTS_SCHEMA) ||
    schemaMatches(db, REPORTS_CATEGORY_SCHEMA) ||
    (hasCategorySchema(db) &&
      hasColumn(db, 'reports', 'original_destination') &&
      db
        .query<{ matched: number }, []>(
          `SELECT count(*) AS matched FROM pragma_table_xinfo('reports')
        WHERE (name = 'intake_at' AND hidden = 2)
          OR (name IN ('priority', 'status') AND type = 'TEXT' AND "notnull" = 0)`
        )
        .get()?.matched === 3)
  );
}

function copyColumns(db: Database, table: string): Record<string, string> {
  return Object.fromEntries(
    db
      .query<{ name: string }, [string]>('SELECT name FROM pragma_table_info(?)')
      .all(table)
      .map(({ name }) => [name, `"${name.replaceAll('"', '""')}"`])
  );
}

function rewriteRelativePaths(db: Database, verifyOnly: boolean): boolean {
  const candidates = db.query<{ id: string; path: string; relativePath: string }, []>(`
    WITH candidates AS (
      SELECT id, path, 'uploads/' ||
        CASE WHEN type IN ('screenshot', 'video') THEN 'screenshots' ELSE 'attachments' END ||
        '/' || report_id || '/' || filename AS relativePath
      FROM files
    )
    SELECT id, path, relativePath FROM candidates
    WHERE path NOT LIKE 's3://%' AND path NOT LIKE 'http://%' AND path NOT LIKE 'https://%'
      AND substr(path, -(length(relativePath) + 1)) = '/' || relativePath
  `);
  const update = db.query('UPDATE files SET path = ? WHERE id = ?');
  for (const row of candidates.iterate()) {
    if (
      path.isAbsolute(row.path) &&
      fs.existsSync(row.path) &&
      !fs.existsSync(path.resolve(config.dataDir, row.relativePath))
    )
      continue;
    if (verifyOnly) return false;
    update.run(row.relativePath, row.id);
  }
  return true;
}

const migrations: Record<string, Migration> = {
  '003_add_reporter_locale.sql': {
    isSatisfied: (db) => hasColumn(db, 'reports', 'reporter_locale'),
    apply: addMissingColumns,
  },
  '004_add_report_history.sql': {
    isSatisfied: (db) =>
      ['id', 'report_id', 'user_id', 'action', 'old_value', 'new_value', 'created_at'].every(
        (column) => hasColumn(db, 'report_history', column)
      ) && hasObjects(db, ['idx_report_history_report_id', 'idx_report_history_created_at']),
    apply: (db, sql) =>
      db.exec(
        sql
          .replace('CREATE TABLE report_history', 'CREATE TABLE IF NOT EXISTS report_history')
          .replaceAll('CREATE INDEX ', 'CREATE INDEX IF NOT EXISTS ')
      ),
  },
  '006_add_user_password_fields.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'users', 'must_change_password') &&
      hasColumn(db, 'users', 'password_changed_at'),
    apply: addMissingColumns,
  },
  '008_add_media_metadata.sql': {
    isSatisfied: (db) =>
      ['captured_at', 'duration_ms', 'recording_quality'].every((column) =>
        hasColumn(db, 'files', column)
      ),
    apply: addMissingColumns,
  },
  '009_add_account_access.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'users', 'api_access_enabled') &&
      hasObjects(db, ['api_tokens', 'password_reset_tokens', 'idx_password_reset_tokens_user']) &&
      db
        .query(
          `SELECT 1 FROM users JOIN api_tokens ON api_tokens.user_id = users.id
           WHERE users.api_access_enabled = 0 AND api_tokens.revoked_at IS NULL
             AND (api_tokens.expires_at IS NULL OR api_tokens.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
           LIMIT 1`
        )
        .get() === null,
    apply: addMissingColumns,
  },
  '012_add_report_board_position.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'reports', 'board_position') &&
      hasObjects(db, ['idx_reports_status_board_position']),
    apply: (db, sql) => {
      if (!hasColumn(db, 'reports', 'board_position')) db.exec(sql);
      else
        db.exec(
          'CREATE INDEX IF NOT EXISTS idx_reports_status_board_position ON reports(status, board_position)'
        );
    },
  },
  '014_add_reporters.sql': {
    isSatisfied: (db) => schemaMatches(db, REPORTERS_SCHEMA),
    apply: (db, sql) => db.exec(sql),
  },
  '015_rebuild_reports_for_portal.sql': {
    isSatisfied: (db) =>
      (schemaMatches(db, REPORTS_PORTAL_SCHEMA) || hasWorkflowSchema(db)) &&
      schemaMatches(db, REPORT_PORTAL_INDEXES),
    apply: (db, sql) => {
      if (!schemaMatches(db, REPORTS_PORTAL_SCHEMA) && !hasWorkflowSchema(db)) {
        rebuildTable(
          db,
          'reports',
          sql,
          {
            reporter_id: 'NULL',
            claimable_email: 'NULL',
            original_description: 'description',
            original_description_backfilled: '1',
            owner_seen_at: 'NULL',
            last_reporter_activity_at: 'NULL',
            reporter_activity_seen_at: 'NULL',
            ...copyColumns(db, 'reports'),
          },
          'reports_fts'
        );
      }
      db.exec(REPORT_PORTAL_INDEXES);
    },
  },
  '016_rebuild_report_history_actions.sql': {
    isSatisfied: (db) => schemaMatches(db, REPORT_HISTORY_SCHEMA),
    apply: (db, sql) => rebuildTable(db, 'report_history', sql, copyColumns(db, 'report_history')),
  },
  '017_add_report_messages.sql': {
    isSatisfied: (db) =>
      schemaMatches(db, REPORT_MESSAGES_SCHEMA) && !hasObjects(db, ['reporter_messages']),
    apply: (db, sql) => {
      db.exec(sql);
      if (hasObjects(db, ['reporter_messages'])) {
        db.exec(`
          INSERT INTO report_messages (id, report_id, author_kind, user_id, reporter_id, author_name, body, created_at)
          SELECT rm.id, rm.report_id, 'staff', u.id, NULL,
            COALESCE(u.name, 'Former team member'), rm.message, rm.sent_at
          FROM reporter_messages rm
          LEFT JOIN users u ON u.id = rm.user_id;
          DROP TABLE reporter_messages;
        `);
      }
    },
  },
  '018_add_file_message_links.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'files', 'message_id') &&
      hasColumn(db, 'files', 'uploaded_by_reporter_id') &&
      schemaMatches(db, FILE_MESSAGE_INDEXES),
    apply: addMissingColumns,
  },
  '019_add_reporter_reply_preferences.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'notification_preferences', 'notify_on_reporter_reply') &&
      hasColumn(db, 'project_notification_defaults', 'default_notify_on_reporter_reply') &&
      db.query("SELECT 1 FROM settings WHERE key = 'default_notify_on_reporter_reply'").get() !==
        null,
    apply: addMissingColumns,
  },
  '020_add_portal_operator_access.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'users', 'portal_verified_email') &&
      hasObjects(db, [
        'portal_operator_sessions',
        'portal_operator_tokens',
        'idx_portal_operator_sessions_user',
        'idx_portal_operator_sessions_expiry',
        'idx_portal_operator_tokens_user',
      ]),
    apply: addMissingColumns,
  },
  '021_store_relative_file_paths.sql': {
    isSatisfied: (db) => rewriteRelativePaths(db, true),
    apply: (db) => rewriteRelativePaths(db, false),
  },
  '022_custom_workflow_fields.sql': {
    isSatisfied: hasWorkflowSchema,
    apply: (db, sql) => {
      if (!hasWorkflowSchema(db)) {
        rebuildTable(db, 'reports', sql, copyColumns(db, 'reports'), 'reports_fts');
      }
    },
  },
  '026_report_categories.sql': {
    isSatisfied: hasCategorySchema,
    apply: addMissingColumns,
  },
  '027_submission_lifecycle.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'reports', 'rating') &&
      hasObjects(db, [
        'actionable_reports',
        'reports_preserve_submission',
        'reports_count_promotion',
      ]),
    apply: (db, sql) => {
      const end = sql.indexOf(';') + 1;
      rebuildTable(db, 'reports', sql.slice(0, end), copyColumns(db, 'reports'), 'reports_fts');
      db.exec(sql.slice(end));
    },
  },
  '028_feedback_review.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'notification_preferences', 'notify_on_new_feedback') &&
      hasColumn(db, 'project_notification_defaults', 'default_notify_on_new_feedback') &&
      !!db
        .query(
          "SELECT 1 FROM sqlite_schema WHERE name = 'report_history' AND sql LIKE '%feedback_promoted%'"
        )
        .get(),
    apply: (db, sql) => {
      const split = sql.indexOf('ALTER TABLE');
      rebuildTable(db, 'report_history', sql.slice(0, split), copyColumns(db, 'report_history'));
      addMissingColumns(db, sql.slice(split));
    },
  },
  '029_widget_invitations.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'reports', 'invitation_id') &&
      hasColumn(db, 'reports', 'invitation_question') &&
      hasObjects(db, ['widget_invitation_preferences']),
    apply: addMissingColumns,
  },
  '030_widget_profiles.sql': {
    isSatisfied: (db) =>
      hasColumn(db, 'projects', 'widget_profile_id') &&
      hasObjects(db, [
        'widget_profiles',
        'category_destination_locks',
        'widget_profiles_single_default',
        'projects_widget_profile',
      ]) &&
      widgetProfilesSatisfied(db),
    apply: migrateWidgetProfiles,
  },
  '031_status_change_details.sql': {
    isSatisfied: (db) => hasColumn(db, 'report_history', 'details'),
    apply: addMissingColumns,
  },
};

function checkIntegrity(db: Database): void {
  const rows = db.query<{ integrity_check: string }, []>('PRAGMA integrity_check').all();
  if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
    throw new Error('Database integrity check failed');
  }
}

function checkForeignKeys(db: Database): void {
  if (db.query('PRAGMA foreign_key_check').all().length > 0) {
    throw new Error('Database foreign key check failed');
  }
}

function verifyBackup(filename: string): void {
  const backup = new Database(filename, { readonly: true });
  try {
    checkIntegrity(backup);
  } finally {
    backup.close();
  }
}

export class MigrationRunner {
  private backupPath: string | undefined;
  private freshInstall: boolean | undefined;

  constructor(
    private readonly db: Database,
    private readonly directory: string
  ) {}

  private appliedNames(): Set<string> {
    if (!hasObjects(this.db, ['migrations'])) return new Set();
    return new Set(
      this.db
        .query<{ name: string }, []>('SELECT name FROM migrations')
        .all()
        .map((row) => row.name)
    );
  }

  private pendingFiles(): string[] {
    if (!fs.existsSync(this.directory)) return [];
    const applied = this.appliedNames();
    return fs
      .readdirSync(this.directory)
      .filter((file) => file.endsWith('.sql') && !applied.has(file))
      .sort();
  }

  prepare(): void {
    if (this.db.inTransaction) throw new Error('Migrations cannot run inside a transaction');
    if (this.backupPath || this.pendingFiles().length === 0) return;

    let stagingDirectory: string | undefined;
    try {
      const databasePath = path.resolve(this.db.filename);
      const parent = path.dirname(databasePath);
      // A live backup may leave its staging directory's mtime unchanged for hours.
      const abandonedBefore = Date.now() - 24 * 60 * 60 * 1000;
      for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith('.bugpin-upgrade-')) {
          const staging = path.join(parent, entry.name);
          const stats = fs.statSync(staging, { throwIfNoEntry: false });
          if (stats && stats.mtimeMs < abandonedBefore)
            fs.rmSync(staging, { recursive: true, force: true });
        }
      }
      // Bootstrap creates user tables before run(), so retain the state seen before bootstrap.
      this.freshInstall ??=
        this.db
          .query(
            "SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name != 'migrations' LIMIT 1"
          )
          .get() === null;
      if (this.freshInstall) return;

      const applied = [...this.appliedNames()].sort();
      const state = createHash('sha256').update(JSON.stringify(applied)).digest('hex');
      const prefix = `${path.basename(databasePath)}.pre-upgrade-`;
      const previous = fs
        .readdirSync(parent)
        .filter((name) => name.startsWith(prefix) && name.endsWith(`-${state}-first.bak`));
      if (previous.length > 0) {
        const retainedPath = path.join(parent, previous[0]);
        try {
          verifyBackup(retainedPath);
        } catch (error) {
          throw new Error(
            `Retained pre-upgrade snapshot failed verification: ${retainedPath}. Preserve other recovery snapshots and restore or move this file before retrying.`,
            { cause: error }
          );
        }
        // Keep the original recovery point while replacing snapshots from failed retries.
        for (const name of fs.readdirSync(parent)) {
          if (name.startsWith(prefix) && name.endsWith(`-${state}-retry.bak`)) {
            fs.unlinkSync(path.join(parent, name));
          }
        }
      }
      const space = fs.statfsSync(parent);
      const { page_count: pageCount } = this.db
        .query<{ page_count: number }, []>('PRAGMA page_count')
        .get()!;
      const { page_size: pageSize } = this.db
        .query<{ page_size: number }, []>('PRAGMA page_size')
        .get()!;
      const required = Math.ceil(
        Math.max(fs.statSync(databasePath).size, pageCount * pageSize) * 1.2
      );
      if (space.bavail * space.bsize < required) {
        throw new Error(`Insufficient disk space for database backup: ${required} bytes required`);
      }

      const version = applied.at(-1)?.split('_')[0] ?? '000';
      const timestamp = `${new Date().toISOString().replaceAll(':', '-')}-${crypto.randomUUID()}`;
      const kind = previous.length === 0 ? 'first' : 'retry';
      const backupPath = `${databasePath}.pre-upgrade-${version}-${timestamp}-${state}-${kind}.bak`;
      stagingDirectory = fs.mkdtempSync(path.join(parent, '.bugpin-upgrade-'));
      const stagingPath = path.join(stagingDirectory, 'snapshot.db');
      this.db.query('VACUUM INTO ?').run(stagingPath);
      fs.chmodSync(stagingPath, 0o600);
      verifyBackup(stagingPath);
      fs.renameSync(stagingPath, backupPath);
      this.backupPath = backupPath;
      logger.info('Verified pre-upgrade database backup', { path: backupPath });
    } catch (error) {
      logger.error('Cannot create a verified pre-upgrade database backup; startup aborted', error);
      throw error;
    } finally {
      if (stagingDirectory) fs.rmSync(stagingDirectory, { recursive: true, force: true });
    }
  }

  run(): void {
    this.prepare();
    this.db.exec(MIGRATIONS_SCHEMA);

    const pendingFiles = this.pendingFiles();
    for (const [index, file] of pendingFiles.entries()) {
      logger.info('Applying migration', { file });
      const migration = migrations[file];
      const sql = fs.readFileSync(path.join(this.directory, file), 'utf8');
      this.db.exec('PRAGMA foreign_keys = OFF');
      try {
        this.db.exec('BEGIN IMMEDIATE');
        const recorded = this.db.query('SELECT 1 FROM migrations WHERE name = ?').get(file);
        if (!recorded && !migration?.isSatisfied(this.db)) {
          if (migration) migration.apply(this.db, sql);
          else this.db.exec(sql);
        }
        if (!recorded && migration && !migration.isSatisfied(this.db)) {
          throw new Error(`Migration did not produce the expected schema: ${file}`);
        }
        checkForeignKeys(this.db);
        if (index === pendingFiles.length - 1) checkIntegrity(this.db);
        if (!recorded) this.db.run('INSERT INTO migrations (name) VALUES (?)', [file]);
        this.db.exec('COMMIT');
      } catch (error) {
        if (this.db.inTransaction) this.db.exec('ROLLBACK');
        logger.error('Migration failed; pre-upgrade backup retained', error, {
          file,
          backupPath: this.backupPath,
        });
        throw error;
      } finally {
        this.db.exec('PRAGMA foreign_keys = ON');
      }
    }

    if (pendingFiles.length > 0) {
      checkForeignKeys(this.db);
      if (this.backupPath) {
        this.rotateBackups();
        this.backupPath = undefined;
      }
      this.freshInstall = undefined;
    }
    logger.info('All migrations applied');
  }

  private rotateBackups(): void {
    const databasePath = path.resolve(this.db.filename);
    const directory = path.dirname(databasePath);
    const prefix = `${path.basename(databasePath)}.pre-upgrade-`;
    const backups = fs
      .readdirSync(directory)
      .filter((name) => name.startsWith(prefix) && name.endsWith('.bak'))
      .map((name) => ({ name, modified: fs.statSync(path.join(directory, name)).mtimeMs }))
      .sort(
        (a, b) =>
          Number(path.join(directory, b.name) === this.backupPath) -
            Number(path.join(directory, a.name) === this.backupPath) ||
          b.modified - a.modified ||
          b.name.localeCompare(a.name)
      );
    for (const backup of backups.slice(2)) fs.unlinkSync(path.join(directory, backup.name));
  }
}
