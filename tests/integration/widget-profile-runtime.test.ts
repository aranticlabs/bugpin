import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from '../../apps/core/node_modules/hono';
import { toCategoryCatalog } from '@shared/categories';
import { defaultWidgetProfileConfig } from '@shared/widget-profiles';
import { widgetRoutes } from '../../apps/core/src/routes/widget/submit';
import { filesRepo } from '../../apps/core/src/database/repositories/files.repo';
import { projectsRepo } from '../../apps/core/src/database/repositories/projects.repo';
import { reportsRepo } from '../../apps/core/src/database/repositories/reports.repo';
import { settingsRepo } from '../../apps/core/src/database/repositories/settings.repo';
import { widgetProfilesRepo } from '../../apps/core/src/database/repositories/widget-profiles.repo';
import { reportsService } from '../../apps/core/src/services/reports.service';
import { settingsCacheService } from '../../apps/core/src/services/settings-cache.service';
import { videoQuotaService } from '../../apps/core/src/services/video-quota.service';
import { widgetProfilesService } from '../../apps/core/src/services/widget-profiles.service';
import { pageMarkGroup } from '../../apps/core/tests/fixtures/page-marks';
import { configureWidget } from '../../apps/core/tests/fixtures/widget-profile';
import { openPortalDatabase } from '../../apps/core/tests/portal/helpers';
import type { ConfigResponse } from '../../apps/widget/src/config';
import type { Project } from '@shared/types';

declare global {
  var window: { location: { origin: string } };
}

const metadata = {
  timestamp: '2026-03-01T00:00:00.000Z',
  url: 'https://example.test/account?secret=1',
  browser: { name: 'Example', version: '1', userAgent: 'test' },
  device: { type: 'desktop', os: 'Linux' },
  viewport: { width: 1280, height: 800, devicePixelRatio: 1 },
  userActivity: [{ type: 'button' as const, text: 'Pay', timestamp: 'now' }],
  consoleErrors: [{ type: 'error', message: 'Error', timestamp: 'now' }],
  storageKeys: { cookies: ['cart'], localStorage: [], sessionStorage: [] },
};
const png = Buffer.from(
  '89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000A49444154789C6360000000020001E221BC330000000049454E44AE426082',
  'hex'
);
let close: () => void;
let project: Project;
const app = new Hono().route('/api/v2/widget', widgetRoutes);

beforeEach(async () => {
  close = await openPortalDatabase();
  project = await projectsRepo.create({ name: 'Checkout' });
});
afterEach(() => {
  mock.restore();
  close();
});

async function config() {
  const result = await app.request('/api/v2/widget/config/' + project.apiKey);
  expect(result.status).toBe(200);
  return ((await result.json()) as { config: ConfigResponse }).config;
}

function submit(body: object, files: [string, File][] = []) {
  const form = new FormData();
  form.set('data', JSON.stringify(body));
  for (const [field, file] of files) form.append(field, file);
  return app.request('/api/v2/widget/submit', {
    method: 'POST',
    headers: { 'x-api-key': project.apiKey },
    body: form,
  });
}

async function saved(response: Response) {
  const body = (await response.json()) as { reportId: string };
  expect(response.status, JSON.stringify(body)).toBe(201);
  return (await reportsRepo.findById(body.reportId))!;
}

it('publishes the mobile menu and edge tab without inactive menu icons', async () => {
  const profile = defaultWidgetProfileConfig(['reports', 'feedback']);
  profile.launcherMode = 'separate';
  profile.feedback.launcher.launcherStyle = 'edge';
  profile.feedback.launcher.edgeSide = 'left';
  profile.feedback.launcher.edgePosition = 'lower';
  profile.combinedLauncher.menuIcons = {
    rating: 'heart',
    'bug-report': 'star',
    unavailable: 'flag',
  };
  widgetProfilesRepo.create({ name: 'Edge tab', config: profile, assignToProjectId: project.id });
  const result = await config();
  expect(result.profile).toMatchObject({
    launcherMode: 'separate',
    feedback: { launcher: { launcherStyle: 'edge', edgeSide: 'left', edgePosition: 'lower' } },
    mobileLauncher: { menuIcons: { rating: 'heart', 'bug-report': 'star' } },
  });
  expect(JSON.stringify(result.profile)).not.toContain('unavailable');
});

it('omits the mobile launcher when a purpose is hidden or mobile sharing is off', async () => {
  for (const hidden of [true, false]) {
    const profile = defaultWidgetProfileConfig(['reports', 'feedback']);
    profile.launcherMode = 'separate';
    profile.combineOnMobile = hidden;
    profile.feedback.launcher.visible = !hidden;
    profile.combinedLauncher.buttonText = { en: 'Inactive mobile menu' };
    widgetProfilesRepo.create({
      name: hidden ? 'Hidden launcher' : 'Mobile opt-out',
      config: profile,
      assignToProjectId: project.id,
    });
    const result = await config();
    expect(result.profile?.feedback?.launcher?.visible).toBe(!hidden);
    expect(result.profile).not.toHaveProperty('mobileLauncher');
    expect(JSON.stringify(result.profile)).not.toContain('Inactive mobile menu');
  }
});

it('serves both purposes to the widget and isolates flat v2 clients from Feedback when Reports collects diagnostics', async () => {
  const profile = defaultWidgetProfileConfig(['reports', 'feedback']);
  profile.reports.launcher.buttonText = { en: 'Inactive button' };
  profile.reports.forms = {
    categoryIds: ['feature-request', 'bug-report', 'unavailable'],
    defaultCategoryId: 'bug-report',
  };
  profile.combinedLauncher.position = 'top-left';
  profile.combinedLauncher.menuIcons = { rating: 'star', unavailable: 'flag', '@live': 'tag' };
  profile.combinedLauncher.hiddenCaptureItems = ['recording'];
  profile.feedback.capture.enableScreenRecording = true;
  profile.reports.capture.maxScreenshotSize = 20;
  profile.feedback.capture.maxScreenshotSize = 12;
  profile.reports.diagnostics.consoleCapture = false;
  profile.language = { mode: 'manual', defaultLanguage: 'de' };
  widgetProfilesRepo.create({
    name: 'Private name',
    config: profile,
    assignToProjectId: project.id,
  });
  projectsRepo.mutateSettings(project.id, (settings) => ({
    ...settings,
    uploadLimits: { maxImageUploadSizeMb: 3, maxVideoUploadSizeMb: 80 },
  }));
  const result = await config();
  expect(result.profile?.reports?.categories.map((c) => c.id)).toEqual([
    'feature-request',
    'bug-report',
  ]);
  expect(result.profile?.feedback?.categories.map((c) => c.id)).toEqual(['feedback', 'rating']);
  expect(result.categories?.map((c) => c.id)).toEqual(['bug-report', 'feature-request']);
  expect(result).toMatchObject({
    position: 'top-left',
    maxScreenshotSizeMb: 3,
    maxImageUploadSizeMb: 3,
    maxVideoUploadSizeMb: 80,
    features: { consoleCapture: false, networkCapture: true, screenRecording: false },
    profile: {
      combinedLauncher: {
        position: 'top-left',
        menuIcons: { rating: 'star', '@live': 'tag' },
        hiddenCaptureItems: ['recording'],
      },
      reports: { capture: { maxScreenshotSizeMb: 3 } },
      feedback: { capture: { features: { screenRecording: true } } },
    },
    language: profile.language,
  });
  for (const privateValue of [
    'Inactive button',
    'Private name',
    'unavailable',
    'portalVisible',
    'createdFromProjectId',
    'diagnostics":{',
    'updatedAt',
  ]) {
    expect(JSON.stringify(result)).not.toContain(privateValue);
  }

  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { origin: 'https://example.test' } },
    });
    const { defaultConfig, normalizeConfig, purposeConfig } =
      await import('../../apps/widget/src/config');
    const root = { ...defaultConfig, ...normalizeConfig(result) };
    expect(purposeConfig(root, 'feedback')).toMatchObject({
      enableScreenRecording: true,
      maxScreenshotSize: 3 * 1048576,
      maxVideoUploadSize: 80 * 1048576,
    });
    expect(purposeConfig(root, 'reports')).toMatchObject({
      enableScreenRecording: false,
      enableConsoleCapture: false,
    });
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
  const report = await saved(await submit({ title: 'Broken checkout', metadata, locale: 'fr' }));
  expect(report.reporterLocale).toBe('de');
  expect(report.metadata.consoleErrors).toBeUndefined();
  expect(report.metadata.userActivity).toEqual(metadata.userActivity);
  expect(report.metadata.storageKeys).toBeUndefined();
  await settingsRepo.updateAll({ privacy: { euPrivacyMode: true } });
  settingsCacheService.invalidate();
  expect((await config()).features?.userActivityCapture).toBe('disabled');
  const restricted = await saved(await submit({ title: 'Broken again', metadata }));
  expect(restricted.metadata.url).toBe('https://example.test/account');
  expect(restricted.metadata.userActivity).toBeUndefined();
});

it('keeps voluntary Feedback media and notes while removing page, element and diagnostic context on custom forms', async () => {
  const categories = toCategoryCatalog();
  categories.categories.push({
    ...categories.categories[0]!,
    id: 'review',
    preset: 'custom',
    destination: 'feedback',
    diagnostics: true,
    portalVisible: false,
  });
  projectsRepo.mutateSettings(project.id, (settings) => ({ ...settings, categories }));
  const profile = defaultWidgetProfileConfig(['feedback']);
  profile.feedback.forms.categoryIds.push('review');
  profile.feedback.capture.enableScreenRecording = true;
  profile.reports.diagnostics.storageKeysCapture = true;
  widgetProfilesRepo.create({ name: 'Reviews', config: profile, assignToProjectId: project.id });
  const result = await config();
  expect(result.profile).not.toHaveProperty('reports');
  expect(result.categories?.every((c) => c.public && !c.diagnostics)).toBe(true);
  expect(result.features).toMatchObject({
    screenRecording: true,
    consoleCapture: false,
    networkCapture: false,
    storageKeysCapture: false,
    userActivityCapture: 'disabled',
  });
  const group = pageMarkGroup();
  const recording = await Bun.file(
    import.meta.dir + '/../../apps/core/tests/fixtures/video-remux/chrome-vp9.webm'
  ).bytes();
  const media: [string, File][] = [
    ['media', new File([png], group.filename, { type: 'image/png' })],
    ['recording', new File([recording], 'clip.webm', { type: 'video/webm' })],
  ];
  const report = await saved(
    await submit(
      {
        title: 'Checkout review',
        categoryId: 'review',
        metadata,
        annotations: { version: 1, pageMarks: [group] },
      },
      media
    )
  );
  expect(report.originalDestination).toBe('feedback');
  expect(report.metadata).toEqual({ timestamp: expect.any(String) });
  expect(report.metadata.timestamp).not.toBe(metadata.timestamp);
  const { number, note, rect } = group.marks[0]!;
  expect(report.annotations?.pageMarks).toEqual([
    { fileId: expect.any(String), filename: group.filename, marks: [{ number, note, rect }] },
  ]);
  expect((await filesRepo.findByReportId(report.id)).map((f) => f.type).sort()).toEqual([
    'screenshot',
    'video',
  ]);
  const rejected = await submit({ categoryId: 'rating', rating: 5 }, media);
  expect(await rejected.json()).toMatchObject({ error: 'INVALID_CATEGORY_FIELD' });
  expect(await (await submit({ title: 'Not offered' })).json()).toMatchObject({
    error: 'INVALID_CATEGORY',
  });
});

it('rejects removed forms before processing files and checks the current assignment again at insertion', async () => {
  const reserve = spyOn(videoQuotaService, 'reserve');
  const unsupported: [string, File][] = [
    ['media', new File(['ignored'], 'plain.txt', { type: 'text/plain' })],
  ];
  const stale = await submit({ title: 'Not offered', categoryId: 'feature-request' }, unsupported);
  expect(await stale.json()).toMatchObject({ error: 'INVALID_CATEGORY' });
  expect(reserve).not.toHaveBeenCalled();
  const next = widgetProfilesRepo.findAll().find((profile) => profile.name === 'Feedback')!;
  expect(next.config.feedback.enabled).toBe(true);
  const create = reportsService.create.bind(reportsService);
  spyOn(reportsService, 'create').mockImplementationOnce(async (input) => {
    expect((await widgetProfilesService.assign(project.id, next.id)).success).toBe(true);
    spyOn(projectsRepo, 'findByApiKey').mockResolvedValueOnce(project);
    return create(input);
  });
  const queued = { title: 'Queued report', submissionId: 'queued-001' };
  const rejected = await submit(queued);
  expect(await rejected.json()).toMatchObject({ error: 'INVALID_CATEGORY' });
  expect(reportsRepo.findIdBySubmission(project.id, queued.submissionId)).toBeNull();
  expect(await (await submit(queued, unsupported)).json()).toMatchObject({
    error: 'INVALID_CATEGORY',
  });
  expect((await widgetProfilesService.assign(project.id, null)).success).toBe(true);
  const report = await saved(await submit(queued));
  configureWidget(({ reports }) => {
    reports.forms = { categoryIds: ['feature-request'], defaultCategoryId: 'feature-request' };
  });
  expect((await config()).features?.consoleCapture).toBe(false);
  expect(await (await submit(queued)).json()).toMatchObject({
    duplicate: true,
    reportId: report.id,
  });
  for (const categoryId of [undefined, 'bug-report']) {
    expect(await (await submit({ title: 'Unavailable', categoryId })).json()).toMatchObject({
      error: 'INVALID_CATEGORY',
    });
  }
});

it('enforces storage limits independently of capture and counts each batch reservation once', async () => {
  projectsRepo.mutateSettings(project.id, (settings) => ({
    ...settings,
    uploadLimits: { maxImageUploadSizeMb: 1, maxVideoUploadMbPerDay: 1 },
  }));
  const image = new File([new Uint8Array(1048577)], 'image.png', { type: 'image/png' });
  expect((await submit({ title: 'Oversize image' }, [['media', image]])).status).toBe(413);
  const bytes = new Uint8Array(700 * 1024);
  bytes.set(
    await Bun.file(
      import.meta.dir + '/../../apps/core/tests/fixtures/video-remux/chrome-with-audio.mp4'
    ).bytes()
  );
  const video = new File([bytes], 'clip.mp4', { type: 'video/mp4' });
  const recording = await submit({ title: 'Disabled recording' }, [['recording', video]]);
  expect(recording.status).toBe(403);
  const upload = () => submit({ title: 'Uploaded video' }, [['media', video]]);
  const first = await saved(await upload());
  expect(await filesRepo.findByReportId(first.id)).toHaveLength(1);
  expect((await upload()).status).toBe(429);
});

it('never substitutes another report form when the legacy bug form is missing or archived', async () => {
  configureWidget(({ reports }) => {
    reports.forms.categoryIds.push('feature-request');
  });
  const categories = toCategoryCatalog();
  const bug = categories.categories.find((item) => item.id === 'bug-report')!;
  const feature = categories.categories.find((item) => item.id === 'feature-request')!;
  feature.portalVisible = true;
  categories.defaultCategoryId = feature.id;
  bug.archived = true;
  for (const available of [[feature], [feature, bug]]) {
    projectsRepo.mutateSettings(project.id, (settings) => ({
      ...settings,
      categories: { ...categories, categories: available },
    }));
    expect((await config()).profile?.reports?.defaultCategoryId).toBe(feature.id);
    expect(await (await submit({ title: 'Legacy request' })).json()).toMatchObject({
      error: 'INVALID_CATEGORY',
    });
    expect(
      (await saved(await submit({ title: 'Explicit request', categoryId: feature.id }))).categoryId
    ).toBe(feature.id);
  }
});

it('applies the recording and live annotation policy in effect at persistence', async () => {
  configureWidget(({ reports }) => {
    reports.capture.enableScreenRecording = true;
  });
  const create = reportsService.create.bind(reportsService);
  spyOn(reportsService, 'create').mockImplementationOnce(async (input) => {
    configureWidget(({ reports }) => {
      reports.capture.enableScreenRecording = false;
      reports.capture.enableLiveAnnotation = false;
    });
    return create(input);
  });
  const recording = await Bun.file(
    import.meta.dir + '/../../apps/core/tests/fixtures/video-remux/chrome-vp9.webm'
  ).bytes();
  const stale = await submit({ title: 'Buffered recording' }, [
    ['recording', new File([recording], 'clip.webm', { type: 'video/webm' })],
  ]);
  expect(stale.status).toBe(403);
  expect(await stale.json()).toMatchObject({ error: 'SCREEN_RECORDING_DISABLED' });
  const group = pageMarkGroup();
  const report = await saved(
    await submit(
      { title: 'Buffered annotation', annotations: { version: 1, pageMarks: [group] } },
      [['media', new File([png], group.filename, { type: 'image/png' })]]
    )
  );
  expect(report.annotations?.pageMarks).toBeUndefined();
  expect(await filesRepo.findByReportId(report.id)).toHaveLength(1);
});
