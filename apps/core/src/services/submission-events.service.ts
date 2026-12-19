import { getEEHooks } from '../utils/ee-hooks.js';
import { logger } from '../utils/logger.js';
import { githubSyncService } from './integrations/github-sync.service.js';
import { syncQueueService } from './integrations/sync-queue.service.js';
import { notificationsService } from './notifications.service.js';
import { realtimeService } from './realtime.service.js';
import type { Submission, ReportSource } from '@shared/types';

export function publishSubmission(report: Submission, source: ReportSource | 'promotion'): void {
  const hint = { reportId: report.id, projectId: report.projectId };
  const failed = (error: unknown) => logger.error('Submission event delivery failed', error, hint);
  realtimeService.publish('report.updated', hint);

  if (report.status == null) {
    void getEEHooks().onFeedbackCreated?.(report).catch(failed);
    void notificationsService.notifyNewFeedback(report).catch(failed);
    return;
  }

  void getEEHooks().onReportCreated(report).catch(failed);
  if (source === 'portal') {
    realtimeService.publish('reporter_activity.changed', hint);
    void notificationsService.notifyReporterActivity(report, report.reporterId).catch(failed);
  } else {
    void notificationsService.notifyNewReport(report).catch(failed);
  }
  if (source === 'widget' || (source === 'promotion' && report.source === 'widget'))
    void notificationsService.notifyReporterSubmission(report).catch(failed);

  if (report.assignedTo) {
    void notificationsService.notifyAssignment(report, report.assignedTo).catch(failed);
    void notificationsService
      .notifyReporterAssignment(report, undefined, report.assignedTo)
      .catch(failed);
  }
  void githubSyncService
    .getAutoSyncIntegration(report.projectId)
    .then((integration) =>
      integration ? syncQueueService.enqueue(report.id, integration.id) : undefined
    )
    .catch(failed);
}
