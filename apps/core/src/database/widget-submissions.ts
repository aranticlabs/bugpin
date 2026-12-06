// Colons are reserved for internal submission keys by the widget route.
const PENDING_SUBMISSION_PREFIX = 'pending:';

export function pendingWidgetSubmissionKey(submissionId: string): string {
  return `${PENDING_SUBMISSION_PREFIX}${submissionId}`;
}

export function completedWidgetSubmissionSql(table: 'reports' | 'r' = 'reports'): string {
  const column = `${table}.submission_id`;
  return `(${column} IS NULL OR ${column} NOT GLOB '${PENDING_SUBMISSION_PREFIX}*')`;
}
