import { getDb, runMigrations } from '../../src/database/database';
import { hasColumn } from '../../src/database/migration-runner';
import { REPORTS_SCHEMA } from '../../src/database/portal-schema';
import { rebuildTable } from '../../src/database/table-rebuild';

export async function prepareFeedbackDatabase() {
  await runMigrations();
  const db = getDb();
  if (!hasColumn(db, 'reports', 'original_destination')) {
    const schema = REPORTS_SCHEMA.replace("DEFAULT 'open' NOT NULL", "DEFAULT 'open'").replace(
      /\);\s*$/,
      ", original_destination TEXT DEFAULT 'reports', reviewed_at TEXT, reviewed_by TEXT, promoted_at TEXT, rating INTEGER);"
    );
    db.exec('PRAGMA foreign_keys = OFF; BEGIN');
    rebuildTable(db, 'reports', schema, { id: 'id' }, 'reports_fts');
    db.exec('COMMIT; PRAGMA foreign_keys = ON');
  }
}
