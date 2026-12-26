import { upgradeInvitationAttribution } from '@shared/widget-invitations';
import { openDB, DBSchema, IDBPDatabase } from 'idb';
import {
  buildSubmitFormData,
  sanitizeSubmission,
  createSubmissionId,
  type SubmitFormDataInput,
} from '../api/submit-form.js';
import { WIDGET_API_PATH, fetchWidgetConfig } from '../api/config-url.js';

const DB_NAME = 'bugpin-reports';
const DB_VERSION = 2; // Bump version for schema change
const STORE_NAME = 'pending-reports';
const SYNC_LOCK_NAME = 'bugpin-report-sync';

// Retry configuration
const MAX_RETRIES = 5;
const INITIAL_RETRY_DELAY = 5000; // 5 seconds
const MAX_RETRY_DELAY = 300000; // 5 minutes
const BACKOFF_MULTIPLIER = 2;

export interface PendingReport extends SubmitFormDataInput {
  id: string;
  submissionId: string;
  apiKey: string;
  serverUrl: string;
  ownerEmail?: string;
  profiled?: boolean;
  recoverUntil?: number;
  createdAt: string;
  retryCount: number;
  lastRetryAt?: string;
  error?: string;
}

class BufferedSubmissionError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'BufferedSubmissionError';
  }
}

interface ReportBufferDB extends DBSchema {
  'pending-reports': {
    key: string;
    value: PendingReport;
    indexes: {
      'by-created': string;
    };
  };
}

let db: IDBPDatabase<ReportBufferDB> | null = null;
let syncInterval: ReturnType<typeof setInterval> | null = null;
let syncInFlight = false;

interface SyncResult {
  synced: number;
  failed: number;
}

/**
 * Initialize the IndexedDB database
 */
async function initDB(): Promise<IDBPDatabase<ReportBufferDB>> {
  if (db) return db;

  try {
    db = await openDB<ReportBufferDB>(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by-created', 'createdAt');
        }
      },
    });
    return db;
  } catch (error) {
    console.error('[BugPin] Failed to initialize IndexedDB:', error);
    throw error;
  }
}

/**
 * Generate a unique ID for pending reports
 */
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

/**
 * Check if we're online
 */
function isOnline(): boolean {
  return navigator.onLine !== false;
}

/**
 * Calculate next retry delay with exponential backoff
 */
function getRetryDelay(retryCount: number): number {
  const delay = INITIAL_RETRY_DELAY * Math.pow(BACKOFF_MULTIPLIER, retryCount);
  return Math.min(delay, MAX_RETRY_DELAY);
}

/**
 * Add a report to the buffer (for offline storage)
 */
export async function bufferReport(
  report: Omit<PendingReport, 'id' | 'createdAt' | 'retryCount'>
): Promise<string> {
  const pendingReport: PendingReport = {
    ...report,
    id: report.submissionId
      ? JSON.stringify([report.serverUrl, report.apiKey, report.submissionId])
      : generateId(),
    createdAt: new Date().toISOString(),
    retryCount: 0,
  };

  await saveRecovery(pendingReport);

  // Try to sync if we're online
  if (isOnline()) {
    // Don't await - let it happen in background
    syncPendingReports().catch(console.error);
  }

  return pendingReport.id;
}

function preparePendingReport(report: PendingReport): PendingReport {
  upgradeInvitationAttribution(report);
  return sanitizeSubmission(report, report.recoverUntil !== undefined);
}

/**
 * Get all pending reports
 */
export async function getPendingReports(): Promise<PendingReport[]> {
  try {
    const database = await initDB();
    const reports = await database.getAllFromIndex(STORE_NAME, 'by-created');
    return reports.map(preparePendingReport);
  } catch {
    return [];
  }
}

export async function nextRecovery(
  apiKey: string,
  serverUrl: string,
  ownerEmail?: string,
  purpose?: PendingReport['expectedDestination']
): Promise<PendingReport | undefined> {
  const owner = ownerEmail?.trim().toLowerCase() || undefined;
  const inScope = (report: PendingReport): report is PendingReport & { recoverUntil: number } =>
    report.recoverUntil !== undefined && report.apiKey === apiKey && report.serverUrl === serverUrl;
  const matches = (report: PendingReport) =>
    (!purpose || report.expectedDestination === purpose) && report.ownerEmail === owner;

  try {
    const database = await initDB();
    const tx = database.transaction(STORE_NAME);
    const read = async () => {
      const index = tx.store.index('by-created');
      const [first] = await index.getAll(undefined, 1);
      if (!first) return {};
      if (inScope(first) && matches(first) && Date.now() < first.recoverUntil)
        return { match: preparePendingReport(first) };

      // Bulk-read misses in the same snapshot. Skip cloning the first report's media
      // again unless a timestamp tie requires the index's primary-key ordering.
      if (first.media?.length && (await index.getAllKeys(first.createdAt, 2)).length === 1) {
        const rest = await index.getAll(IDBKeyRange.lowerBound(first.createdAt, true));
        return { reports: [first, ...rest] };
      }
      return { reports: await index.getAll() };
    };
    const [{ match, reports }] = await Promise.all([read(), tx.done]);
    if (!reports) return match;

    for (const report of reports.map(preparePendingReport)) {
      if (!inScope(report)) continue;
      if (Date.now() >= report.recoverUntil) {
        await removeBufferedReport(report.id);
        continue;
      }
      if (matches(report)) return report;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Get count of pending reports
 */
export async function getPendingCount(): Promise<number> {
  try {
    const database = await initDB();
    return await database.count(STORE_NAME);
  } catch {
    return 0;
  }
}

/**
 * Remove a report from the buffer
 */
export async function removeBufferedReport(id: string): Promise<void> {
  try {
    const database = await initDB();
    await database.delete(STORE_NAME, id);
  } catch (error) {
    console.error('[BugPin] Failed to remove buffered report:', error);
  }
}

/**
 * Update a buffered report (e.g., after a failed retry)
 */
export async function saveRecovery(report: PendingReport): Promise<void> {
  const database = await initDB();
  await database.put(STORE_NAME, sanitizeSubmission(report, report.recoverUntil !== undefined));
}

async function updateBufferedReport(report: PendingReport): Promise<void> {
  try {
    await saveRecovery(report);
  } catch (error) {
    console.error('[BugPin] Failed to update buffered report:', error);
  }
}

/**
 * Submit a single report to the server
 */
async function submitReport(
  report: PendingReport,
  configs: Map<string, ReturnType<typeof fetchWidgetConfig>>
): Promise<boolean> {
  try {
    if (report.profiled || (report.categoryId && report.expectedDestination === 'reports')) {
      const key = JSON.stringify([report.serverUrl, report.apiKey]);
      if (!configs.has(key)) configs.set(key, fetchWidgetConfig(report.apiKey, report.serverUrl));
      const current = await configs.get(key)!;
      const destination = report.expectedDestination;
      const categories = current.profile
        ? destination && current.profile[destination]?.categories
        : current.categories;
      const form = categories?.find(
        (c) =>
          c.id === report.categoryId && c.destination === destination && c.public && !c.archived
      );
      if (!form || (form.fields.media === 'hidden' && report.media?.length))
        throw new BufferedSubmissionError('Form unavailable', 'INVALID_CATEGORY');
      if (!form.diagnostics) report = sanitizeSubmission(report, true);
      else if (report.metadata) {
        const policy = current.features;
        const metadata = { ...report.metadata } as Record<string, unknown>;
        if (!policy?.consoleCapture) delete metadata.consoleErrors;
        if (!policy?.networkCapture) delete metadata.networkErrors;
        if (!policy?.storageKeysCapture) delete metadata.storageKeys;
        if (policy?.userActivityCapture !== 'automatic') delete metadata.userActivity;
        report = { ...report, metadata };
      }
    }
    // Build URL
    const url = new URL(`${WIDGET_API_PATH}/submit`, report.serverUrl);

    const { formData } = buildSubmitFormData(report);

    const serverResponse = await fetch(url.toString(), {
      method: 'POST',
      body: formData,
      headers: {
        'x-api-key': report.apiKey,
      },
    });

    if (!serverResponse.ok) {
      const errorData = (await serverResponse.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      throw new BufferedSubmissionError(
        errorData.message || `HTTP ${serverResponse.status}`,
        errorData.error,
        serverResponse.status
      );
    }

    return true;
  } catch (error) {
    console.error('[BugPin] Failed to submit buffered report:', error);
    throw error;
  }
}

/**
 * Sync all pending reports to the server. Runs never overlap, within this tab or across tabs,
 * so a slow upload is not posted a second time while it is still in flight.
 */
export async function syncPendingReports(): Promise<SyncResult> {
  if (!isOnline() || syncInFlight) return { synced: 0, failed: 0 };

  syncInFlight = true;
  try {
    return await withSyncLock(syncAll);
  } finally {
    syncInFlight = false;
  }
}

async function withSyncLock(task: () => Promise<SyncResult>): Promise<SyncResult> {
  const locks = navigator.locks;
  if (typeof locks?.request !== 'function') return task();

  let granted = false;
  try {
    return await locks.request(SYNC_LOCK_NAME, { ifAvailable: true }, (lock) => {
      if (!lock) return { synced: 0, failed: 0 };
      granted = true;
      return task();
    });
  } catch (error) {
    // Opaque origins (sandboxed iframes) reject lock requests; sync without the lock there.
    if (granted) throw error;
    return task();
  }
}

async function syncAll(): Promise<SyncResult> {
  const pending = await getPendingReports();

  const configs = new Map<string, ReturnType<typeof fetchWidgetConfig>>();
  let synced = 0;
  let failed = 0;

  for (const report of pending) {
    if (report.recoverUntil !== undefined) {
      if (Date.now() >= report.recoverUntil) await removeBufferedReport(report.id);
      continue;
    }
    // Check if enough time has passed since last retry
    if (report.lastRetryAt) {
      const lastRetry = new Date(report.lastRetryAt).getTime();
      const nextRetryAt = lastRetry + getRetryDelay(report.retryCount);
      if (Date.now() < nextRetryAt) {
        continue; // Skip, not time yet
      }
    }

    if (!report.submissionId) {
      report.submissionId = createSubmissionId();
      await updateBufferedReport(report);
    }

    try {
      await submitReport(report, configs);
      await removeBufferedReport(report.id);
      synced++;
    } catch (error) {
      let retryError = error;
      const originalMedia = report.media;
      if (
        error instanceof BufferedSubmissionError &&
        error.code === 'VIDEO_QUOTA_EXCEEDED' &&
        report.media?.some((item) => item.mimeType.startsWith('video/'))
      ) {
        report.media = report.media.filter((item) => !item.mimeType.startsWith('video/'));
        await updateBufferedReport(report);

        try {
          await submitReport(report, configs);
          await removeBufferedReport(report.id);
          synced++;
          continue;
        } catch (withoutVideoError) {
          retryError = withoutVideoError;
        }
      }

      failed++;

      if (
        retryError instanceof BufferedSubmissionError &&
        ([400, 409, 413, 415, 422].includes(retryError.status ?? 0) ||
          retryError.code === 'SCREEN_RECORDING_DISABLED' ||
          retryError.code === 'INVALID_CATEGORY')
      ) {
        report.recoverUntil = Date.now() + 7 * 24 * 60 * 60 * 1000;
        delete report.error;
        report.media = originalMedia;
        await updateBufferedReport(report);
        continue;
      }

      // Update retry count
      report.retryCount++;
      report.lastRetryAt = new Date().toISOString();
      report.error = retryError instanceof Error ? retryError.message : 'Unknown error';

      // If max retries exceeded, remove the report
      if (report.retryCount >= MAX_RETRIES) {
        console.error('[BugPin] Max retries exceeded, removing report:', report.submissionId);
        await removeBufferedReport(report.id);
      } else {
        await updateBufferedReport(report);
      }
    }
  }

  return { synced, failed };
}

/**
 * Start automatic sync when coming back online
 */
export function startAutoSync(): void {
  const sync = () => syncPendingReports().catch(console.error);
  window.addEventListener('online', sync);
  syncInterval ??= setInterval(sync, 30000);
  void sync();
}

/**
 * Stop automatic sync
 */
export function stopAutoSync(): void {
  if (syncInterval !== null) {
    clearInterval(syncInterval);
    syncInterval = null;
  }
}

/**
 * Clear all pending reports (for testing/debugging)
 */
export async function clearBuffer(): Promise<void> {
  try {
    const database = await initDB();
    await database.clear(STORE_NAME);
    console.log('[BugPin] Buffer cleared');
  } catch (error) {
    console.error('[BugPin] Failed to clear buffer:', error);
  }
}
