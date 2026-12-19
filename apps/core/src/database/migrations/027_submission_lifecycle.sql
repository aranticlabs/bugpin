CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source TEXT DEFAULT 'widget' NOT NULL CHECK(source IN ('widget', 'manual', 'portal')),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT DEFAULT 'open' CHECK(length(trim(status)) > 0),
  priority TEXT DEFAULT 'medium' CHECK(length(trim(priority)) > 0),
  annotations JSON,
  metadata JSON NOT NULL,
  reporter_email TEXT,
  reporter_name TEXT,
  assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL,
  custom_fields JSON DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')) NOT NULL,
  updated_at TEXT DEFAULT (datetime('now')) NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  closed_at TEXT,
  forwarded_to JSON DEFAULT '[]',
  github_sync_status TEXT NULL CHECK(github_sync_status IN ('pending', 'synced', 'error')),
  github_sync_error TEXT NULL,
  github_issue_number INTEGER NULL,
  github_issue_url TEXT NULL,
  github_synced_at TEXT NULL,
  reporter_locale TEXT NOT NULL DEFAULT 'en',
  submission_id TEXT,
  board_position REAL NOT NULL DEFAULT 0,
  reporter_id TEXT REFERENCES reporters(id) ON DELETE SET NULL,
  claimable_email TEXT,
  original_description TEXT,
  original_description_backfilled INTEGER NOT NULL DEFAULT 0 CHECK(original_description_backfilled IN (0, 1)),
  owner_seen_at TEXT,
  last_reporter_activity_at TEXT,
  reporter_activity_seen_at TEXT,
  category_id TEXT,
  original_category_id TEXT,
  original_category_label TEXT,
  original_category_preset TEXT,
  original_title TEXT,
  rating INTEGER CHECK(rating IS NULL OR (typeof(rating) = 'integer' AND rating BETWEEN 1 AND 5)),
  original_destination TEXT NOT NULL DEFAULT 'reports' CHECK(original_destination IN ('reports', 'feedback')),
  reviewed_at TEXT,
  reviewed_by TEXT,
  promoted_at TEXT,
  promoted_by TEXT,
  intake_at TEXT GENERATED ALWAYS AS (CASE WHEN original_destination = 'reports' THEN created_at ELSE promoted_at END) VIRTUAL,
  CHECK((promoted_at IS NULL AND promoted_by IS NULL) OR
        (original_destination = 'feedback' AND promoted_at IS NOT NULL AND promoted_by IS NOT NULL)),
  CHECK((intake_at IS NOT NULL AND status IS NOT NULL AND priority IS NOT NULL) OR
        (intake_at IS NULL AND status IS NULL AND assigned_to IS NULL AND resolved_at IS NULL
          AND closed_at IS NULL AND github_sync_status IS NULL AND github_issue_number IS NULL))
);

CREATE VIEW actionable_reports AS SELECT rowid AS rowid, * FROM reports WHERE intake_at IS NOT NULL;
CREATE INDEX idx_reports_intake ON reports(intake_at DESC) WHERE intake_at IS NOT NULL;
CREATE INDEX idx_reports_project_intake ON reports(project_id, intake_at DESC) WHERE intake_at IS NOT NULL;

CREATE TRIGGER reports_preserve_submission BEFORE UPDATE ON reports
WHEN NEW.rating IS NOT OLD.rating OR NEW.original_destination IS NOT OLD.original_destination
  OR NEW.original_title IS NOT OLD.original_title
  OR NEW.original_category_id IS NOT OLD.original_category_id
  OR NEW.original_category_label IS NOT OLD.original_category_label
  OR NEW.original_category_preset IS NOT OLD.original_category_preset
  OR (OLD.promoted_at IS NOT NULL AND
    (NEW.promoted_at IS NOT OLD.promoted_at OR NEW.promoted_by IS NOT OLD.promoted_by))
BEGIN
  SELECT RAISE(ABORT, 'Cannot change submission or promotion details');
END;

DROP TRIGGER IF EXISTS reports_count_insert;
DROP TRIGGER IF EXISTS reports_count_delete;
CREATE TRIGGER reports_count_insert AFTER INSERT ON reports WHEN NEW.intake_at IS NOT NULL BEGIN
  UPDATE projects SET reports_count = reports_count + 1 WHERE id = NEW.project_id;
END;
CREATE TRIGGER reports_count_delete AFTER DELETE ON reports WHEN OLD.intake_at IS NOT NULL BEGIN
  UPDATE projects SET reports_count = reports_count - 1 WHERE id = OLD.project_id;
END;
CREATE TRIGGER reports_count_promotion AFTER UPDATE OF promoted_at ON reports
WHEN OLD.intake_at IS NULL AND NEW.intake_at IS NOT NULL BEGIN
  UPDATE projects SET reports_count = reports_count + 1 WHERE id = NEW.project_id;
END;
