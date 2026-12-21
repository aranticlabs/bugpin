import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { projectsRoutes } from '../src/routes/api/projects';
import { reportsRoutes } from '../src/routes/api/reports';
import { settingsRoutes } from '../src/routes/api/settings';
import { githubSyncService } from '../src/services/integrations/github-sync.service';
import { notificationsService } from '../src/services/notifications.service';
import { reportMessagesService } from '../src/services/report-messages.service';
import { reportsService } from '../src/services/reports.service';
import { videoQuotaService } from '../src/services/video-quota.service';
import { Result } from '../src/utils/result';
import { openPortalDatabase, portalOrigin } from './portal/helpers';
import type { Project, Report } from '@shared/types';

const app = new Hono()
  .route('/api/v2/settings', settingsRoutes)
  .route('/api/v2/projects', projectsRoutes)
  .route('/api/v2/reports', reportsRoutes);

let close: () => void;
let cookie: string;
let adminId: string;

beforeEach(async () => {
  close = await openPortalDatabase();
  const admin = await usersRepo.create({
    name: 'Admin',
    email: 'admin@example.com',
    passwordHash: 'unused',
    role: 'admin',
  });
  adminId = admin.id;
  const session = await sessionsRepo.create({
    userId: admin.id,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  cookie = `session=${session.id}`;
  spyOn(notificationsService, 'notifyNewReport').mockResolvedValue();
  spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue(null);
});

afterEach(() => {
  mock.restore();
  close();
});

function write(method: 'PUT' | 'POST' | 'PATCH', path: string, body: unknown) {
  return app.request(`${portalOrigin}/api/v2/${path}`, {
    method,
    headers: { cookie, origin: portalOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

it('merges global changes, replaces project overrides and returns to inheritance independently', async () => {
  const limits = { maxImageUploadSizeMb: 3, maxVideoUploadSizeMb: 25, maxVideoUploadMbPerDay: 0 };
  const initial = await write('PUT', 'settings', {
    uploadLimits: limits,
    correspondenceLanguage: 'it',
  });
  expect(initial.status).toBe(200);
  const updated = await write('PUT', 'settings', { uploadLimits: { maxImageUploadSizeMb: 5 } });
  expect(await updated.json()).toMatchObject({
    settings: {
      uploadLimits: { ...limits, maxImageUploadSizeMb: 5 },
      correspondenceLanguage: 'it',
    },
  });
  const created = await write('POST', 'projects', {
    name: 'Storage',
    settings: { uploadLimits: { maxVideoUploadSizeMb: 90 }, correspondenceLanguage: 'de' },
  });
  expect(created.status).toBe(201);
  const { project } = (await created.json()) as { project: Project };
  const manual = async (reporterLocale?: string) => {
    const response = await write('POST', 'reports', {
      projectId: project.id,
      title: 'Manual report',
      reporterLocale,
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { report: Report }).report;
  };
  const report = await manual();
  expect(report.reporterLocale).toBe('de');
  expect((await manual('fr')).reporterLocale).toBe('fr');
  const context = async () => Result.unwrap(await reportMessagesService.portalContext(report.id));
  expect(await context()).toMatchObject({ maxImageMb: 5, maxVideoMb: 90 });
  const patch = async (settings: unknown) => {
    const response = await write('PATCH', `projects/${project.id}`, { settings });
    expect(response.status).toBe(200);
  };
  await patch({ uploadLimits: { maxImageUploadSizeMb: 2 } });
  expect(await context()).toMatchObject({ maxImageMb: 2, maxVideoMb: 25 });
  expect((await manual()).reporterLocale).toBe('de');
  await patch({ uploadLimits: null, correspondenceLanguage: null });
  const stored = (await projectsRepo.findById(project.id))!.settings;
  expect(stored).not.toHaveProperty('uploadLimits');
  expect(stored).not.toHaveProperty('correspondenceLanguage');
  expect(await context()).toMatchObject({ maxImageMb: 5, maxVideoMb: 25 });
  expect((await manual()).reporterLocale).toBe('it');
  expect((await reportsRepo.findById(report.id))!.reporterLocale).toBe('de');
});

it('counts a reserved widget upload once without blocking staff when the daily quota is exhausted', async () => {
  const project = await projectsRepo.create({
    name: 'Shared quota',
    settings: { uploadLimits: { maxVideoUploadMbPerDay: 1 } },
  });
  const data = Buffer.alloc(1024 * 1024);
  data.set([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]);
  const video = { filename: 'clip.mp4', mimeType: 'video/mp4', data };
  const release = Result.unwrap(
    videoQuotaService.reserve(project.id, data.byteLength, data.byteLength)
  );
  const submit = async () => {
    try {
      return Result.unwrap(
        await reportsService.create({
          apiKey: project.apiKey,
          title: 'Widget video',
          files: [video],
          metadata: { timestamp: new Date().toISOString() },
        })
      );
    } finally {
      release();
    }
  };
  const report = await submit();
  expect(videoQuotaService.reserve(project.id, 1, data.byteLength)).toMatchObject({
    code: 'VIDEO_QUOTA_EXCEEDED',
  });
  expect(await reportsService.addFile(report.id, { ...video, type: 'video' })).toMatchObject({
    success: true,
  });
  expect(
    await reportsService.createManual(
      { projectId: project.id, title: 'Manual video', files: [video] },
      adminId
    )
  ).toMatchObject({ success: true });
});
