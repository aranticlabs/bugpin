// Colons are reserved for internal submission keys by the widget route.
const PENDING_SUBMISSION_PREFIX = 'pending:';

export function pendingWidgetSubmissionKey(submissionId: string): string {
  return `${PENDING_SUBMISSION_PREFIX}${submissionId}`;
}

export function completedWidgetSubmissionSql(table: 'reports' | 'r' = 'reports'): string {
  return `(${table}.submission_id IS NULL OR NOT (${pendingWidgetSubmissionSql(table)}))`;
}

export function pendingWidgetSubmissionSql(table: 'reports' | 'r' = 'reports'): string {
  return `${table}.submission_id GLOB '${PENDING_SUBMISSION_PREFIX}*'`;
}
