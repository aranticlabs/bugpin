import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { getDb } from '../src/database/database';
import { DEFAULT_WORKFLOW_SCOPE } from '../src/database/workflow-sql';
import { pendingWidgetSubmissionKey } from '../src/database/widget-submissions';
import { dashboardRepo } from '../src/database/repositories/dashboard.repo';
import { filesRepo } from '../src/database/repositories/files.repo';
import { integrationsRepo } from '../src/database/repositories/integrations.repo';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reporterOwnershipRepo } from '../src/database/repositories/reporter-ownership.repo';
import { reportMessagesRepo } from '../src/database/repositories/report-messages.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { widgetRoutes } from '../src/routes/widget/submit';
import { reportsRoutes } from '../src/routes/api/reports';
import { cleanupService } from '../src/services/cleanup.service';
import { githubSyncService } from '../src/services/integrations/github-sync.service';
import { syncQueueService } from '../src/services/integrations/sync-queue.service';
import { notificationsService } from '../src/services/notifications.service';
import { reportsService } from '../src/services/reports.service';
import { settingsCacheService } from '../src/services/settings-cache.service';
import { resolveLocalFilePath, saveFile } from '../src/storage/files';
import { createDefaultHooks, type StorageProvider } from '../src/types/ee-plugin';
import { getEEHooks, registerEEHooks } from '../src/utils/ee-hooks';
import { Result } from '../src/utils/result';
import type { Report, ReportAnnotations, ReportMetadata, ScreenshotSettings } from '@shared/types';
import { pageMarkGroup } from './fixtures/page-marks';
import { openPortalDatabase, portalOrigin } from './portal/helpers';

const app = new Hono().route('/widget', widgetRoutes).route('/api/reports', reportsRoutes);
const png = Buffer.from(
  '89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000A49444154789C6360000000020001E221BC330000000049454E44AE426082',
  'hex'
);
const metadata: ReportMetadata = {
  timestamp: '2026-01-01T00:00:00.000Z',
  url: 'https://example.com',
  browser: { name: 'Chrome', version: '1', userAgent: 'test' },
  device: { type: 'desktop', os: 'Linux' },
  viewport: { width: 100, height: 100, devicePixelRatio: 1 },
};

let close: () => void;
let originalHooks: ReturnType<typeof getEEHooks>;
beforeEach(async () => {
  close = await openPortalDatabase();
  originalHooks = getEEHooks();
  spyOn(notificationsService, 'notifyNewReport').mockResolvedValue(undefined);
  spyOn(notificationsService, 'notifyReporterSubmission').mockResolvedValue(undefined);
});
afterEach(() => {
  registerEEHooks(originalHooks);
  mock.restore();
  close();
});

async function widgetConfig(project: ScreenshotSettings = {}) {
  const { apiKey } = await projectsRepo.create({
    name: 'Config',
    settings: { screenshot: project },
  });
  const response = await app.request(`/widget/config/${apiKey}`);
  expect(response.status).toBe(200);
  const { config } = (await response.json()) as {
    config: {
      features: { liveAnnotation: boolean };
      liveAnnotationSelectorAttributes: string[];
    };
  };
  return {
    enabled: config.features.liveAnnotation,
    selectorAttributes: config.liveAnnotationSelectorAttributes,
  };
}

it('resolves Live annotation defaults and project overrides in widget config', async () => {
  expect(await widgetConfig()).toEqual({
    enabled: true,
    selectorAttributes: ['data-testid', 'data-cy', 'data-test', 'data-qa'],
  });
  expect(
    await widgetConfig({
      enableLiveAnnotation: false,
      liveAnnotationSelectorAttributes: ['data-project'],
    })
  ).toEqual({ enabled: false, selectorAttributes: ['data-project'] });

  const { screenshot } = await settingsRepo.getAll();
  await settingsRepo.updateAll({
    screenshot: {
      ...screenshot,
      enableLiveAnnotation: false,
      liveAnnotationSelectorAttributes: ['data-instance'],
    },
  });
  settingsCacheService.invalidate();
  expect(await widgetConfig()).toEqual({ enabled: false, selectorAttributes: ['data-instance'] });
  expect(
    await widgetConfig({ enableLiveAnnotation: true, liveAnnotationSelectorAttributes: [] })
  ).toEqual({ enabled: true, selectorAttributes: ['data-instance'] });
});

it('persists resolved annotations before returning the report or triggering integrations', async () => {
  const project = await projectsRepo.create({
    name: 'Mixed capture',
    settings: { screenshot: { enableScreenRecording: true, allowRecordingMicrophone: true } },
  });
  const integration = await integrationsRepo.create({
    projectId: project.id,
    type: 'github',
    name: 'Auto-sync',
    config: { owner: 'demo', repo: 'demo', accessToken: 'unused', syncMode: 'automatic' },
  });
  const notifyNewReport = spyOn(notificationsService, 'notifyNewReport');
  const notifyReporter = spyOn(notificationsService, 'notifyReporterSubmission');
  const webhook = mock(async (_report: Report) => {});
  registerEEHooks({ ...createDefaultHooks(), onReportCreated: webhook });
  let autoSyncReport: Report | null = null;
  const queue = spyOn(syncQueueService, 'enqueue').mockImplementation(async (id) => {
    autoSyncReport = await reportsRepo.findById(id);
    return Result.ok(undefined);
  });
  const submissions: Result<Report>[] = [];
  const create = reportsService.create.bind(reportsService);
  spyOn(reportsService, 'create').mockImplementation(async (input) => {
    const result = await create(input);
    submissions.push(result);
    return result;
  });
  const save = filesRepo.create.bind(filesRepo);
  spyOn(filesRepo, 'create').mockImplementation(async (input) => {
    const pending = await reportsRepo.findById(input.reportId, { includePending: true });
    expect(pending).not.toBeNull();
    expect(pending?.annotations).toBeUndefined();
    return save(input);
  });

  const before = pageMarkGroup('before.png');
  const after = pageMarkGroup('after.png');
  const canvas = { filename: after.filename, objects: [{ type: 'rect' }] };
  const canvasWithoutFilename = { objects: [{ type: 'path' }] };
  const clip = 'recording.webm';
  const beforeAt = '2026-01-01T00:00:01.000Z';
  const afterAt = '2026-01-01T00:00:02.000Z';
  const form = new FormData();
  form.set(
    'data',
    JSON.stringify({
      title: 'Mixed media with Live annotation',
      metadata,
      mediaMetadata: [
        { filename: before.filename, capturedAt: beforeAt, recordingQuality: 'high' },
        { filename: after.filename, capturedAt: afterAt },
      ],
      annotations: {
        version: 1,
        pageMarks: [
          after,
          pageMarkGroup('rejected.png'),
          pageMarkGroup(clip),
          pageMarkGroup('missing.png'),
          pageMarkGroup('duplicate.png'),
          before,
        ],
        canvasAnnotations: [
          canvas,
          canvasWithoutFilename,
          { filename: 'rejected.png', objects: [] },
          { filename: 'duplicate.png', objects: [] },
        ],
      },
    })
  );
  const recording = await Bun.file(
    `${import.meta.dir}/fixtures/video-remux/chrome-vp9.webm`
  ).bytes();
  form.append('recording', new File([recording], clip, { type: 'video/webm' }));
  form.append('recording', new File([png], before.filename, { type: 'image/png' }));
  for (const filename of [
    before.filename,
    'rejected.png',
    after.filename,
    'duplicate.png',
    'duplicate.png',
  ]) {
    form.append(
      'media',
      new File([filename === 'rejected.png' ? 'invalid' : png], filename, { type: 'image/png' })
    );
  }
  const response = await app.request('/widget/submit', {
    method: 'POST',
    headers: { 'x-api-key': project.apiKey },
    body: form,
  });
  expect(response.status).toBe(201);
  const { reportId } = (await response.json()) as { reportId: string };
  const files = await filesRepo.findByReportId(reportId);
  expect(files.map((file) => file.type).sort()).toEqual([
    'screenshot',
    'screenshot',
    'screenshot',
    'screenshot',
    'screenshot',
    'video',
  ]);
  const beforeFile = files.find((file) => file.capturedAt === beforeAt && !file.recordingQuality)!;
  const afterFile = files.find((file) => file.capturedAt === afterAt)!;
  expect(beforeFile.filename).not.toBe(before.filename);
  expect(afterFile.filename).not.toBe(after.filename);
  const expected: ReportAnnotations = {
    version: 1,
    pageMarks: [
      { ...after, fileId: afterFile.id },
      { ...before, fileId: beforeFile.id },
    ],
    canvasAnnotations: [{ ...canvas, fileId: afterFile.id }, canvasWithoutFilename],
  };

  const submitResult = Result.unwrap(submissions[0]!);
  expect(submitResult.annotations).toEqual(expected);
  expect((await reportsRepo.findById(reportId))?.annotations).toEqual(expected);
  const detail = Result.unwrap(await reportsService.getByIdWithFiles(reportId));
  expect(detail.report.annotations).toEqual(expected);
  expect(webhook).toHaveBeenCalledWith(submitResult);
  expect(notifyNewReport).toHaveBeenCalledWith(submitResult);
  expect(notifyReporter).toHaveBeenCalledWith(submitResult);
  expect(queue).toHaveBeenCalledWith(reportId, integration.id);
  await queue.mock.results[0]?.value;
  expect(autoSyncReport).toMatchObject({ annotations: expected });
});

it('validates annotations before accepting reports with Live annotation disabled', async () => {
  const project = await projectsRepo.create({
    name: 'Disabled Live annotation',
    settings: { screenshot: { enableLiveAnnotation: false } },
  });
  const group = pageMarkGroup();
  const canvas = { filename: group.filename, objects: [{ type: 'path' }] };
  const submit = (pageMarks: unknown[]) => {
    const form = new FormData();
    form.set(
      'data',
      JSON.stringify({
        title: 'Buffered report',
        metadata,
        annotations: { version: 1, pageMarks, canvasAnnotations: [canvas] },
      })
    );
    form.append('media', new File([png], group.filename, { type: 'image/png' }));
    return app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': project.apiKey },
      body: form,
    });
  };

  const invalid = await submit([{ ...group, fileId: 'provided-by-client' }]);
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ error: 'VALIDATION_ERROR' });

  const accepted = await submit([group]);
  expect(accepted.status).toBe(201);
  const { reportId } = (await accepted.json()) as { reportId: string };
  const [file] = await filesRepo.findByReportId(reportId);
  expect((await reportsRepo.findById(reportId))?.annotations).toEqual({
    version: 1,
    canvasAnnotations: [{ ...canvas, fileId: file!.id }],
  });
});

it('retries an annotated submission after storage cleanup fails', async () => {
  const project = await projectsRepo.create({
    name: 'Retry annotation upload',
    settings: {
      screenshot: { maxVideoUploadMbPerDay: 1 },
      reporterPortal: { enabled: true, allowNewReports: false },
    },
  });
  getDb().run(
    "INSERT INTO users (id, email, name, password_hash, role) VALUES ('admin', 'admin@example.com', 'Admin', 'unused', 'admin')"
  );
  const session = await sessionsRepo.create({
    userId: 'admin',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const edit = (reportId: string) =>
    app.request(`${portalOrigin}/api/reports/${reportId}`, {
      method: 'PATCH',
      headers: {
        origin: portalOrigin,
        cookie: `session=${session.id}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ title: 'Edited by a staff member' }),
    });
  await settingsRepo.updateAll({ s3Enabled: true });
  settingsCacheService.invalidate();
  const storedPaths = new Set<string>();
  const remove = mock(async (path: string): Promise<Result<void>> => {
    storedPaths.delete(path);
    return Result.ok(undefined);
  });
  remove.mockResolvedValueOnce(Result.fail('Storage unavailable'));
  remove.mockResolvedValueOnce(Result.fail('Storage unavailable'));
  const provider: StorageProvider = {
    acceptsUploads: () => true,
    upload: async ({ key }) => {
      storedPaths.add(`s3://bucket/${key}`);
      return Result.ok({ key, url: `https://storage.example.com/${key}`, bucket: 'bucket' });
    },
    delete: remove,
    read: async () => Result.fail('unused'),
    exists: async (path) => Result.ok(storedPaths.has(path)),
    testConnection: async () => Result.ok(undefined),
    getStatus: async () => Result.ok({ enabled: true, configured: true }),
  };
  const notifyNewReport = spyOn(notificationsService, 'notifyNewReport');
  registerEEHooks({ ...createDefaultHooks(), getStorageProvider: () => provider });
  const fileCreate = spyOn(filesRepo, 'create');
  const complete = spyOn(reportsRepo, 'completeAnnotatedSubmission').mockImplementationOnce(() => {
    throw new Error('Annotation storage unavailable');
  });
  const group = pageMarkGroup();
  const video = Buffer.alloc(600 * 1024);
  Buffer.from('000000106674797069736f6d00000000', 'hex').copy(video);
  const submissionId = 'retry-annotations';
  const submit = () => {
    const form = new FormData();
    form.set(
      'data',
      JSON.stringify({
        title: 'Retry an incomplete Live annotation submission',
        metadata,
        reporterEmail: 'reporter@example.com',
        submissionId,
        annotations: { version: 1, pageMarks: [group] },
      })
    );
    form.append('media', new File([png], group.filename, { type: 'image/png' }));
    form.append('media', new File([video], 'clip.mp4', { type: 'video/mp4' }));
    return app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': project.apiKey },
      body: form,
    });
  };

  const failed = await submit();
  expect(failed.status).toBe(503);
  expect(await failed.json()).toMatchObject({ error: 'ANNOTATIONS_SAVE_FAILED' });
  const firstReportId = fileCreate.mock.calls[0]![0].reportId;
  const firstFiles = await filesRepo.findByReportId(firstReportId);
  expect(firstFiles).toHaveLength(2);
  expect(firstFiles.find((file) => file.type === 'video')?.sizeBytes).toBe(video.length);
  const pending = await reportsRepo.findById(firstReportId, { includePending: true });
  expect(pending).not.toBeNull();
  expect(pending?.annotations).toBeUndefined();
  expect(pending?.claimableEmail).toBeUndefined();
  expect((await reportsRepo.find({ projectId: project.id })).data).toEqual([]);
  expect(reporterOwnershipRepo.findByReportId(firstReportId)).toBeNull();
  expect(reporterOwnershipRepo.claimableCandidates()).toEqual([]);
  expect(reportMessagesRepo.writeContext(firstReportId)).toBeNull();
  expect((await edit(firstReportId)).status).toBe(404);
  expect(reportsService.findIdByWidgetSubmission(project.id, submissionId)).toBeNull();

  const blocked = await submit();
  expect(blocked.status).toBe(503);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(notifyNewReport).not.toHaveBeenCalled();
  expect(await filesRepo.findByReportId(firstReportId)).toEqual(firstFiles);

  const accepted = await submit();
  expect(accepted.status).toBe(201);
  const { reportId } = (await accepted.json()) as { reportId: string };
  expect(await reportsRepo.findById(firstReportId, { includePending: true })).toBeNull();
  expect(firstFiles.some((file) => storedPaths.has(file.path))).toBe(false);
  const files = await filesRepo.findByReportId(reportId);
  const file = files.find((file) => file.type === 'screenshot');
  const report = await reportsRepo.findById(reportId);
  expect(report?.claimableEmail).toBe('reporter@example.com');
  expect(report?.annotations?.pageMarks).toEqual([{ ...group, fileId: file!.id }]);
  expect(notifyNewReport).toHaveBeenCalledTimes(1);

  const duplicate = await submit();
  expect(duplicate.status).toBe(200);
  expect(await duplicate.json()).toMatchObject({ reportId, duplicate: true });
  expect(complete).toHaveBeenCalledTimes(2);
  expect(notifyNewReport).toHaveBeenCalledTimes(1);
  expect((await edit(reportId)).status).toBe(200);
});

it('counts and syncs completed reports and cleans up old pending uploads with retention disabled', async () => {
  const project = await projectsRepo.create({ name: 'Pending report retention' });
  const base = { projectId: project.id, metadata };
  const completed = await reportsRepo.create({ ...base, title: 'Completed report' });
  const abandoned = await reportsRepo.create({
    ...base,
    title: 'Old pending report',
    status: 'resolved',
    priority: 'high',
    submissionId: pendingWidgetSubmissionKey(crypto.randomUUID()),
  });
  const recent = await reportsRepo.create({
    ...base,
    title: 'Recent pending report',
    submissionId: pendingWidgetSubmissionKey(crypto.randomUUID()),
  });
  const stored = await saveFile({
    reportId: abandoned.id,
    type: 'screenshot',
    filename: 'capture.png',
    mimeType: 'image/png',
    data: png,
  });
  await filesRepo.create({ ...stored, reportId: abandoned.id, type: 'screenshot' });
  const storedPath = resolveLocalFilePath(stored.path);
  expect(await Bun.file(storedPath).exists()).toBe(true);

  const oldDate = new Date(Date.now() - 2 * 86_400_000).toISOString();
  getDb().run('UPDATE reports SET created_at = ? WHERE id IN (?, ?)', [
    oldDate,
    completed.id,
    abandoned.id,
  ]);
  await settingsRepo.updateAll({ retentionDays: 0 });

  expect((await reportsRepo.find({ projectId: project.id })).total).toBe(1);
  for (const projectId of [undefined, project.id]) {
    expect(await reportsRepo.getStats(projectId)).toMatchObject({
      total: 1,
      byStatus: { open: 1, resolved: 0 },
      byPriority: { medium: 1, high: 0 },
    });
  }
  expect(await reportsRepo.countByProject(project.id)).toBe(1);
  expect(reportsRepo.countByProjectAndStatus()).toEqual([
    { projectId: project.id, status: 'open', count: 1 },
  ]);
  expect((await reportsRepo.latestCreatedAtPerProject())[project.id]).toBe(oldDate);
  expect((await projectsRepo.findById(project.id))?.reportsCount).toBe(1);
  expect(dashboardRepo.countOpen(project.id, DEFAULT_WORKFLOW_SCOPE)).toBe(1);
  expect(await githubSyncService.getUnsyncedCount(project.id)).toBe(1);
  expect(await githubSyncService.getUnsyncedReportIds(project.id)).toEqual([completed.id]);

  expect(await cleanupService.cleanupOldReports()).toEqual({ deleted: 1, errors: 0 });
  expect(await reportsRepo.findById(abandoned.id, { includePending: true })).toBeNull();
  expect(await filesRepo.findByReportId(abandoned.id)).toEqual([]);
  expect(await Bun.file(storedPath).exists()).toBe(false);
  expect(await reportsRepo.findById(completed.id)).not.toBeNull();
  expect(await reportsRepo.findById(recent.id, { includePending: true })).not.toBeNull();
});
