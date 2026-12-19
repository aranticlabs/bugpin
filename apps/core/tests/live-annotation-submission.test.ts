import { defaultCategorySettings } from '@shared/categories';
import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { getDb } from '../src/database/database';
import { filesRepo } from '../src/database/repositories/files.repo';
import { integrationsRepo } from '../src/database/repositories/integrations.repo';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { widgetRoutes } from '../src/routes/widget/submit';
import { syncQueueService } from '../src/services/integrations/sync-queue.service';
import { notificationsService } from '../src/services/notifications.service';
import { reportsService } from '../src/services/reports.service';
import { settingsCacheService } from '../src/services/settings-cache.service';
import { createDefaultHooks } from '../src/types/ee-plugin';
import { getEEHooks, registerEEHooks } from '../src/utils/ee-hooks';
import { logger } from '../src/utils/logger';
import { Result } from '../src/utils/result';
import type { Report, Submission, ReportAnnotations, ScreenshotSettings } from '@shared/types';
import { pageMarkGroup } from './fixtures/page-marks';
import { openPortalDatabase } from './portal/helpers';

const app = new Hono().route('/widget', widgetRoutes);
const png = Buffer.from(
  '89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000A49444154789C6360000000020001E221BC330000000049454E44AE426082',
  'hex'
);
const metadata = {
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
  let autoSyncReport: Submission | null = null;
  const queue = spyOn(syncQueueService, 'enqueue').mockImplementation(async (id) => {
    autoSyncReport = await reportsRepo.findById(id);
    return Result.ok(undefined);
  });
  const submissions: Result<Submission>[] = [];
  const create = reportsService.create.bind(reportsService);
  spyOn(reportsService, 'create').mockImplementation(async (input) => {
    const result = await create(input);
    submissions.push(result);
    return result;
  });
  const save = filesRepo.create.bind(filesRepo);
  spyOn(filesRepo, 'create').mockImplementation(async (input) => {
    expect((await reportsRepo.findById(input.reportId))?.annotations).toBeUndefined();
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

it('keeps and dispatches a submission when the annotation write fails', async () => {
  const project = await projectsRepo.create({ name: 'Annotation write failure' });
  const integration = await integrationsRepo.create({
    projectId: project.id,
    type: 'github',
    name: 'Auto-sync',
    config: { owner: 'demo', repo: 'demo', accessToken: 'unused', syncMode: 'automatic' },
  });
  const webhook = mock(async (_report: Report) => {});
  registerEEHooks({ ...createDefaultHooks(), onReportCreated: webhook });
  const notifyNewReport = spyOn(notificationsService, 'notifyNewReport');
  const notifyReporter = spyOn(notificationsService, 'notifyReporterSubmission');
  const errorLog = spyOn(logger, 'error');
  let autoSyncReport: Submission | null = null;
  const queue = spyOn(syncQueueService, 'enqueue').mockImplementation(async (id) => {
    autoSyncReport = await reportsRepo.findById(id);
    return Result.ok(undefined);
  });
  const submissions: Result<Submission>[] = [];
  const create = reportsService.create.bind(reportsService);
  spyOn(reportsService, 'create').mockImplementation(async (input) => {
    const result = await create(input);
    submissions.push(result);
    return result;
  });
  const submissionId = 'retry-annotations';
  const applyUpdate = reportsRepo.applyUpdate.bind(reportsRepo);
  const write = spyOn(reportsRepo, 'applyUpdate').mockImplementationOnce((id, updates) => {
    expect(reportsRepo.findIdBySubmission(project.id, submissionId)).toBe(id);
    applyUpdate(id, updates);
    throw new Error('Annotation storage unavailable');
  });
  const group = pageMarkGroup();
  const submit = () => {
    const form = new FormData();
    form.set(
      'data',
      JSON.stringify({
        title: 'Keep report with a failed Live annotation write',
        metadata,
        submissionId,
        annotations: { version: 1, pageMarks: [group] },
      })
    );
    form.append('media', new File([png], group.filename, { type: 'image/png' }));
    return app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': project.apiKey },
      body: form,
    });
  };

  const accepted = await submit();
  expect(accepted.status).toBe(201);
  const { reportId } = (await accepted.json()) as { reportId: string };
  const submitResult = Result.unwrap(submissions[0]!);
  expect(submitResult.id).toBe(reportId);
  expect(submitResult.annotations).toBeUndefined();
  expect(getDb().query('SELECT annotations FROM reports WHERE id = ?').get(reportId)).toEqual({
    annotations: null,
  });
  const files = await filesRepo.findByReportId(reportId);
  expect(files).toHaveLength(1);
  expect(files[0]?.type).toBe('screenshot');
  expect(errorLog).toHaveBeenCalledWith(
    'Failed to store submitted annotations',
    'Annotation storage unavailable',
    { reportId }
  );
  expect(webhook).toHaveBeenCalledWith(submitResult);
  expect(notifyNewReport).toHaveBeenCalledWith(submitResult);
  expect(notifyReporter).toHaveBeenCalledWith(submitResult);
  expect(queue).toHaveBeenCalledWith(reportId, integration.id);
  await queue.mock.results[0]?.value;
  expect(autoSyncReport).toMatchObject({ id: reportId, annotations: undefined });
  expect(notifyNewReport).toHaveBeenCalledTimes(1);

  const duplicate = await submit();
  expect(duplicate.status).toBe(200);
  expect(await duplicate.json()).toMatchObject({ reportId, duplicate: true });
  expect(write).toHaveBeenCalledTimes(1);
  expect(notifyNewReport).toHaveBeenCalledTimes(1);
});

it('requires accepted media and persists only notes and marker positions for a private category', async () => {
  const categories = defaultCategorySettings();
  const feature = categories.categories.find((category) => category.preset === 'feature-request')!;
  feature.public = true;
  feature.fields.media = 'required';
  const project = await projectsRepo.create({ name: 'Features', settings: { categories } });
  const group = pageMarkGroup();
  const broken = new File(['invalid content'], 'bad.png', { type: 'image/png' });
  const capture = new File([png], group.filename, { type: 'image/png' });
  const submit = (...files: File[]) => {
    const form = new FormData();
    form.set(
      'data',
      JSON.stringify({
        title: 'Search by tag',
        categoryId: feature.id,
        metadata: { ...metadata, referrer: 'https://private.example', timezone: 'Europe/Berlin' },
        annotations: { version: 1, pageMarks: [group] },
      })
    );
    for (const file of files) form.append('media', file);
    return app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': project.apiKey },
      body: form,
    });
  };
  expect((await submit()).status).toBe(400);
  expect((await submit(broken)).status).toBe(400);
  expect((await reportsRepo.find({ projectId: project.id })).total).toBe(0);
  const response = await submit(broken, capture);
  expect(response.status).toBe(201);
  const { reportId } = (await response.json()) as { reportId: string };
  const files = await filesRepo.findByReportId(reportId);
  expect(files).toHaveLength(1);
  const stored = await reportsRepo.findById(reportId);
  expect(stored?.metadata).toEqual({ timestamp: expect.any(String) });
  expect(stored?.metadata.timestamp).not.toBe(metadata.timestamp);
  const { number, note, rect } = group.marks[0]!;
  expect(stored?.annotations).toEqual({
    version: 1,
    pageMarks: [
      { filename: group.filename, fileId: files[0]!.id, marks: [{ number, note, rect }] },
    ],
  });
});
