CREATE INDEX IF NOT EXISTS idx_reports_status_intake
  ON reports(status, intake_at DESC) WHERE intake_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reports_project_status_intake
  ON reports(project_id, status, intake_at DESC) WHERE intake_at IS NOT NULL;
