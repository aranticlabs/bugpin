import { integrationsRepo } from '../src/database/repositories/integrations.repo';
import * as projectLicense from '../src/utils/project-license';
import type { Integration } from '../../../packages/shared/src/types';
import { describe, it, expect, beforeEach, afterEach, spyOn, type Mock } from 'bun:test';
import { syncQueueService } from '../src/services/integrations/sync-queue.service';
import { githubSyncService } from '../src/services/integrations/github-sync.service';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { Result } from '../src/utils/result';
import { logger } from '../src/utils/logger';

const originalGithubSyncService = { ...githubSyncService };
const originalReportsRepo = { ...reportsRepo };
const originalLogger = { ...logger };
const originalIntegrationsRepo = { ...integrationsRepo };
let checkAccess: Mock<typeof projectLicense.checkProjectLicense>;

let markPendingIds: string[] = [];
let finalSyncError: string | null = null;
let syncResult = Result.ok({
  reportId: 'rpt_1',
  success: true,
  issueNumber: 123,
  issueUrl: 'https://github.com/org/repo/issues/123',
});

beforeEach(() => {
  checkAccess = spyOn(projectLicense, 'checkProjectLicense').mockReturnValue(Result.ok(undefined));
  reportsRepo.firstReportOutsideProject = (_ids, projectId) =>
    projectId === 'prj_1' ? null : { projectId: 'prj_1' };
  integrationsRepo.findById = async (id) => ({ id, projectId: 'prj_1' }) as Integration;
  markPendingIds = [];
  finalSyncError = null;
  syncResult = Result.ok({
    reportId: 'rpt_1',
    success: true,
    issueNumber: 123,
    issueUrl: 'https://github.com/org/repo/issues/123',
  });

  reportsRepo.markPendingSyncBatch = (ids) => {
    markPendingIds.push(...ids);
  };
  reportsRepo.updateGitHubSyncStatus = async (_id, update) => {
    finalSyncError = update.error ?? null;
    return null;
  };

  githubSyncService.syncReport = async () => syncResult;

  logger.info = () => undefined;
  logger.error = () => undefined;
  logger.warn = () => undefined;
  logger.debug = () => undefined;

  syncQueueService.clear();
});

afterEach(() => {
  Object.assign(githubSyncService, originalGithubSyncService);
  Object.assign(reportsRepo, originalReportsRepo);
  Object.assign(logger, originalLogger);
  Object.assign(integrationsRepo, originalIntegrationsRepo);
  checkAccess.mockRestore();
  syncQueueService.clear();
});

describe('syncQueueService', () => {
  it('enqueues report and marks pending', async () => {
    await syncQueueService.enqueue('rpt_1', 'int_1');
    const status = syncQueueService.getStatus();
    expect(status.queueLength).toBe(1);
    expect(markPendingIds).toEqual(['rpt_1']);
  });

  it('does not enqueue duplicates', async () => {
    await syncQueueService.enqueue('rpt_1', 'int_1');
    await syncQueueService.enqueue('rpt_1', 'int_1');
    const status = syncQueueService.getStatus();
    expect(status.queueLength).toBe(1);
  });

  it('rejects invalid IDs before looking up the integration or reports', async () => {
    integrationsRepo.findById = async () => null;
    expect(await syncQueueService.enqueueBatch([], 'missing')).toEqual(Result.ok(0));
    expect(await syncQueueService.enqueueBatch(['rpt_1', ''], 'missing')).toEqual(
      Result.fail('Report IDs must be nonempty strings', 'INVALID_PARAMS')
    );
    expect(await syncQueueService.enqueueBatch(['rpt_1'], 'missing')).toEqual(
      Result.fail('Integration not found', 'NOT_FOUND')
    );
    expect(markPendingIds).toEqual([]);
  });

  it('stops after the first invalid group without licensing or persisting earlier groups', async () => {
    const ids = Array.from({ length: 20_000 }, (_, i) => `rpt_${i}`);
    const checked: string[] = [];
    reportsRepo.firstReportOutsideProject = (batch) => {
      checked.push(...batch);
      if (batch.includes('missing')) return { projectId: null };
      if (batch.includes('other')) return { projectId: 'prj_other' };
      return null;
    };
    expect(await syncQueueService.enqueueBatch(['missing', ...ids], 'int_1')).toEqual(
      Result.fail('Report not found', 'NOT_FOUND')
    );
    expect(checked.length).toBeLessThanOrEqual(512);
    checked.length = 0;
    ids[1000] = 'other';
    ids[5000] = 'missing';
    expect(await syncQueueService.enqueueBatch(ids, 'int_1')).toEqual(
      Result.fail('Integration does not belong to this project', 'PROJECT_MISMATCH')
    );
    expect(checked).toEqual(ids.slice(0, 1024));
    expect(checkAccess).not.toHaveBeenCalled();
    expect(markPendingIds).toEqual([]);
    expect(syncQueueService.getStatus().queueLength).toBe(0);
  });

  it('validates distinct IDs across groups and persists once in original order', async () => {
    const ids = Array.from({ length: 1025 }, (_, i) => `rpt_${i}`);
    const sizes: number[] = [];
    reportsRepo.firstReportOutsideProject = (batch) => {
      sizes.push(batch.length);
      return null;
    };
    const writes: string[][] = [];
    reportsRepo.markPendingSyncBatch = (pending) => writes.push(pending);
    const input = [...ids, ...ids];
    const result = syncQueueService.enqueueBatch(input, 'int_1');
    input.length = 0;
    expect(await result).toEqual(Result.ok(ids.length));
    expect(sizes).toEqual([512, 512, 1]);
    expect(writes).toEqual([ids]);
    expect(syncQueueService.getStatus().tasks.map((task) => task.reportId)).toEqual(ids);
  });

  it('revalidates already queued reports and checks access even on full overlap', async () => {
    const ids = ['rpt_1', 'rpt_2'];
    expect(await syncQueueService.enqueueBatch(ids, 'int_1')).toEqual(Result.ok(2));
    const locked = Result.fail<never>('Locked', 'PROJECT_NOT_LICENSED');
    checkAccess.mockReturnValue(locked);
    expect(await syncQueueService.enqueueBatch(ids, 'int_1')).toEqual(locked);
    reportsRepo.firstReportOutsideProject = () => ({ projectId: null });
    expect(await syncQueueService.enqueueBatch(ids, 'int_1')).toEqual(
      Result.fail('Report not found', 'NOT_FOUND')
    );
    expect(markPendingIds).toEqual(ids);
    expect(syncQueueService.getStatus().queueLength).toBe(2);
  });

  it('does not publish any tasks when pending-state persistence fails', async () => {
    reportsRepo.markPendingSyncBatch = () => {
      throw new Error('Storage unavailable');
    };
    const result = await syncQueueService.enqueueBatch(['rpt_1', 'rpt_2'], 'int_1');
    expect(result).toEqual(Result.fail('Could not queue reports for sync', 'QUEUE_FAILED'));
    expect(syncQueueService.getStatus().queueLength).toBe(0);
  });

  it('deduplicates batches and concurrent retries, reporting only newly queued tasks', async () => {
    const results = await Promise.all([
      syncQueueService.enqueueBatch(['rpt_1', 'rpt_2', 'rpt_1'], 'int_1'),
      syncQueueService.enqueueBatch(['rpt_1', 'rpt_2'], 'int_1'),
    ]);
    expect(results).toEqual([Result.ok(2), Result.ok(0)]);
    expect(markPendingIds).toEqual(['rpt_1', 'rpt_2']);
    expect(syncQueueService.getStatus().queueLength).toBe(2);
  });

  it('preserves the retry of a dropped connection across partial and full overlap', async () => {
    const clock = spyOn(Date, 'now').mockReturnValue(1000);
    const calls: string[] = [];
    githubSyncService.syncReport = async (id) => {
      calls.push(id);
      if (id === 'rpt_2' && calls.length === 2) throw new Error('Connection dropped');
      return Result.ok({ reportId: id, success: true });
    };
    try {
      await syncQueueService.enqueueBatch(['rpt_1', 'rpt_2'], 'int_1');
      await syncQueueService.processQueue();
      const retry = { reportId: 'rpt_2', attempts: 1, nextAttempt: 2000 };
      expect(syncQueueService.getStatus().tasks).toEqual([retry]);

      const ids = ['rpt_4', 'rpt_2', 'rpt_3', 'rpt_4'];
      expect(await syncQueueService.enqueueBatch(ids, 'int_1')).toEqual(Result.ok(2));
      expect(await syncQueueService.enqueueBatch(ids, 'int_1')).toEqual(Result.ok(0));
      expect(markPendingIds).toEqual(['rpt_1', 'rpt_2', 'rpt_4', 'rpt_3']);
      await syncQueueService.processQueue();
      expect(syncQueueService.getStatus().tasks).toEqual([retry]);

      clock.mockReturnValue(2000);
      await syncQueueService.processQueue();
      expect(calls).toEqual(['rpt_1', 'rpt_2', 'rpt_4', 'rpt_3', 'rpt_2']);
      expect(syncQueueService.getStatus().queueLength).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it('processes queue and removes successful tasks', async () => {
    await syncQueueService.enqueue('rpt_1', 'int_1');
    await syncQueueService.processQueue();
    const status = syncQueueService.getStatus();
    expect(status.queueLength).toBe(0);
  });

  it('retries failed tasks and removes after max attempts', async () => {
    const originalNow = Date.now;
    let now = 1000;
    Date.now = () => now;

    syncResult = Result.fail('Sync failed', 'SYNC_FAILED');

    await syncQueueService.enqueue('rpt_1', 'int_1');

    for (let attempt = 0; attempt < 3; attempt++) {
      await syncQueueService.processQueue();
      now += 60000;
    }

    const status = syncQueueService.getStatus();
    expect(status.queueLength).toBe(0);
    expect(finalSyncError).toBe('Sync failed');

    Date.now = originalNow;
  });

  it('does not record the final error for a project without license access', async () => {
    const originalNow = Date.now;
    let now = 1000;
    Date.now = () => now;
    syncResult = Result.fail('Sync failed', 'SYNC_FAILED');

    await syncQueueService.enqueue('rpt_1', 'int_1');
    checkAccess.mockReturnValue(Result.fail('This project is read-only', 'PROJECT_NOT_LICENSED'));
    for (let attempt = 0; attempt < 3; attempt++) {
      await syncQueueService.processQueue();
      now += 60000;
    }

    expect(syncQueueService.getStatus().queueLength).toBe(0);
    expect(finalSyncError).toBeNull();
    Date.now = originalNow;
  });

  it('bounds thrown sync failures and records the final error', async () => {
    const originalNow = Date.now;
    let now = 1000;
    Date.now = () => now;
    githubSyncService.syncReport = async () => {
      throw new Error('Database unavailable');
    };

    await syncQueueService.enqueue('rpt_1', 'int_1');
    for (let attempt = 0; attempt < 3; attempt++) {
      await syncQueueService.processQueue();
      now += 60000;
    }

    expect(syncQueueService.getStatus().queueLength).toBe(0);
    expect(finalSyncError).toBe('Database unavailable');
    Date.now = originalNow;
  });

  it('starts and stops the queue processor', async () => {
    const originalSetInterval = globalThis.setInterval;
    const originalClearInterval = globalThis.clearInterval;
    let started = false;
    let cleared = false;

    globalThis.setInterval = (() => {
      started = true;
      return 1 as never;
    }) as typeof setInterval;

    globalThis.clearInterval = (() => {
      cleared = true;
      return undefined as never;
    }) as typeof clearInterval;

    syncQueueService.start();
    syncQueueService.stop();

    expect(started).toBe(true);
    expect(cleared).toBe(true);

    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  });
});

it('does not queue or mutate a locked report or one belonging to another integration', async () => {
  checkAccess.mockReturnValue(Result.fail('Locked', 'PROJECT_NOT_LICENSED'));
  const locked = await syncQueueService.enqueue('rpt_1', 'int_1');
  expect(locked.success).toBe(false);
  expect(markPendingIds).toEqual([]);
  expect(syncQueueService.getStatus().queueLength).toBe(0);
  checkAccess.mockReturnValue(Result.ok(undefined));
  integrationsRepo.findById = async (id) => ({ id, projectId: 'prj_other' }) as Integration;
  const mismatched = await syncQueueService.enqueue('rpt_1', 'int_1');
  expect(mismatched.success).toBe(false);
  if (!mismatched.success) expect(mismatched.code).toBe('PROJECT_MISMATCH');
  expect(markPendingIds).toEqual([]);
  expect(syncQueueService.getStatus().queueLength).toBe(0);
});
