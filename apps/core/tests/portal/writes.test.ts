import { categoriesRepo } from '../../src/database/repositories/categories.repo';
import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { readdirSync } from 'node:fs';
import { getDb } from '../../src/database/database';
import { projectsRepo } from '../../src/database/repositories/projects.repo';
import { reportsRepo } from '../../src/database/repositories/reports.repo';
import { filesRepo } from '../../src/database/repositories/files.repo';
import { reportHistoryRepo } from '../../src/database/repositories/report-history.repo';
import { reporterOwnershipRepo } from '../../src/database/repositories/reporter-ownership.repo';
import { reporterAuthService } from '../../src/services/reporter-auth.service';
import { portalSubmissionsService } from '../../src/services/portal-submissions.service';
import { reportMessagesService } from '../../src/services/report-messages.service';
import { notificationsService } from '../../src/services/notifications.service';
import { githubSyncService } from '../../src/services/integrations/github-sync.service';
import { syncQueueService } from '../../src/services/integrations/sync-queue.service';
import { settingsRepo } from '../../src/database/repositories/settings.repo';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { clearAllRateLimits } from '../../src/middleware/rate-limit';
import { acquireUploadSlot, resetUploadSlots } from '../../src/utils/upload-concurrency';
import { getEEHooks } from '../../src/utils/ee-hooks';
import { config } from '../../src/config';
import { portalReportsService } from '../../src/services/portal-reports.service';
import { Result } from '../../src/utils/result';
import type {
  PortalMessage,
  PortalReportDetail,
} from '../../../../packages/shared/src/portal-types';
import type { ReporterPortalLimits, ProjectSettings } from '../../../../packages/shared/src/types';
import { cloneDefaultWorkflowSettings } from '../../../../packages/shared/src/workflow';
import { createPortalTestApp, openPortalDatabase, portalOrigin, portalPost } from './helpers';

let close: () => void;
let app: ReturnType<typeof createPortalTestApp>;
let reporterId: string;
let cookie: string;
let projectId: string;
let reportId: string;
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const past = '2026-01-01T00:00:00.000Z';

beforeEach(async () => {
  close = await openPortalDatabase();
  await settingsRepo.updateAll({ smtpEnabled: false });
  settingsCacheService.invalidate();
  app = createPortalTestApp();
  const token = Result.unwrap(reporterAuthService.mintLoginToken('owner@example.com', 'request'));
  const session = Result.unwrap(reporterAuthService.exchange(token.secret));
  reporterId = session.reporter.id;
  cookie = `__Host-bugpin_reporter_session=${session.sessionSecret}`;
  getDb().run("UPDATE reporters SET display_name = 'Owner display', locale = 'de' WHERE id = ?", [
    reporterId,
  ]);
  getDb().run(
    "INSERT INTO users (id, name, email, password_hash, role) VALUES ('staff', 'Staff', 'staff@example.com', 'hash', 'admin')"
  );
  projectId = (
    await projectsRepo.create({
      name: 'Owned project',
      settings: {
        reporterPortal: { enabled: true, allowNewReports: true },
        defaultAssigneeUserId: 'staff',
      },
    })
  ).id;
  reportId = (
    await reportsRepo.create({
      projectId,
      title: 'Original report',
      description: 'Original description',
      priority: 'highest',
      assignedTo: 'staff',
      metadata: { timestamp: past },
    })
  ).id;
  reporterOwnershipRepo.setOwner(reportId, reporterId, null);
  getDb().run('UPDATE reports SET updated_at = ?, last_reporter_activity_at = NULL WHERE id = ?', [
    past,
    reportId,
  ]);
  spyOn(notificationsService, 'notifyReporterActivity').mockResolvedValue();
  spyOn(notificationsService, 'notifyNewReport').mockResolvedValue();
  spyOn(notificationsService, 'notifyAssignment').mockResolvedValue();
  spyOn(notificationsService, 'notifyReporterAssignment').mockResolvedValue();
  spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue(null);
});
afterEach(async () => {
  await tick();
  mock.restore();
  resetUploadSlots();
  close();
});
function tick() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}
async function limits(update: Partial<ReporterPortalLimits>) {
  const settings = await settingsCacheService.getAll();
  await settingsRepo.updateAll({
    reporterPortalLimits: { ...settings.reporterPortalLimits, ...update },
  });
  settingsCacheService.invalidate();
  clearAllRateLimits();
}
function submit(fields: Record<string, string> = {}, files: File[] = []) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    projectId,
    title: 'New feedback',
    description: 'Submitted description',
    ...fields,
  }))
    form.set(key, value);
  for (const file of files) form.append('files[]', file);
  return multipart('/reports', form);
}
function multipart(path: string, form: FormData) {
  return app.request(`${portalOrigin}/api/portal${path}`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: portalOrigin, 'X-BugPin-Portal': '1' },
    body: form,
  });
}
function reply(body: unknown = { body: 'Reporter reply' }) {
  return portalPost(app, `/reports/${reportId}/messages`, body, cookie);
}
function image(bytes = png) {
  return new File([bytes], 'picture.png', { type: 'image/png' });
}
function diskFiles() {
  return readdirSync(config.dataDir, { recursive: true }).filter((path) =>
    String(path).endsWith('.png')
  );
}
function count(table: string) {
  return getDb().query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n;
}
async function project(settings: ProjectSettings) {
  await projectsRepo.update(projectId, { settings });
}

it('creates owner-attributed feedback with original content, safe metadata, default assignment, and a neutral creation history', async () => {
  const createdHook = spyOn(getEEHooks(), 'onReportCreated').mockResolvedValue();
  const response = await submit({}, [image()]);
  expect(response.status).toBe(201);
  const dto = ((await response.json()) as { report: PortalReportDetail }).report;
  expect(dto).toMatchObject({
    title: 'New feedback',
    description: 'Submitted description',
    status: 'open',
    assigneeName: 'Staff',
    messages: [],
    canReply: true,
  });
  expect(dto.files).toHaveLength(1);
  const saved = (await reportsRepo.findById(dto.id))!;
  expect(saved).toMatchObject({
    source: 'portal',
    categoryId: 'bug-report',
    originalCategoryLabel: 'Bug Report',
    reporterId,
    reporterEmail: 'owner@example.com',
    reporterName: 'Owner display',
    reporterLocale: 'de',
    originalDescription: 'Submitted description',
    priority: 'medium',
    assignedTo: 'staff',
  });
  expect(saved.metadata).toEqual({ timestamp: saved.createdAt, portal: true });
  expect(saved.lastReporterActivityAt).toBe(saved.createdAt);
  expect(saved.updatedAt).toBe(saved.createdAt);
  expect(
    getDb()
      .query(
        'SELECT action, user_id, old_value, new_value FROM report_history WHERE report_id = ? ORDER BY rowid'
      )
      .all(dto.id)
  ).toEqual([
    { action: 'created', user_id: null, old_value: null, new_value: null },
    { action: 'assignee_changed', user_id: null, old_value: null, new_value: 'staff' },
  ]);
  expect((await filesRepo.findByReportId(dto.id))[0]).toMatchObject({
    uploadedByReporterId: reporterId,
    messageId: null,
  });
  await tick();
  expect(notificationsService.notifyReporterActivity).toHaveBeenCalledTimes(1);
  expect(notificationsService.notifyNewReport).not.toHaveBeenCalled();
  expect(notificationsService.notifyAssignment).toHaveBeenCalledTimes(1);
  expect(notificationsService.notifyAssignment).toHaveBeenCalledWith(
    expect.objectContaining({ id: dto.id }),
    'staff'
  );
  expect(notificationsService.notifyReporterAssignment).toHaveBeenCalledTimes(1);
  expect(notificationsService.notifyReporterAssignment).toHaveBeenCalledWith(
    expect.objectContaining({ id: dto.id }),
    undefined,
    'staff'
  );
  expect(createdHook).toHaveBeenCalledWith(
    expect.objectContaining({ id: dto.id, source: 'portal' })
  );
  expect(JSON.stringify(dto)).not.toContain('owner@example.com');
  expect(JSON.stringify(dto)).not.toContain(config.dataDir);
});

it('uses the portal title limit without expanding the existing staff creation limit', async () => {
  for (const title of ['abc', 'x'.repeat(501)]) expect((await submit({ title })).status).toBe(400);
  expect((await submit({ title: 'x'.repeat(500) })).status).toBe(201);
  expect((await submit({ title: 'four' })).status).toBe(201);
  expect((await submit({ description: 'x'.repeat(10001) })).status).toBe(400);
  const { reportsService } = await import('../../src/services/reports.service');
  expect(
    (await reportsService.createManual({ projectId, title: 'x'.repeat(201) }, 'staff')).success
  ).toBe(false);
});

it('rejects forged identity, control fields, unknown projects, and projects without an existing owned report', async () => {
  for (const key of [
    'reporterId',
    'reporterEmail',
    'reporterName',
    'reporterLocale',
    'status',
    'priority',
    'assignedTo',
    'source',
    'metadata',
  ]) {
    clearAllRateLimits();
    expect((await submit({ [key]: 'forged' })).status).toBe(400);
  }
  clearAllRateLimits();
  const other = await projectsRepo.create({
    name: 'No ownership',
    settings: { reporterPortal: { enabled: true, allowNewReports: true } },
  });
  for (const id of ['unknown', other.id])
    expect((await submit({ projectId: id })).status).toBe(404);
  for (const reporterPortal of [
    { enabled: false, allowNewReports: true },
    { enabled: true, allowNewReports: false },
  ]) {
    await project({ reporterPortal });
    expect((await submit()).status).toBe(404);
  }
  expect(count('reports')).toBe(1);
});

it('posts safe reporter messages for every replyable status without altering report fields or original attachments', async () => {
  const hook = spyOn(getEEHooks(), 'onReportMessageCreated').mockResolvedValue();
  for (const status of ['open', 'in_progress', 'resolved'] as const) {
    await reportsRepo.update(reportId, { status });
    const response = await reply({ body: '  Reply text  ' });
    expect(response.status).toBe(201);
    const dto = ((await response.json()) as { message: PortalMessage }).message;
    expect(dto).toEqual({
      id: expect.any(String),
      authorKind: 'reporter',
      authorName: 'Owner display',
      isOwn: true,
      isPreviousReporter: false,
      body: 'Reply text',
      files: [],
      createdAt: expect.any(String),
    });
    const saved = (await reportsRepo.findById(reportId))!;
    expect(saved).toMatchObject({
      status,
      priority: 'highest',
      assignedTo: 'staff',
      title: 'Original report',
      description: 'Original description',
      originalDescription: 'Original description',
    });
    expect(saved.updatedAt).toBe(dto.createdAt);
    expect(Date.parse(saved.lastReporterActivityAt!)).toBeGreaterThanOrEqual(
      Date.parse(dto.createdAt)
    );
    expect(await filesRepo.findByReportId(reportId)).toEqual([]);
  }
  await tick();
  expect(hook).toHaveBeenCalledTimes(3);
  expect(notificationsService.notifyReporterActivity).toHaveBeenCalledTimes(3);
  expect(githubSyncService.getAutoSyncIntegration).not.toHaveBeenCalled();
});

it('accepts files-only messages and rejects empty, long, forged, or excessive attachment messages', async () => {
  for (const body of [
    { body: '   ' },
    { body: 'x'.repeat(5001) },
    { body: 'valid', authorKind: 'staff' },
  ])
    expect((await reply(body)).status).toBe(400);
  const form = new FormData();
  form.append('files[]', image());
  const response = await multipart(`/reports/${reportId}/messages`, form);
  expect(response.status).toBe(201);
  const dto = ((await response.json()) as { message: PortalMessage }).message;
  expect(dto.body).toBe('');
  expect(dto.files).toHaveLength(1);
  expect(dto.files[0].url).toBe(`/api/v2/portal/reports/${reportId}/files/${dto.files[0].id}`);
  const excessive = new FormData();
  for (let i = 0; i < 6; i++) excessive.append('files[]', image());
  expect((await multipart(`/reports/${reportId}/messages`, excessive)).status).toBe(400);
  expect(
    (
      await submit(
        {},
        Array.from({ length: 6 }, () => image())
      )
    ).status
  ).toBe(400);
  expect(count('report_messages')).toBe(1);
});

it('returns closed, messaging-disabled, unauthorized, and missing errors without writing messages', async () => {
  await reportsRepo.update(reportId, { status: 'closed' });
  expect((await reply()).status).toBe(409);
  await reportsRepo.update(reportId, { status: 'open' });
  await project({
    reporterPortal: { enabled: true, allowNewReports: true },
    reporterNotifications: { messagingEnabled: false },
  });
  expect((await reply()).status).toBe(403);
  await project({ reporterPortal: { enabled: false, allowNewReports: true } });
  expect((await reply()).status).toBe(404);
  await project({ reporterPortal: { enabled: true, allowNewReports: true } });
  reporterOwnershipRepo.setOwner(reportId, null, null);
  expect((await reply()).status).toBe(404);
  getDb().run('UPDATE reporter_sessions SET revoked_at = ? WHERE reporter_id = ?', [
    new Date().toISOString(),
    reporterId,
  ]);
  expect((await reply()).status).toBe(401);
  expect((await submit()).status).toBe(401);
  expect(count('report_messages')).toBe(0);
});

it('rejects reporter replies for a custom closed-category status', async () => {
  const workflow = cloneDefaultWorkflowSettings();
  workflow.statuses.push({
    id: 'wont_fix',
    label: "Won't fix",
    category: 'closed',
    color: 'rose',
    icon: 'archive',
  });
  await project({ reporterPortal: { enabled: true, allowNewReports: true }, workflow });
  await reportsRepo.update(reportId, { status: 'wont_fix' });
  expect((await reply()).status).toBe(409);
  expect(count('report_messages')).toBe(0);
});

it('enforces live per-reporter minute/day message and hour/day submission limits', async () => {
  for (const setting of ['messagesPerReporterPerMinute', 'messagesPerReporterPerDay'] as const) {
    await limits({
      messagesPerReporterPerMinute: 10,
      messagesPerReporterPerDay: 100,
      [setting]: 1,
    });
    expect((await reply()).status).toBe(201);
    const denied = await reply();
    expect(denied.status).toBe(429);
    expect(((await denied.json()) as { error: string }).error).toBe('RATE_LIMITED');
  }
  for (const setting of [
    'submissionsPerReporterPerHour',
    'submissionsPerReporterPerDay',
  ] as const) {
    await limits({
      submissionsPerReporterPerHour: 5,
      submissionsPerReporterPerDay: 20,
      [setting]: 1,
    });
    expect((await submit()).status).toBe(201);
    expect((await submit()).status).toBe(429);
  }
});

it('rejects oversized bodies, invalid signatures and MIME types before persistence', async () => {
  const headers = {
    Cookie: cookie,
    Origin: portalOrigin,
    'X-BugPin-Portal': '1',
    'content-type': 'multipart/form-data; boundary=boundary',
    'content-length': '9999999999',
  };
  for (const path of ['/reports', `/reports/${reportId}/messages`])
    expect(
      (
        await app.request(`${portalOrigin}/api/portal${path}`, {
          method: 'POST',
          headers,
          body: 'small',
        })
      ).status
    ).toBe(413);
  for (const upload of [
    new File(['bad'], 'bad.png', { type: 'image/png' }),
    new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' }),
  ]) {
    expect((await submit({}, [upload])).status).toBe(400);
    const form = new FormData();
    form.append('files[]', upload);
    expect((await multipart(`/reports/${reportId}/messages`, form)).status).toBe(400);
  }
  expect(count('files')).toBe(0);
  expect(count('reports')).toBe(1);
  expect(diskFiles()).toEqual([]);
});

it('rolls back reports, files, history, and activity when an insert fails', async () => {
  const before = count('report_history');
  const failHistory = spyOn(reportHistoryRepo, 'insert').mockImplementation(() => {
    throw new Error('Storage failure');
  });
  expect((await submit({}, [image()])).status).toBe(500);
  expect(count('reports')).toBe(1);
  expect(count('files')).toBe(0);
  expect(count('report_history')).toBe(before);
  expect(diskFiles()).toEqual([]);
  failHistory.mockRestore();
  spyOn(filesRepo, 'insert').mockImplementation(() => {
    throw new Error('Storage failure');
  });
  const form = new FormData();
  form.append('files[]', image());
  expect((await multipart(`/reports/${reportId}/messages`, form)).status).toBe(500);
  expect(count('report_messages')).toBe(0);
  expect((await reportsRepo.findById(reportId))!.updatedAt).toBe(past);
  expect(diskFiles()).toEqual([]);
});

it('rechecks access and size limits after file staging and leaves no partial report', async () => {
  for (const change of ['ownership', 'allow-new', 'size'] as const) {
    await project({ reporterPortal: { enabled: true, allowNewReports: true } });
    reporterOwnershipRepo.setOwner(reportId, reporterId, null);
    const upload = image();
    spyOn(upload, 'arrayBuffer').mockImplementation(async () => {
      if (change === 'ownership') reporterOwnershipRepo.setOwner(reportId, null, null);
      if (change === 'allow-new')
        await project({ reporterPortal: { enabled: true, allowNewReports: false } });
      if (change === 'size')
        await project({
          reporterPortal: { enabled: true, allowNewReports: true },
          uploadLimits: { maxImageUploadSizeMb: 0.000001 },
        });
      return png.buffer.slice(0) as ArrayBuffer;
    });
    const result = await portalSubmissionsService.create(
      reporterId,
      { projectId, title: 'Stale upload' },
      [upload]
    );
    expect(result.success).toBe(false);
    expect(count('reports')).toBe(1);
    expect(count('files')).toBe(0);
    expect(diskFiles()).toEqual([]);
  }
});

it('keeps the reporter daily upload cap atomic across concurrent new feedback and replies, including reassigned reports', async () => {
  await limits({ uploadMbPerReporterPerDay: 1 });
  const bytes = new Uint8Array(600 * 1024);
  bytes.set(png);
  const form = new FormData();
  form.set('body', 'Concurrent reply');
  form.append('files[]', image(bytes));
  const responses = await Promise.all([
    submit({}, [image(bytes)]),
    multipart(`/reports/${reportId}/messages`, form),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([201, 413]);
  const deniedResponse = responses.find((response) => response.status === 413)!;
  expect(((await deniedResponse.json()) as { error: string }).error).toBe('UPLOAD_QUOTA_EXCEEDED');
  expect(count('files')).toBe(1);
  const uploader = getDb().query<{ id: string }, []>('SELECT report_id AS id FROM files').get()!;
  reporterOwnershipRepo.setOwner(uploader.id, null, null);
  reporterOwnershipRepo.setOwner(reportId, reporterId, null);
  const denied = await reportMessagesService.sendReporter(reportId, reporterId, 'Another reply', [
    image(bytes),
  ]);
  expect(denied.success).toBe(false);
  if (!denied.success) expect(denied.code).toBe('UPLOAD_QUOTA_EXCEEDED');
  expect(diskFiles()).toHaveLength(1);
});

it('enforces the shared project video budget across feedback and replies', async () => {
  await project({
    reporterPortal: { enabled: true, allowNewReports: true },
    uploadLimits: { maxVideoUploadMbPerDay: 1 },
  });
  const bytes = new Uint8Array(600 * 1024);
  bytes.set([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]);
  const upload = () => new File([bytes], 'clip.mp4', { type: 'video/mp4' });
  const results = await Promise.all([
    portalSubmissionsService.create(reporterId, { projectId, title: 'Video feedback' }, [upload()]),
    reportMessagesService.sendReporter(reportId, reporterId, 'Video reply', [upload()]),
  ]);
  expect(results.filter((result) => result.success)).toHaveLength(1);
  expect(results.filter((result) => !result.success).map((result) => result.code)).toEqual([
    'VIDEO_QUOTA_EXCEEDED',
  ]);
});

it('preserves committed feedback when notification delivery fails and queues configured issue sync once', async () => {
  spyOn(notificationsService, 'notifyReporterActivity').mockRejectedValue(
    new Error('Delivery failed')
  );
  spyOn(getEEHooks(), 'onReportCreated').mockRejectedValue(new Error('Webhook failed'));
  spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue({
    id: 'integration',
  } as Awaited<ReturnType<typeof githubSyncService.getAutoSyncIntegration>>);
  const enqueue = spyOn(syncQueueService, 'enqueue').mockResolvedValue(Result.ok(undefined));
  const response = await submit();
  expect(response.status).toBe(201);
  const dto = ((await response.json()) as { report: PortalReportDetail }).report;
  await tick();
  expect(await reportsRepo.findById(dto.id)).not.toBeNull();
  expect(enqueue).toHaveBeenCalledWith(dto.id, 'integration');
});

it('normalizes optional descriptions before storing submitted and original content', async () => {
  for (const [input, expected] of [
    ['   \n\t ', null],
    ['  Useful description \n ', 'Useful description'],
  ] as const) {
    const response = await submit({ description: input });
    expect(response.status).toBe(201);
    const dto = ((await response.json()) as { report: PortalReportDetail }).report;
    expect(dto.description).toBe(expected);
    const saved = (await reportsRepo.findById(dto.id))!;
    expect(saved.description ?? null).toBe(expected);
    expect(saved.originalDescription ?? null).toBe(expected);
  }
});

it('omits assignment effects when no default assignee is eligible', async () => {
  await project({
    reporterPortal: { enabled: true, allowNewReports: true },
    defaultAssigneeUserId: 'staff',
  });
  getDb().run("UPDATE users SET is_active = 0 WHERE id = 'staff'");
  const response = await submit();
  expect(response.status).toBe(201);
  const dto = ((await response.json()) as { report: PortalReportDetail }).report;
  await tick();
  expect(
    getDb().query('SELECT action FROM report_history WHERE report_id = ?').all(dto.id)
  ).toEqual([{ action: 'created' }]);
  expect(notificationsService.notifyAssignment).not.toHaveBeenCalled();
  expect(notificationsService.notifyReporterAssignment).not.toHaveBeenCalled();
  expect(notificationsService.notifyReporterActivity).toHaveBeenCalledTimes(1);
});

it('rolls back creation if assignment history fails and never sends assignment notifications', async () => {
  const insert = reportHistoryRepo.insert;
  spyOn(reportHistoryRepo, 'insert').mockImplementation((entry) => {
    if (entry.action === 'assignee_changed') throw new Error('History unavailable');
    return insert(entry);
  });
  expect((await submit({}, [image()])).status).toBe(500);
  await tick();
  expect(count('reports')).toBe(1);
  expect(count('files')).toBe(0);
  expect(count('report_history')).toBe(0);
  expect(diskFiles()).toEqual([]);
  expect(notificationsService.notifyAssignment).not.toHaveBeenCalled();
  expect(notificationsService.notifyReporterAssignment).not.toHaveBeenCalled();
  expect(notificationsService.notifyReporterActivity).not.toHaveBeenCalled();
});

for (const usedBytes of [1024 * 1024, 768 * 1024]) {
  it(`rejects pre-buffer uploads against remaining quota after ${usedBytes} bytes for submissions and replies`, async () => {
    await limits({ uploadMbPerReporterPerDay: 1 });
    await project({
      reporterPortal: { enabled: true, allowNewReports: true },
      uploadLimits: { maxImageUploadSizeMb: 50, maxVideoUploadSizeMb: 100 },
    });
    await filesRepo.create({
      reportId,
      type: 'screenshot',
      filename: 'existing.png',
      path: 'existing.png',
      mimeType: 'image/png',
      sizeBytes: usedBytes,
      uploadedByReporterId: reporterId,
    });
    const maximum = 1024 * 1024 - usedBytes + 64 * 1024;
    expect(Result.unwrap(await portalSubmissionsService.uploadBodyLimit(reporterId))).toEqual({
      maxSize: maximum,
      errorCode: 'UPLOAD_QUOTA_EXCEEDED',
    });
    expect(
      Result.unwrap(await reportMessagesService.uploadBodyLimit(reportId, reporterId))
    ).toEqual({
      maxSize: maximum,
      errorCode: 'UPLOAD_QUOTA_EXCEEDED',
    });
    expect(Result.unwrap(await reportMessagesService.uploadBodyLimit(reportId))).toEqual({
      maxSize: 500 * 1024 * 1024 + 64 * 1024,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
    const parse = spyOn(Request.prototype, 'formData');
    for (const path of ['/reports', `/reports/${reportId}/messages`]) {
      for (const contentLength of [true, false]) {
        let pulls = 0;
        let stop: () => void = () => {};
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            stop = () => controller.close();
          },
          pull(controller) {
            pulls++;
            controller.enqueue(new Uint8Array(16 * 1024));
          },
        });
        const request = new Request(`${portalOrigin}/api/portal${path}`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            Origin: portalOrigin,
            'X-BugPin-Portal': '1',
            'content-type': 'multipart/form-data; boundary=boundary',
            ...(contentLength ? { 'content-length': String(maximum + 1) } : {}),
          },
          body,
        });
        const response = await app.request(request);
        expect(response.status).toBe(413);
        expect(await response.json()).toMatchObject({
          success: false,
          error: 'UPLOAD_QUOTA_EXCEEDED',
        });
        expect(parse).not.toHaveBeenCalled();
        expect(pulls).toBeLessThanOrEqual(contentLength ? 1 : Math.ceil(maximum / (16 * 1024)) + 2);
        stop();
      }
    }
    expect(count('files')).toBe(1);
    expect(count('reports')).toBe(1);
    expect(count('report_messages')).toBe(0);
  });
}

it.each([
  [4, 'UPLOAD_QUOTA_EXCEEDED'],
  [5, 'PAYLOAD_TOO_LARGE'],
  [6, 'PAYLOAD_TOO_LARGE'],
] as const)(
  'reports the binding feedback and reply upload limit with a %s MB daily quota',
  async (quota, error) => {
    await limits({ uploadMbPerReporterPerDay: quota });
    await project({
      reporterPortal: { enabled: true, allowNewReports: true },
      uploadLimits: { maxImageUploadSizeMb: 1, maxVideoUploadSizeMb: 1 },
    });
    const limit = Result.unwrap(await reportMessagesService.uploadBodyLimit(reportId, reporterId));
    expect(limit).toEqual({
      maxSize: Math.min(5, quota) * 1024 * 1024 + 64 * 1024,
      errorCode: error,
    });
    expect(Result.unwrap(await portalSubmissionsService.uploadBodyLimit(reporterId))).toEqual(
      limit
    );
    for (const [path, contentType] of [
      ['/reports', 'multipart/form-data; boundary=boundary'],
      [`/reports/${reportId}/messages`, 'multipart/form-data; boundary=boundary'],
      [`/reports/${reportId}/messages`, 'application/json'],
    ]) {
      const response = await app.request(`${portalOrigin}/api/portal${path}`, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: portalOrigin,
          'X-BugPin-Portal': '1',
          'content-type': contentType,
          'content-length': String(limit.maxSize + 1),
        },
        body: 'x',
      });
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({
        error: contentType.startsWith('multipart/') ? error : 'PAYLOAD_TOO_LARGE',
      });
    }
  }
);

it('rejects duplicate multipart scalars before report or message service writes', async () => {
  const create = spyOn(portalSubmissionsService, 'create');
  const send = spyOn(reportMessagesService, 'sendReporter');
  for (const identical of [true, false]) {
    for (const field of ['body', 'projectId', 'title', 'description']) {
      clearAllRateLimits();
      const form = new FormData();
      const isReply = field === 'body';
      if (isReply) form.set('body', 'Reply text');
      else {
        form.set('projectId', projectId);
        form.set('title', 'New feedback');
        form.set('description', 'Description');
      }
      form.append(field, identical ? String(form.get(field)) : 'Another value');
      form.append('files[]', image());
      const response = await multipart(
        isReply ? `/reports/${reportId}/messages` : '/reports',
        form
      );
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toBe('VALIDATION_ERROR');
    }
  }
  expect(create).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(count('reports')).toBe(1);
  expect(count('report_messages')).toBe(0);
  expect(count('files')).toBe(0);
  expect(diskFiles()).toEqual([]);
});

it('returns structured payload-too-large errors when multipart parsing raises BodyLimitError', async () => {
  const parse = spyOn(Request.prototype, 'formData').mockRejectedValue(
    Object.assign(new Error('Payload too large'), { name: 'BodyLimitError' })
  );
  const create = spyOn(portalSubmissionsService, 'create');
  const send = spyOn(reportMessagesService, 'sendReporter');
  for (const path of ['/reports', `/reports/${reportId}/messages`]) {
    const form = new FormData();
    form.set('body', 'Reply');
    const response = await multipart(path, form);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ success: false, error: 'PAYLOAD_TOO_LARGE' });
  }
  expect(parse).toHaveBeenCalledTimes(2);
  expect(create).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(count('reports')).toBe(1);
  expect(count('report_messages')).toBe(0);
  expect(count('files')).toBe(0);
});

it('rejects real chunked multipart overflows without persisting reports, messages, or files', async () => {
  await limits({ uploadMbPerReporterPerDay: 1 });
  await filesRepo.create({
    reportId,
    type: 'screenshot',
    filename: 'existing.png',
    path: 'existing.png',
    mimeType: 'image/png',
    sizeBytes: 1024 * 1024,
    uploadedByReporterId: reporterId,
  });
  for (const path of ['/reports', `/reports/${reportId}/messages`]) {
    const form = new FormData();
    form.set('projectId', projectId);
    form.set('title', 'New feedback');
    form.set('body', 'Reply');
    const bytes = new Uint8Array(80 * 1024);
    bytes.set(png);
    form.append('files[]', image(bytes));
    const encoded = new Request(`${portalOrigin}/api/portal${path}`, {
      method: 'POST',
      body: form,
    });
    const reader = encoded.body!.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const chunk = await reader.read();
        if (chunk.done) controller.close();
        else controller.enqueue(chunk.value);
      },
      async cancel() {
        await reader.cancel();
      },
    });
    const response = await app.request(
      new Request(encoded.url, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: portalOrigin,
          'X-BugPin-Portal': '1',
          'content-type': encoded.headers.get('content-type')!,
          'transfer-encoding': 'chunked',
        },
        body,
      })
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'UPLOAD_QUOTA_EXCEEDED',
    });
    await reader.cancel();
  }
  expect(count('reports')).toBe(1);
  expect(count('report_messages')).toBe(0);
  expect(count('files')).toBe(1);
  expect(diskFiles()).toEqual([]);
});

it('caps upload slots per reporter and globally and releases each slot only once', () => {
  const first = acquireUploadSlot('a')!;
  const second = acquireUploadSlot('a')!;
  expect(acquireUploadSlot('a')).toBeNull();
  first();
  first();
  const third = acquireUploadSlot('a')!;
  expect(acquireUploadSlot('a')).toBeNull();
  second();
  third();
  const held = Array.from({ length: 10 }, (_, index) => acquireUploadSlot(`key-${index}`, 2, 10));
  expect(held.every((release) => release !== null)).toBe(true);
  expect(acquireUploadSlot('other', 2, 10)).toBeNull();
  held[0]!();
  const freed = acquireUploadSlot('other', 2, 10);
  expect(freed).not.toBeNull();
  freed!();
  for (const release of held) release!();
});

it('refuses a third concurrent upload from one reporter and frees slots when uploads end', async () => {
  const held: Array<{ fail: () => void; response: Promise<Response> }> = [];
  for (const path of ['/reports', `/reports/${reportId}/messages`]) {
    let fail: () => void = () => {};
    let reading: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      reading = resolve;
    });
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          fail = () => controller.error(new Error('client went away'));
        },
        pull() {
          reading();
          return new Promise<void>(() => {});
        },
      },
      { highWaterMark: 0 }
    );
    const response = app.request(
      new Request(`${portalOrigin}/api/portal${path}`, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: portalOrigin,
          'X-BugPin-Portal': '1',
          'content-type': 'multipart/form-data; boundary=boundary',
          'content-length': '1024',
        },
        body,
      })
    );
    held.push({ fail, response: Promise.resolve(response) });
    await started;
  }
  try {
    for (const response of [submit(), multipart(`/reports/${reportId}/messages`, new FormData())]) {
      const refused = await response;
      expect(refused.status).toBe(429);
      expect(await refused.json()).toEqual({
        success: false,
        error: 'RATE_LIMITED',
        message: 'Too many concurrent uploads',
      });
    }
    for (const path of ['/reports', `/reports/${reportId}/messages`]) {
      const request = new Request(`${portalOrigin}/api/portal${path}`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: portalOrigin, 'X-BugPin-Portal': '1' },
        body: new FormData(),
      });
      request.headers.delete('content-length');
      expect((await app.request(request)).status).toBe(429);
      expect(request.bodyUsed).toBe(false);
    }
    expect((await reply()).status).toBe(201);
  } finally {
    for (const upload of held) upload.fail();
  }
  for (const upload of held) expect((await upload.response).status).toBe(400);
  expect((await submit()).status).toBe(201);
});

it('accepts a localized star-only portal submission once, outside the report workflow', async () => {
  const { categories } = await settingsRepo.getAll();
  categories.categories.find((item) => item.id === 'rating')!.portalVisible = true;
  await project({ reporterPortal: { enabled: true, allowNewReports: true }, categories });
  function rate(rating: string) {
    const form = new FormData();
    form.set('projectId', projectId);
    form.set('categoryId', 'rating');
    form.set('rating', rating);
    form.set('submissionId', 'portal_01');
    return multipart('/reports', form);
  }
  expect((await rate('3.5')).status).toBe(400);
  const responses = await Promise.all([rate('4'), rate('4')]);
  const ids = new Set<string>();
  for (const response of responses) {
    expect(response.status).toBe(201);
    const { report } = (await response.json()) as { report: PortalReportDetail };
    expect(report).toMatchObject({
      title: 'Produktbewertung — 4/5',
      statusInfo: { label: 'Eingegangen' },
      rating: 4,
      status: 'received',
    });
    ids.add(report.id);
    expect(await reportsRepo.findById(report.id)).toMatchObject({
      status: null,
      priority: null,
      rating: 4,
      reporterId,
    });
  }
  getDb().run("UPDATE reporters SET locale = 'en' WHERE id = ?", [reporterId]);
  const detail = Result.unwrap(
    await portalReportsService.detail([...ids][0]!, { kind: 'reporter', reporterId })
  );
  expect(detail.statusInfo.label).toBe('Received');
  expect(categoriesRepo.lockedPreset('rating')).toBe('rating');
  expect(ids.size).toBe(1);
  expect(count('reports')).toBe(2);
  expect(await reportsRepo.countByProject(projectId)).toBe(1);
  expect(githubSyncService.getAutoSyncIntegration).not.toHaveBeenCalled();
  expect(notificationsService.notifyReporterActivity).not.toHaveBeenCalled();
});

it('lists portal-visible forms in default-first order independently of widget selection', async () => {
  const { categories } = await settingsRepo.getAll();
  categories.defaultCategoryId = 'rating';
  categories.categories.find((item) => item.id === 'rating')!.portalVisible = true;
  categories.categories.find((item) => item.id === 'bug-report')!.portalVisible = false;
  categories.categories.find((item) => item.id === 'feature-request')!.portalVisible = true;
  await project({ reporterPortal: { enabled: true, allowNewReports: true }, categories });
  const projects = Result.unwrap(
    await portalReportsService.projects({ kind: 'reporter', reporterId })
  );
  const forms = projects.find((item) => item.id === projectId)?.categories;
  expect(forms?.map((item) => item.id)).toEqual(['rating', 'feature-request']);
  expect(forms?.every((item) => item.public && !('portalVisible' in item))).toBe(true);
  expect((await submit({ categoryId: 'bug-report' })).status).toBe(400);
});

it('rejects explicit internal, archived and unknown categories in the portal', async () => {
  const { categories } = await settingsRepo.getAll();
  categories.categories[1]!.portalVisible = true;
  categories.categories[1]!.archived = true;
  await project({ reporterPortal: { enabled: true, allowNewReports: true }, categories });
  for (const categoryId of ['rating', 'feature-request', 'unknown']) {
    const response = await submit({ categoryId });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'INVALID_CATEGORY' });
  }
  expect((await submit({ categoryId: 'bug-report' })).status).toBe(201);
});

it('applies public field rules and project priority defaults without exposing internal labels', async () => {
  const { categories } = await settingsRepo.getAll();
  const feature = categories.categories.find((item) => item.id === 'feature-request')!;
  feature.portalVisible = true;
  feature.fields.media = 'required';
  feature.fields.priority = 'hidden';
  await project({ reporterPortal: { enabled: true, allowNewReports: true }, categories });
  const data = { categoryId: feature.id };
  expect((await submit(data)).status).toBe(400);
  expect((await submit({ ...data, priority: 'high' }, [image()])).status).toBe(400);
  const response = await submit(data, [image()]);
  expect(response.status).toBe(201);
  const { report } = (await response.json()) as { report: PortalReportDetail };
  expect(report.category?.label).toBe('Funktionswunsch');
  const projects = Result.unwrap(
    await portalReportsService.projects({ kind: 'reporter', reporterId })
  );
  expect(projects.find((p) => p.id === projectId)?.priorities).toContainEqual({
    id: 'high',
    label: 'Hoch',
  });
  expect(await reportsRepo.findById(report.id)).toMatchObject({
    categoryId: feature.id,
    priority: 'medium',
    reporterId,
  });
  feature.portalVisible = false;
  await project({ reporterPortal: { enabled: true, allowNewReports: true }, categories });
  const detail = Result.unwrap(
    await portalReportsService.detail(report.id, { kind: 'reporter', reporterId })
  );
  expect(detail.category).toBeUndefined();
  expect(JSON.stringify(detail)).not.toContain(feature.label);
});
