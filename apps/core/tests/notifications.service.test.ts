import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';
import { notificationsService } from '../src/services/notifications.service';
import {
  notificationPreferencesRepo,
  projectNotificationDefaultsRepo,
} from '../src/database/repositories/notification-preferences.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { settingsCacheService } from '../src/services/settings-cache.service';
import { emailService } from '../src/services/email.service';
import { reportersRepo } from '../src/database/repositories/reporters.repo';
import { reporterSuppressionsRepo } from '../src/database/repositories/reporter-suppressions.repo';
import { logger } from '../src/utils/logger';
import type {
  NotificationDefaultSettings,
  NotificationPreferences,
  ProjectNotificationDefaults,
  Project,
  Report,
  User,
} from '../../../packages/shared/src/types';

const originalNotificationPreferencesRepo = { ...notificationPreferencesRepo };
const originalProjectDefaultsRepo = { ...projectNotificationDefaultsRepo };
const originalUsersRepo = { ...usersRepo };
const originalProjectsRepo = { ...projectsRepo };
const originalSettingsRepo = { ...settingsRepo };
const originalEmailService = { ...emailService };
const originalReporterLookup = reportersRepo.findByEmail;
const originalSuppressionHas = reporterSuppressionsRepo.has;
const originalLogger = { ...logger };

const baseProject: Project = {
  id: 'prj_1',
  name: 'Project',
  apiKey: 'proj_key',
  settings: {},
  reportsCount: 0,
  isActive: true,
  position: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const baseUser: User = {
  id: 'usr_1',
  email: 'user@example.com',
  name: 'User',
  role: 'admin',
  isActive: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const basePreferences: NotificationPreferences = {
  id: 'pref_1',
  userId: 'usr_1',
  projectId: 'prj_1',
  notifyOnNewReport: true,
  notifyOnStatusChange: true,
  notifyOnPriorityChange: true,
  notifyOnAssignment: true,
  notifyOnDeletion: true,
  notifyOnNewFeedback: false,
  notifyOnReporterReply: true,
  emailEnabled: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const baseDefaults: ProjectNotificationDefaults = {
  id: 'def_1',
  projectId: 'prj_1',
  defaultNotifyOnNewReport: true,
  defaultNotifyOnStatusChange: true,
  defaultNotifyOnPriorityChange: true,
  defaultNotifyOnAssignment: true,
  defaultNotifyOnDeletion: true,
  defaultNotifyOnNewFeedback: false,
  defaultNotifyOnReporterReply: true,
  defaultEmailEnabled: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const baseReport: Report = {
  reporterLocale: 'en',
  source: 'widget',
  id: 'rpt_1',
  projectId: 'prj_1',
  title: 'Bug report',
  status: 'open',
  priority: 'high',
  metadata: {
    url: 'https://example.com',
    browser: { name: 'Chrome', version: '1', userAgent: 'UA' },
    device: { type: 'desktop', os: 'macOS' },
    viewport: { width: 100, height: 100, devicePixelRatio: 1 },
    timestamp: new Date().toISOString(),
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const globalNotifications: NotificationDefaultSettings = {
  emailEnabled: true,
  notifyOnNewReport: true,
  notifyOnStatusChange: true,
  notifyOnPriorityChange: true,
  notifyOnAssignment: true,
  notifyOnDeletion: true,
  notifyOnNewFeedback: false,
  notifyOnReporterReply: true,
};

let projectById: Project | null = baseProject;
let preferencesByProject: NotificationPreferences[] = [basePreferences];
let userById: User | null = baseUser;
let preferencesByUser: NotificationPreferences[] = [basePreferences];
let preferencesByUserProject: NotificationPreferences | null = basePreferences;
let defaultsByProject: ProjectNotificationDefaults | null = baseDefaults;
let notificationSettings: NotificationDefaultSettings = globalNotifications;
let lastGlobalDefaults: unknown = null;

const sendNewReportNotification = mock(async (..._args: unknown[]) => ({ success: true }));
const sendStatusChangeNotification = mock(async (..._args: unknown[]) => ({ success: true }));
const sendAssignmentNotification = mock(async (..._args: unknown[]) => ({ success: true }));
const sendPriorityChangeNotification = mock(async (..._args: unknown[]) => ({ success: true }));
const sendReportDeletedNotification = mock(async (..._args: unknown[]) => ({ success: true }));
const sendEmail = mock(async () => ({ success: true }));

beforeEach(() => {
  reportersRepo.findByEmail = () => null;
  reporterSuppressionsRepo.has = () => false;
  projectById = baseProject;
  preferencesByProject = [basePreferences];
  userById = baseUser;
  preferencesByUser = [basePreferences];
  preferencesByUserProject = basePreferences;
  defaultsByProject = baseDefaults;
  notificationSettings = globalNotifications;
  lastGlobalDefaults = null;

  notificationPreferencesRepo.getOrCreate = async () => basePreferences;
  notificationPreferencesRepo.upsert = async () => basePreferences;
  notificationPreferencesRepo.findByUser = async () => preferencesByUser;
  notificationPreferencesRepo.findByProjectWithEmailEnabled = async (
    _projectId,
    globalDefaults
  ) => {
    lastGlobalDefaults = globalDefaults;
    return preferencesByProject;
  };
  notificationPreferencesRepo.findByUserAndProject = async () => preferencesByUserProject;

  projectNotificationDefaultsRepo.findByProject = async () => defaultsByProject;
  projectNotificationDefaultsRepo.upsert = async () => baseDefaults;
  projectNotificationDefaultsRepo.delete = async () => true;

  usersRepo.findById = async () => userById;
  projectsRepo.findById = async () => projectById;

  settingsRepo.getAll = async () =>
    ({ appUrl: 'https://app.example.com', notifications: notificationSettings }) as never;
  settingsCacheService.invalidate();

  emailService.sendNewReportNotification = sendNewReportNotification;
  emailService.sendStatusChangeNotification = sendStatusChangeNotification;
  emailService.sendAssignmentNotification = sendAssignmentNotification;
  emailService.sendPriorityChangeNotification = sendPriorityChangeNotification;
  emailService.sendReportDeletedNotification = sendReportDeletedNotification;
  emailService.sendEmail = sendEmail;

  sendNewReportNotification.mockClear();
  sendStatusChangeNotification.mockClear();
  sendAssignmentNotification.mockClear();
  sendPriorityChangeNotification.mockClear();
  sendReportDeletedNotification.mockClear();
  sendEmail.mockClear();

  logger.info = () => undefined;
  logger.error = () => undefined;
});

afterEach(() => {
  reportersRepo.findByEmail = originalReporterLookup;
  reporterSuppressionsRepo.has = originalSuppressionHas;
  Object.assign(notificationPreferencesRepo, originalNotificationPreferencesRepo);
  Object.assign(projectNotificationDefaultsRepo, originalProjectDefaultsRepo);
  Object.assign(usersRepo, originalUsersRepo);
  Object.assign(projectsRepo, originalProjectsRepo);
  Object.assign(settingsRepo, originalSettingsRepo);
  Object.assign(emailService, originalEmailService);
  Object.assign(logger, originalLogger);
  settingsCacheService.invalidate();
});

describe('notificationsService preferences', () => {
  it('returns error when project is missing', async () => {
    projectById = null;
    const result = await notificationsService.getUserPreferences('usr_1', 'prj_missing');
    expect(result.success).toBe(false);
  });

  it('updates user preferences', async () => {
    const result = await notificationsService.updateUserPreferences('usr_1', 'prj_1', {
      notifyOnNewReport: false,
    });
    expect(result.success).toBe(true);
  });

  it('gets project defaults', async () => {
    const result = await notificationsService.getProjectDefaults('prj_1');
    expect(result.success).toBe(true);
  });

  it('updates project defaults', async () => {
    const result = await notificationsService.updateProjectDefaults('prj_1', {
      defaultNotifyOnAssignment: false,
    });
    expect(result.success).toBe(true);
  });

  it('deletes project defaults', async () => {
    const result = await notificationsService.deleteProjectDefaults('prj_1');
    expect(result.success).toBe(true);
  });
});

describe('notificationsService notifications', () => {
  it('skips new report notifications when no recipients', async () => {
    preferencesByProject = [];
    await notificationsService.notifyNewReport(baseReport);
    expect(sendNewReportNotification).not.toHaveBeenCalled();
  });

  it('sends new report notifications to recipients', async () => {
    await notificationsService.notifyNewReport(baseReport);
    expect(sendNewReportNotification).toHaveBeenCalled();
  });

  it('sends status change notifications', async () => {
    await notificationsService.notifyStatusChange(baseReport, 'open', 'resolved');
    expect(sendStatusChangeNotification).toHaveBeenCalled();
  });

  it('sends assignment notifications', async () => {
    await notificationsService.notifyAssignment(baseReport, 'usr_1');
    expect(sendAssignmentNotification).toHaveBeenCalled();
  });

  it('sends priority change notifications', async () => {
    await notificationsService.notifyPriorityChange(baseReport, 'low', 'high');
    expect(sendPriorityChangeNotification).toHaveBeenCalled();
  });

  it('sends report deleted notifications', async () => {
    await notificationsService.notifyReportDeleted(baseReport);
    expect(sendReportDeletedNotification).toHaveBeenCalled();
  });

  it('links every team notification to the report in the Admin Console', async () => {
    await notificationsService.notifyNewReport(baseReport);
    await notificationsService.notifyStatusChange(baseReport, 'open', 'resolved');
    await notificationsService.notifyAssignment(baseReport, 'usr_1');
    await notificationsService.notifyPriorityChange(baseReport, 'low', 'high');
    await notificationsService.notifyReportDeleted(baseReport);
    for (const send of [
      sendNewReportNotification,
      sendStatusChangeNotification,
      sendAssignmentNotification,
      sendPriorityChangeNotification,
      sendReportDeletedNotification,
    ]) {
      const data = send.mock.calls[0]?.[1] as { reportUrl: string };
      expect(data.reportUrl).toBe(`https://app.example.com/console/reports/${baseReport.id}`);
    }
  });

  it('skips report deleted notifications when no recipients', async () => {
    preferencesByProject = [];
    await notificationsService.notifyReportDeleted(baseReport);
    expect(sendReportDeletedNotification).not.toHaveBeenCalled();
  });

  it('skips report deleted notifications when notifyOnDeletion is false', async () => {
    preferencesByProject = [{ ...basePreferences, notifyOnDeletion: false }];
    await notificationsService.notifyReportDeleted(baseReport);
    expect(sendReportDeletedNotification).not.toHaveBeenCalled();
  });

  it('passes global notification defaults to the recipient query', async () => {
    notificationSettings = { ...globalNotifications, notifyOnStatusChange: false };
    await notificationsService.notifyStatusChange(baseReport, 'open', 'resolved');
    expect(lastGlobalDefaults).toEqual(notificationSettings);
  });

  it('skips assignment notifications when project defaults disable them and no user row exists', async () => {
    preferencesByUserProject = null;
    defaultsByProject = { ...baseDefaults, defaultNotifyOnAssignment: false };
    await notificationsService.notifyAssignment(baseReport, 'usr_1');
    expect(sendAssignmentNotification).not.toHaveBeenCalled();
  });

  it('skips assignment notifications when global defaults disable them and no project defaults exist', async () => {
    preferencesByUserProject = null;
    defaultsByProject = null;
    notificationSettings = { ...globalNotifications, notifyOnAssignment: false };
    await notificationsService.notifyAssignment(baseReport, 'usr_1');
    expect(sendAssignmentNotification).not.toHaveBeenCalled();
  });

  it('sends assignment notifications from global defaults when nothing overrides them', async () => {
    preferencesByUserProject = null;
    defaultsByProject = null;
    await notificationsService.notifyAssignment(baseReport, 'usr_1');
    expect(sendAssignmentNotification).toHaveBeenCalled();
  });
});
