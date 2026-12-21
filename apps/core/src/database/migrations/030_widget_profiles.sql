CREATE TABLE category_destination_locks (
  id TEXT PRIMARY KEY NOT NULL,
  destination TEXT NOT NULL CHECK (destination IN ('reports', 'feedback'))
);

CREATE TABLE widget_profiles (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0),
  config TEXT NOT NULL CHECK (
    json_valid(config)
    AND coalesce(json_type(config, '$.reports.enabled'), '') IN ('true', 'false')
    AND coalesce(json_type(config, '$.feedback.enabled'), '') IN ('true', 'false')
    AND (json_extract(config, '$.reports.enabled') OR json_extract(config, '$.feedback.enabled'))
    AND (NOT json_extract(config, '$.reports.enabled')
         OR coalesce(json_array_length(config, '$.reports.forms.categoryIds'), 0) > 0)
    AND (NOT json_extract(config, '$.feedback.enabled')
         OR coalesce(json_array_length(config, '$.feedback.forms.categoryIds'), 0) > 0)
  ),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_from_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX widget_profiles_single_default
  ON widget_profiles (is_default) WHERE is_default = 1;

ALTER TABLE projects ADD COLUMN widget_profile_id TEXT REFERENCES widget_profiles(id) ON DELETE RESTRICT;

CREATE INDEX projects_widget_profile ON projects (widget_profile_id);
