ALTER TABLE reports ADD COLUMN invitation_id TEXT;
ALTER TABLE reports ADD COLUMN invitation_question TEXT;

CREATE TABLE IF NOT EXISTS widget_invitation_preferences (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  visitor_key TEXT NOT NULL,
  preferences TEXT NOT NULL,
  PRIMARY KEY (project_id, visitor_key)
) WITHOUT ROWID;
