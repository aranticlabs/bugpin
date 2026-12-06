import { reportsRepo } from '../database/repositories/reports.repo.js';
import { filesRepo } from '../database/repositories/files.repo.js';
import { settingsRepo } from '../database/repositories/settings.repo.js';
import { deleteReportFiles, withReportDeletionFence } from '../storage/files.js';
import { logger } from '../utils/logger.js';
import { reporterOwnershipRepo } from '../database/repositories/reporter-ownership.repo.js';
import { realtimeService } from './realtime.service.js';
import { reportersService } from './reporters.service.js';

let cleanupInterval: ReturnType<typeof setInterval> | null = null;
let initialCleanupTimeout: ReturnType<typeof setTimeout> | null = null;
const ABANDONED_SUBMISSION_AGE_DAYS = 1;

async function runScheduledCleanup(): Promise<void> {
  await cleanupOldReports();
  const result = await reportersService.cleanup();
  if (!result.success) throw new Error(result.error);
  logger.info('Reporter cleanup completed', result.value);
}

/**
 * Delete expired reports, or only abandoned widget submissions when retention is disabled.
 */
async function cleanupOldReports(): Promise<{ deleted: number; errors: number }> {
  const settings = await settingsRepo.getAll();
  const retentionDays = settings.retentionDays;

  const pendingOnly = retentionDays === 0;
  const ageDays = pendingOnly ? ABANDONED_SUBMISSION_AGE_DAYS : retentionDays;
  logger.info('Starting data retention cleanup', { ageDays, pendingOnly });
  const oldReportIds = await reportsRepo.findIdsOlderThan(ageDays, { pendingOnly });

  if (oldReportIds.length === 0) {
    logger.info('No reports to clean up');
    return { deleted: 0, errors: 0 };
  }

  logger.info(`Found ${oldReportIds.length} reports older than ${ageDays} days`);

  const result = await deleteReportsByIds(oldReportIds);

  logger.info('Data retention cleanup completed', { ...result, total: oldReportIds.length });

  return result;
}

async function deleteReportsByIds(
  reportIds: string[]
): Promise<{ deleted: number; errors: number }> {
  let deleted = 0;
  let errors = 0;
  const owners = new Set<string>();

  for (const reportId of reportIds) {
    try {
      await withReportDeletionFence(reportId, async () => {
        await deleteReportFiles(reportId);
        await filesRepo.deleteByReportId(reportId);

        const owner = reporterOwnershipRepo.findByReportId(reportId);
        if (await reportsRepo.delete(reportId)) {
          if (owner?.reporterId) owners.add(owner.reporterId);
          deleted++;
          logger.debug('Deleted report', { reportId });
        } else {
          errors++;
          logger.warn('Failed to delete report', { reportId });
        }
      });
    } catch (error) {
      errors++;
      logger.error('Error deleting report', error, { reportId });
    }
  }

  for (const reporterId of owners) realtimeService.invalidatePortalAccess({ reporterId });
  return { deleted, errors };
}

/**
 * Immediately delete every report together with its stored files
 */
async function deleteAllReports(): Promise<{ deleted: number; errors: number }> {
  const reportIds = await reportsRepo.findAllIds();
  logger.warn('Deleting all reports', { total: reportIds.length });

  const result = await deleteReportsByIds(reportIds);

  logger.warn('Delete all reports completed', { ...result, total: reportIds.length });

  return result;
}

/**
 * Start the cleanup scheduler
 * Runs cleanup daily at startup and then every 24 hours
 */
function startCleanupScheduler(): void {
  if (cleanupInterval) {
    logger.warn('Cleanup scheduler already running');
    return;
  }

  // Run cleanup on startup (with a small delay to let the server initialize)
  initialCleanupTimeout = setTimeout(() => {
    initialCleanupTimeout = null;
    runScheduledCleanup().catch((error) => {
      logger.error('Scheduled cleanup failed', error);
    });
  }, 5000);

  // Run cleanup every 24 hours
  const oneDayMs = 24 * 60 * 60 * 1000;
  cleanupInterval = setInterval(() => {
    runScheduledCleanup().catch((error) => {
      logger.error('Scheduled cleanup failed', error);
    });
  }, oneDayMs);

  logger.info('Data retention cleanup scheduler started (runs every 24 hours)');
}

/**
 * Stop the cleanup scheduler
 */
function stopCleanupScheduler(): void {
  if (initialCleanupTimeout) {
    clearTimeout(initialCleanupTimeout);
    initialCleanupTimeout = null;
  }
  if (cleanupInterval) {
    clearInterval(cleanupInterval);
    cleanupInterval = null;
    logger.info('Data retention cleanup scheduler stopped');
  }
}

export const cleanupService = {
  cleanupOldReports,
  deleteAllReports,
  startCleanupScheduler,
  stopCleanupScheduler,
};
