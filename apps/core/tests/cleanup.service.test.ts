import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { cleanupService } from '../src/services/cleanup.service';
import { realtimeService } from '../src/services/realtime.service';
import { Result } from '../src/utils/result';
import { reporterOwnershipRepo } from '../src/database/repositories/reporter-ownership.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { filesRepo } from '../src/database/repositories/files.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { logger } from '../src/utils/logger';
import type { AppSettings } from '../../../packages/shared/src/types';

const originalOwnershipRepo = { ...reporterOwnershipRepo };
const originalReportsRepo = { ...reportsRepo };
const originalFilesRepo = { ...filesRepo };
const originalSettingsRepo = { ...settingsRepo };
const originalLogger = { ...logger };

let deletedReportIds: string[] = [];
let deletedFileReportIds: string[] = [];

beforeEach(() => {
  reporterOwnershipRepo.findByReportId = () => null;
  deletedReportIds = [];
  deletedFileReportIds = [];

  settingsRepo.getAll = async () =>
    ({
      retentionDays: 30,
    }) as AppSettings;

  reportsRepo.findIdsOlderThan = async () => [];
  reportsRepo.delete = async (id: string) => {
    deletedReportIds.push(id);
    return true;
  };

  filesRepo.findByReportId = async () => [];
  filesRepo.deleteByReportId = async (reportId: string) => {
    deletedFileReportIds.push(reportId);
    return 0;
  };

  logger.info = () => undefined;
  logger.warn = () => undefined;
  logger.error = () => undefined;
  logger.debug = () => undefined;
});

afterEach(() => {
  Object.assign(reporterOwnershipRepo, originalOwnershipRepo);
  Object.assign(reportsRepo, originalReportsRepo);
  Object.assign(filesRepo, originalFilesRepo);
  Object.assign(settingsRepo, originalSettingsRepo);
  Object.assign(logger, originalLogger);

  // Stop any running scheduler
  cleanupService.stopCleanupScheduler();
});

describe('cleanupService.cleanupOldReports', () => {
  it('skips cleanup when retention is set to 0', async () => {
    settingsRepo.getAll = async () =>
      ({
        retentionDays: 0,
      }) as AppSettings;

    const result = await cleanupService.cleanupOldReports();

    expect(result).toEqual({ deleted: 0, errors: 0 });
    expect(deletedReportIds).toHaveLength(0);
  });

  it('returns early when no old reports found', async () => {
    reportsRepo.findIdsOlderThan = async () => [];

    const result = await cleanupService.cleanupOldReports();

    expect(result).toEqual({ deleted: 0, errors: 0 });
    expect(deletedReportIds).toHaveLength(0);
  });

  it('deletes old reports and their files', async () => {
    reportsRepo.findIdsOlderThan = async () => ['rpt_1', 'rpt_2'];

    const result = await cleanupService.cleanupOldReports();

    expect(result).toEqual({ deleted: 2, errors: 0 });
    expect(deletedReportIds).toEqual(['rpt_1', 'rpt_2']);
    expect(deletedFileReportIds).toEqual(['rpt_1', 'rpt_2']);
  });

  it('counts errors when report deletion fails', async () => {
    reportsRepo.findIdsOlderThan = async () => ['rpt_1', 'rpt_2'];
    reportsRepo.delete = async (id: string) => {
      deletedReportIds.push(id);
      return id !== 'rpt_1'; // First one fails
    };

    const result = await cleanupService.cleanupOldReports();

    expect(result).toEqual({ deleted: 1, errors: 1 });
  });

  it('invalidates only successful owners once, preserving session and tab unsubscribe behavior', async () => {
    reportsRepo.findIdsOlderThan = async () => ['a1', 'a2', 'b1', 'c1', 'd1', 'e1'];
    reporterOwnershipRepo.findByReportId = (id) => ({
      id,
      projectId: 'project',
      status: 'open',
      reporterId: id[0],
      reporterEmail: null,
      claimableEmail: null,
    });
    reportsRepo.delete = async (id) => {
      if (id === 'd1') throw new Error('Database error');
      return id !== 'c1';
    };

    const received: string[] = [];
    const unsubscribe: (() => void)[] = [];
    function listen(session: string, reporter: string, tab: string, onEvent?: () => void) {
      const stop = Result.unwrap(
        realtimeService.subscribePortal(
          session,
          reporter,
          (event) => {
            expect(event).toEqual({ type: 'access.changed', data: {} });
            received.push(tab);
            onEvent?.();
          },
          5
        )
      );
      unsubscribe.push(stop);
      return stop;
    }

    const invalidate = spyOn(realtimeService, 'invalidatePortalAccess');
    try {
      const stopLaterSession = listen('b-phone', 'b', 'phone');
      listen('b-desktop', 'b', 'desktop');
      listen('a-session', 'a', 'first', () => {
        stopSecondTab();
        stopLaterSession();
      });
      const stopSecondTab = listen('a-session', 'a', 'second');
      listen('a-other', 'a', 'other');
      listen('c-session', 'c', 'failed');
      listen('d-session', 'd', 'threw');
      listen('e-session', 'e', 'disconnected')();
      listen('unrelated', 'other', 'unrelated');

      expect(await cleanupService.cleanupOldReports()).toEqual({ deleted: 4, errors: 2 });
      expect(received).toEqual(['first', 'second', 'other', 'desktop']);
      expect(invalidate).toHaveBeenCalledTimes(1);
    } finally {
      invalidate.mockRestore();
      for (const stop of unsubscribe) stop();
    }
  });

  it('counts errors when an exception is thrown', async () => {
    reportsRepo.findIdsOlderThan = async () => ['rpt_1', 'rpt_2'];
    reportsRepo.delete = async (id: string) => {
      if (id === 'rpt_1') {
        throw new Error('Database error');
      }
      deletedReportIds.push(id);
      return true;
    };

    const result = await cleanupService.cleanupOldReports();

    expect(result).toEqual({ deleted: 1, errors: 1 });
    expect(deletedReportIds).toEqual(['rpt_2']);
  });
});

describe('cleanupService.startCleanupScheduler', () => {
  it('starts the scheduler', () => {
    // This test just verifies the scheduler can be started without error
    cleanupService.startCleanupScheduler();

    // Stop it immediately to clean up
    cleanupService.stopCleanupScheduler();
  });

  it('warns when scheduler is already running', () => {
    let warnCalled = false;
    logger.warn = () => {
      warnCalled = true;
    };

    cleanupService.startCleanupScheduler();
    cleanupService.startCleanupScheduler(); // Second call should warn

    expect(warnCalled).toBe(true);

    cleanupService.stopCleanupScheduler();
  });
});

describe('cleanupService.stopCleanupScheduler', () => {
  it('stops the scheduler', () => {
    cleanupService.startCleanupScheduler();
    cleanupService.stopCleanupScheduler();

    // Should be able to start again without warning
    let warnCalled = false;
    logger.warn = () => {
      warnCalled = true;
    };

    cleanupService.startCleanupScheduler();
    expect(warnCalled).toBe(false);

    cleanupService.stopCleanupScheduler();
  });

  it('does nothing when scheduler is not running', () => {
    // Should not throw
    cleanupService.stopCleanupScheduler();
  });
});
