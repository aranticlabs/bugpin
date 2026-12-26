import { Database } from 'bun:sqlite';
import * as fs from 'fs';
import * as path from 'path';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { hasColumn, MigrationRunner } from './migration-runner.js';
import {
  REPORTERS_SCHEMA,
  PORTAL_OPERATOR_SCHEMA,
  REPORTS_SCHEMA,
  REPORT_HISTORY_SCHEMA,
  REPORT_PORTAL_INDEXES,
  REPORT_MESSAGES_SCHEMA,
  FILE_MESSAGE_SCHEMA,
  FILE_MESSAGE_INDEXES,
} from './portal-schema.js';

let db: Database | null = null;
let migrationRunner: MigrationRunner | null = null;

export function getDb(): Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return db;
}

/**
 * Initialize the database connection
 * Creates the data directory and database file if they don't exist
 */
export async function initDatabase(): Promise<void> {
  // Create data directories
  const dataDir = path.dirname(config.dbPath);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
    logger.info('Created data directory', { path: dataDir });
  }

  // Create uploads directories
  for (const dir of [
    config.screenshotsDir,
    config.attachmentsDir,
    config.brandingDir,
    config.avatarsDir,
  ]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      logger.info('Created uploads directory', { path: dir });
    }
  }

  // Initialize SQLite database
  db = new Database(config.dbPath);

  // Set pragmas for optimal performance
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    PRAGMA cache_size = -64000;
    PRAGMA foreign_keys = ON;
    PRAGMA temp_store = MEMORY;
  `);

  migrationRunner = new MigrationRunner(db, config.migrationsDir);
  logger.info('Database initialized', { path: config.dbPath });
}

/**
 * Refuses a database that records migrations this build does not ship. Such a database was
 * changed by a newer BugPin version, and its schema can no longer be read or written safely
 * by this one. Development continues with a warning so branches can share a data directory.
 */
function assertNoUnknownMigrations(database: Database): void {
  const migrationsDir = config.migrationsDir;
  if (!fs.existsSync(migrationsDir)) return;

  const hasMigrationsTable = database
    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'migrations'")
    .get();
  if (!hasMigrationsTable) return;

  const known = new Set(fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')));
  const unknown = (
    database.query('SELECT name FROM migrations ORDER BY id').all() as { name: string }[]
  )
    .map(({ name }) => name)
    .filter((name) => !known.has(name));
  if (unknown.length === 0) return;

  const dataDir = path.dirname(config.dbPath);
  const snapshotPrefix = `${path.basename(config.dbPath)}.pre-upgrade-`;
  const snapshots = fs
    .readdirSync(dataDir)
    .filter((name) => name.startsWith(snapshotPrefix) && name.endsWith('.bak'))
    .map((name) => path.join(dataDir, name));

  const message =
    `This database was changed by a newer BugPin version and cannot be used with BugPin ${config.version}. ` +
    `Migrations unknown to this version: ${unknown.join(', ')}. ` +
    'Start the newer version again, or stop BugPin and restore the database backup taken before the upgrade.' +
    (snapshots.length > 0 ? ` Pre-upgrade snapshots found: ${snapshots.join(', ')}.` : '');

  if (config.isDev) {
    logger.warn(message);
    return;
  }
  throw new Error(message);
}

/**
 * Initialize database schema
 * Creates all tables if they don't exist
 */
export async function initSchema(): Promise<void> {
  if (!db) {
    throw new Error('Database not initialized');
  }

  // Checked before the bootstrap below touches the schema.
  assertNoUnknownMigrations(db);
  migrationRunner!.prepare();
  logger.info('Initializing database schema');

  // Projects table
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      api_key_hash TEXT UNIQUE NOT NULL,
      api_key_prefix TEXT NOT NULL,
      api_key TEXT NOT NULL DEFAULT '',
      settings JSON DEFAULT '{}',
      reports_count INTEGER DEFAULT 0 NOT NULL,
      is_active INTEGER DEFAULT 1 NOT NULL CHECK(is_active IN (0, 1)),
      position INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      updated_at TEXT DEFAULT (datetime('now')) NOT NULL,
      deleted_at TEXT
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_projects_api_key_hash ON projects(api_key_hash) WHERE deleted_at IS NULL`
  );
  db.exec(`CREATE INDEX IF NOT EXISTS idx_projects_created_at ON projects(created_at DESC)`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_projects_is_active ON projects(is_active) WHERE deleted_at IS NULL`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_projects_position ON projects(position ASC) WHERE deleted_at IS NULL`
  );

  // Add api_key column to existing databases (stores full key for display in admin)
  if (!hasColumn(db, 'projects', 'api_key')) {
    db.exec(`ALTER TABLE projects ADD COLUMN api_key TEXT NOT NULL DEFAULT ''`);
  }

  // Users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      avatar_url TEXT,
      role TEXT NOT NULL DEFAULT 'viewer' CHECK(role IN ('admin', 'editor', 'viewer')),
      is_active INTEGER DEFAULT 1 NOT NULL CHECK(is_active IN (0, 1)),
      must_change_password INTEGER DEFAULT 0 NOT NULL CHECK(must_change_password IN (0, 1)),
      api_access_enabled INTEGER DEFAULT 0 NOT NULL CHECK(api_access_enabled IN (0, 1)),
      password_changed_at TEXT,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      updated_at TEXT DEFAULT (datetime('now')) NOT NULL,
      last_login_at TEXT,
      invitation_token TEXT UNIQUE,
      invitation_token_expires_at TEXT,
      invitation_sent_at TEXT,
      invitation_accepted_at TEXT
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_users_invitation_token ON users(invitation_token) WHERE invitation_token IS NOT NULL`
  );

  // Sessions table
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      expires_at TEXT NOT NULL,
      last_activity_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id)`
  );
  db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)`);

  // Two-factor authentication: authenticator apps, recovery codes and passkeys
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_totp (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret_encrypted TEXT NOT NULL,
      confirmed_at TEXT,
      last_used_step INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_recovery_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_user_recovery_codes_user ON user_recovery_codes(user_id);

    CREATE TABLE IF NOT EXISTS user_passkeys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL UNIQUE,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports TEXT,
      device_type TEXT,
      backed_up INTEGER NOT NULL DEFAULT 0 CHECK(backed_up IN (0, 1)),
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_used_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_user_passkeys_user ON user_passkeys(user_id);
  `);

  db.exec(REPORTERS_SCHEMA);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reporters_created_id ON reporters(created_at, id)`);
  db.exec(PORTAL_OPERATOR_SCHEMA);
  db.exec(REPORTS_SCHEMA);
  // Report deletion must find linked tokens for ON DELETE SET NULL.
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_reporter_auth_tokens_report
     ON reporter_auth_tokens(report_id) WHERE report_id IS NOT NULL`
  );

  // Add source column to existing databases before creating indexes that depend on it.
  if (!hasColumn(db, 'reports', 'source')) {
    db.exec(`ALTER TABLE reports ADD COLUMN source TEXT NOT NULL DEFAULT 'widget'`);
  }

  if (!hasColumn(db, 'reports', 'reporter_locale')) {
    db.exec(`ALTER TABLE reports ADD COLUMN reporter_locale TEXT NOT NULL DEFAULT 'en'`);
  }

  if (!hasColumn(db, 'reports', 'submission_id')) {
    db.exec(`ALTER TABLE reports ADD COLUMN submission_id TEXT`);
  }

  if (hasColumn(db, 'reports', 'reporter_id')) db.exec(REPORT_PORTAL_INDEXES);
  if (hasColumn(db, 'reports', 'board_position')) {
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_reports_status_board_position ON reports(status, board_position)'
    );
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reports_priority ON reports(priority)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reports_source ON reports(source)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reports_created_at ON reports(created_at DESC)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reports_assigned_to ON reports(assigned_to)`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_reports_resolved_by ON reports(resolved_by, resolved_at)`
  );
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reports_project_status ON reports(project_id, status)`);
  // The full project/status index also covers project-only lookups, including feedback.
  // Reuse the redundant index's pages. Put priority before status so the stats index
  // doesn't compete with the dashboard's project/status lookups.
  transaction(() => {
    const database = getDb();
    database.exec('DROP INDEX IF EXISTS idx_reports_project');
    database.exec(
      `CREATE INDEX IF NOT EXISTS idx_reports_project_priority_status
       ON reports(project_id, priority, status) WHERE status IS NOT NULL`
    );
  });
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_reports_project_created ON reports(project_id, created_at DESC)`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_reports_github_sync_status ON reports(github_sync_status) WHERE github_sync_status IS NOT NULL`
  );
  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_project_submission ON reports(project_id, submission_id) WHERE submission_id IS NOT NULL`
  );
  // dashboardRepo.listTimeline names both completion indexes explicitly via INDEXED BY.
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_reports_resolved_at ON reports(resolved_at) WHERE resolved_at IS NOT NULL`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_reports_closed_at ON reports(closed_at) WHERE closed_at IS NOT NULL`
  );

  db.exec(REPORT_HISTORY_SCHEMA);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_report_history_report_id ON report_history(report_id)`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_report_history_created_at ON report_history(report_id, created_at DESC)`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_report_history_recent ON report_history(created_at DESC)`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_report_history_user_action ON report_history(user_id, action)`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_report_history_report_action ON report_history(report_id, action, created_at)`
  );

  db.exec(REPORT_MESSAGES_SCHEMA);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_report_messages_reporter ON report_messages(reporter_id) WHERE reporter_id IS NOT NULL`
  );

  // Files table
  const filesExist = hasColumn(db, 'files', 'id');
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('screenshot', 'video', 'attachment')),
      filename TEXT NOT NULL,
      path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `);
  // New installations add later columns through their migrations, so the column order matches
  // an upgraded database.
  if (!filesExist) {
    db.exec(fs.readFileSync(path.join(config.migrationsDir, '008_add_media_metadata.sql'), 'utf8'));
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_files_report ON files(report_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_files_type ON files(type)`);
  if (!filesExist) db.exec(FILE_MESSAGE_SCHEMA);
  if (hasColumn(db, 'files', 'message_id') && hasColumn(db, 'files', 'uploaded_by_reporter_id')) {
    db.exec(FILE_MESSAGE_INDEXES);
  }

  // Webhooks table
  db.exec(`
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      secret TEXT,
      events JSON DEFAULT '["report.created"]' NOT NULL,
      is_active INTEGER DEFAULT 1 NOT NULL CHECK(is_active IN (0, 1)),
      last_triggered_at TEXT,
      last_status_code INTEGER,
      failure_count INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      updated_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_webhooks_project ON webhooks(project_id)`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_webhooks_active ON webhooks(is_active) WHERE is_active = 1`
  );

  // Integrations table
  db.exec(`
    CREATE TABLE IF NOT EXISTS integrations (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('github', 'jira', 'slack', 'linear', 'webhook')),
      name TEXT NOT NULL,
      config JSON NOT NULL,
      is_active INTEGER DEFAULT 1 NOT NULL CHECK(is_active IN (0, 1)),
      last_used_at TEXT,
      usage_count INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      updated_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_integrations_project ON integrations(project_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_integrations_type ON integrations(type)`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_integrations_project_type ON integrations(project_id, type)`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_integrations_active ON integrations(is_active) WHERE is_active = 1`
  );

  // Notification preferences table
  db.exec(`
    CREATE TABLE IF NOT EXISTS notification_preferences (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      notify_on_new_report INTEGER DEFAULT 1 NOT NULL,
      notify_on_status_change INTEGER DEFAULT 1 NOT NULL,
      notify_on_priority_change INTEGER DEFAULT 1 NOT NULL,
      notify_on_assignment INTEGER DEFAULT 1 NOT NULL,
      notify_on_deletion INTEGER DEFAULT 1 NOT NULL,
      email_enabled INTEGER DEFAULT 1 NOT NULL,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      updated_at TEXT DEFAULT (datetime('now')) NOT NULL,
      UNIQUE(user_id, project_id)
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_notification_preferences_user ON notification_preferences(user_id)`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_notification_preferences_project ON notification_preferences(project_id)`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_notification_preferences_enabled ON notification_preferences(email_enabled) WHERE email_enabled = 1`
  );

  // Add notify_on_deletion column to existing databases
  if (!hasColumn(db, 'notification_preferences', 'notify_on_deletion')) {
    db.exec(
      `ALTER TABLE notification_preferences ADD COLUMN notify_on_deletion INTEGER DEFAULT 1 NOT NULL`
    );
  }

  // Project notification defaults table
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_notification_defaults (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      default_notify_on_new_report INTEGER DEFAULT 1 NOT NULL,
      default_notify_on_status_change INTEGER DEFAULT 1 NOT NULL,
      default_notify_on_priority_change INTEGER DEFAULT 1 NOT NULL,
      default_notify_on_assignment INTEGER DEFAULT 1 NOT NULL,
      default_notify_on_deletion INTEGER DEFAULT 1 NOT NULL,
      default_email_enabled INTEGER DEFAULT 1 NOT NULL,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      updated_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `);

  // Add default_notify_on_deletion column to existing databases
  if (!hasColumn(db, 'project_notification_defaults', 'default_notify_on_deletion')) {
    db.exec(
      `ALTER TABLE project_notification_defaults ADD COLUMN default_notify_on_deletion INTEGER DEFAULT 1 NOT NULL`
    );
  }

  if (!hasColumn(db, 'notification_preferences', 'notify_on_reporter_reply'))
    db.exec(
      'ALTER TABLE notification_preferences ADD COLUMN notify_on_reporter_reply INTEGER NOT NULL DEFAULT 1'
    );
  if (!hasColumn(db, 'project_notification_defaults', 'default_notify_on_reporter_reply'))
    db.exec(
      'ALTER TABLE project_notification_defaults ADD COLUMN default_notify_on_reporter_reply INTEGER NOT NULL DEFAULT 1'
    );
  if (!hasColumn(db, 'notification_preferences', 'notify_on_new_feedback'))
    db.exec(
      'ALTER TABLE notification_preferences ADD COLUMN notify_on_new_feedback INTEGER NOT NULL DEFAULT 0'
    );
  if (!hasColumn(db, 'project_notification_defaults', 'default_notify_on_new_feedback'))
    db.exec(
      'ALTER TABLE project_notification_defaults ADD COLUMN default_notify_on_new_feedback INTEGER NOT NULL DEFAULT 0'
    );

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_pinned_projects (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      PRIMARY KEY (user_id, project_id)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_recent_reports (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
      viewed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, report_id)
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_user_recent_reports_viewed ON user_recent_reports(user_id, viewed_at DESC)`
  );

  // API Tokens table (for programmatic API access - Enterprise feature)
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      token_prefix TEXT NOT NULL,
      scopes JSON DEFAULT '["read"]' NOT NULL,
      last_used_at TEXT,
      expires_at TEXT,
      created_at TEXT DEFAULT (datetime('now')) NOT NULL,
      revoked_at TEXT
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id)`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash) WHERE revoked_at IS NULL`
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_api_tokens_expires ON api_tokens(expires_at) WHERE revoked_at IS NULL`
  );

  // Settings table
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value JSON NOT NULL,
      updated_at TEXT DEFAULT (datetime('now')) NOT NULL
    )
  `);
  db.exec(`
    INSERT OR IGNORE INTO settings (key, value) VALUES
      ('default_notify_on_reporter_reply', 'true'),
      ('app_name', '"BugPin"'),
      ('app_url', '""'),
      ('smtp_enabled', 'false'),
      ('smtp_config', '{}'),
      ('retention_days', '90'),
      ('max_screenshot_size_mb', '10'),
      ('rate_limit_per_minute', '10'),
      ('update_check_enabled', 'true')
  `);

  // Initialize full-text search
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS reports_fts USING fts5(
      title,
      description,
      content='reports',
      content_rowid='rowid'
    );

    -- Triggers to keep FTS in sync
    CREATE TRIGGER IF NOT EXISTS reports_ai AFTER INSERT ON reports BEGIN
      INSERT INTO reports_fts(rowid, title, description)
      VALUES (NEW.rowid, NEW.title, NEW.description);
    END;

    CREATE TRIGGER IF NOT EXISTS reports_ad AFTER DELETE ON reports BEGIN
      INSERT INTO reports_fts(reports_fts, rowid, title, description)
      VALUES('delete', OLD.rowid, OLD.title, OLD.description);
    END;

    CREATE TRIGGER IF NOT EXISTS reports_au AFTER UPDATE OF title, description ON reports BEGIN
      INSERT INTO reports_fts(reports_fts, rowid, title, description)
      VALUES('delete', OLD.rowid, OLD.title, OLD.description);
      INSERT INTO reports_fts(rowid, title, description)
      VALUES (NEW.rowid, NEW.title, NEW.description);
    END;

    -- Triggers to maintain reports_count in projects table
    CREATE TRIGGER IF NOT EXISTS reports_count_insert AFTER INSERT ON reports BEGIN
      UPDATE projects SET reports_count = reports_count + 1 WHERE id = NEW.project_id;
    END;

    CREATE TRIGGER IF NOT EXISTS reports_count_delete AFTER DELETE ON reports BEGIN
      UPDATE projects SET reports_count = reports_count - 1 WHERE id = OLD.project_id;
    END;
  `);

  logger.info('Database schema initialized');
}

export async function runMigrations(): Promise<void> {
  if (!migrationRunner) {
    throw new Error('Database not initialized');
  }
  assertNoUnknownMigrations(getDb());
  migrationRunner.run();
}

/**
 * Close the database connection
 */
export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    migrationRunner = null;
    logger.info('Database connection closed');
  }
}

/**
 * Run a transaction
 * Automatically rolls back on error
 */
export function transaction<T>(fn: () => T): T {
  const database = getDb();
  database.exec('BEGIN TRANSACTION');

  try {
    const result = fn();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
