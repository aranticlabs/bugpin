ALTER TABLE reports ADD COLUMN category_id TEXT;
ALTER TABLE reports ADD COLUMN original_category_id TEXT;
ALTER TABLE reports ADD COLUMN original_category_label TEXT;
ALTER TABLE reports ADD COLUMN original_category_preset TEXT;

-- Preset locks outlive the reports that established them.
CREATE TABLE IF NOT EXISTS category_preset_locks (
  id TEXT PRIMARY KEY NOT NULL,
  preset TEXT NOT NULL
);
