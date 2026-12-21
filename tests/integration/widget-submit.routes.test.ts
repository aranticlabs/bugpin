import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Hono } from '../../apps/core/node_modules/hono';
import { categoriesRepo } from '../../apps/core/src/database/repositories/categories.repo';
import { widgetProfilesRepo } from '../../apps/core/src/database/repositories/widget-profiles.repo';
import { testWidgetProfile } from '../../apps/core/tests/fixtures/widget-profile';
import { buildSubmitFormData } from '../../apps/widget/src/api/submit-form';
import { settingsCacheService } from '../../apps/core/src/services/settings-cache.service';
import { widgetRoutes } from '../../apps/core/src/routes/widget/submit';
import { projectsRepo } from '../../apps/core/src/database/repositories/projects.repo';
import {
  DEFAULT_BRANDING,
  settingsRepo,
} from '../../apps/core/src/database/repositories/settings.repo';
import { reportsService } from '../../apps/core/src/services/reports.service';
import { settingsService } from '../../apps/core/src/services/settings.service';
import { filesRepo } from '../../apps/core/src/database/repositories/files.repo';
import {
  widgetPackageCompatibilityService,
  type WidgetVersionObservationInput,
} from '../../apps/core/src/services/widget-package-compatibility.service';
import { Result } from '../../apps/core/src/utils/result';
import { logger } from '../../apps/core/src/utils/logger';
import { MAX_REQUEST_BODY_SIZE } from '../../apps/core/src/utils/request-limits';
import type { Project, Report, AppSettings } from '../../packages/shared/src/types';

const baseProject: Project = {
  id: 'prj_1',
  name: 'Test Project',
  apiKey: 'test_api_key_123',
  settings: {
    security: {
      allowedOrigins: [],
    },
    branding: {},
  },
  reportsCount: 0,
  isActive: true,
  position: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const baseReport: Report = {
  id: 'rpt_1',
  projectId: 'prj_1',
  source: 'widget',
  reporterLocale: 'en',
  title: 'Bug Report',
  status: 'open',
  priority: 'medium',
  metadata: {
    url: 'https://example.com',
    browser: { name: 'Chrome', version: '120', userAgent: 'Mozilla/5.0' },
    device: { type: 'desktop', os: 'macOS' },
    viewport: { width: 1920, height: 1080, devicePixelRatio: 2 },
    timestamp: new Date().toISOString(),
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const baseSettings: Partial<AppSettings> = {
  rateLimitPerMinute: 60,
  branding: {
    ...DEFAULT_BRANDING,
    primaryColor: '#000000',
  },
};

let profile = testWidgetProfile();
const originalFindDefault = widgetProfilesRepo.findDefault;
const originalCategoriesRepo = { ...categoriesRepo };
const originalProjectsRepo = { ...projectsRepo };
const originalSettingsRepo = { ...settingsRepo };
const originalReportsService = { ...reportsService };
const originalSettingsService = { ...settingsService };
const originalFilesRepo = { ...filesRepo };
const originalWidgetPackageCompatibilityService = { ...widgetPackageCompatibilityService };
const originalLogger = { ...logger };

let projectResult: Project | null = baseProject;
let observedWidgetVersions: WidgetVersionObservationInput[] = [];
let warningMessages: string[] = [];

beforeEach(() => {
  projectResult = baseProject;
  profile = testWidgetProfile();
  widgetProfilesRepo.findDefault = () => profile;
  observedWidgetVersions = [];
  warningMessages = [];

  // Invalidate settings cache so mocked settingsRepo.getAll takes effect
  settingsCacheService.invalidate();

  categoriesRepo.lockedDestination = () => undefined;
  categoriesRepo.lockedPreset = () => undefined;
  categoriesRepo.presetConstraints = () => [];
  projectsRepo.findByApiKey = async () => projectResult;
  settingsRepo.getAll = async () => baseSettings as AppSettings;
  reportsService.create = async () => Result.ok(baseReport);
  filesRepo.getVideoSizeByProjectSince = () => 0;
  widgetPackageCompatibilityService.observe = async (input) => {
    observedWidgetVersions.push(input);
    return Result.ok(undefined);
  };

  logger.info = () => undefined;
  logger.warn = (message) => {
    warningMessages.push(message);
  };
  logger.error = () => undefined;
  logger.debug = () => undefined;
});

afterEach(() => {
  Object.assign(categoriesRepo, originalCategoriesRepo);
  Object.assign(projectsRepo, originalProjectsRepo);
  widgetProfilesRepo.findDefault = originalFindDefault;
  Object.assign(settingsRepo, originalSettingsRepo);
  Object.assign(reportsService, originalReportsService);
  Object.assign(settingsService, originalSettingsService);
  Object.assign(filesRepo, originalFilesRepo);
  Object.assign(widgetPackageCompatibilityService, originalWidgetPackageCompatibilityService);
  Object.assign(logger, originalLogger);
  settingsCacheService.invalidate();
});

function createApp() {
  const app = new Hono();
  app.route('/widget', widgetRoutes);
  return app;
}

const validSubmitBody = {
  title: 'Test Bug Report',
  description: 'This is a test bug report',
  priority: 'medium',
  metadata: {
    url: 'https://example.com',
    browser: { name: 'Chrome', version: '120', userAgent: 'Mozilla/5.0' },
    device: { type: 'desktop', os: 'macOS' },
    viewport: { width: 1920, height: 1080, devicePixelRatio: 2 },
    timestamp: new Date().toISOString(),
  },
};

function createVideoSubmitForm(
  size = 8,
  mimeType = 'video/mp4',
  filename = 'clip.mp4',
  signature = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70],
  field: 'media' | 'recording' = 'media'
): FormData {
  const bytes = new Uint8Array(size);
  bytes.set(signature);
  const form = new FormData();
  form.set('data', JSON.stringify(validSubmitBody));
  form.set(field, new File([bytes], filename, { type: mimeType }));
  return form;
}

describe('widget submit request body limit', () => {
  const MB = 1024 * 1024;

  async function submitThroughServer(form: FormData): Promise<Response> {
    const server = Bun.serve({
      port: 0,
      maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
      fetch: createApp().fetch,
    });
    try {
      return await fetch(`http://localhost:${server.port}/widget/submit`, {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: form,
      });
    } finally {
      server.stop(true);
    }
  }

  beforeEach(() => {
    projectResult = {
      ...baseProject,
      settings: {
        ...baseProject.settings,
        uploadLimits: { maxVideoUploadSizeMb: 100, maxImageUploadSizeMb: 50 },
      },
    };
  });

  it('covers one maximum-size video and three maximum-size images', () => {
    expect(MAX_REQUEST_BODY_SIZE).toBeGreaterThanOrEqual((100 + 3 * 50) * MB);
  });

  it('accepts a maximum-size video with a large screenshot', async () => {
    let fileSizes: number[] = [];
    reportsService.create = async (input) => {
      fileSizes = input.files?.map((file) => file.data.byteLength) ?? [];
      return Result.ok(baseReport);
    };
    const form = createVideoSubmitForm(100 * MB);
    const image = new Uint8Array(30 * MB);
    image.set([0x89, 0x50, 0x4e, 0x47]);
    form.append('media', new File([image], 'screenshot.png', { type: 'image/png' }));

    const res = await submitThroughServer(form);

    expect(res.status).toBe(201);
    expect(fileSizes).toEqual([100 * MB, 30 * MB]);
  });

  it('answers an oversized video with a structured error', async () => {
    const res = await submitThroughServer(createVideoSubmitForm(100 * MB + 1));

    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({
      success: false,
      error: 'FILE_TOO_LARGE',
      details: { kind: 'video', limit: 100 * MB },
    });
  });
});

describe('widget submit idle timeout', () => {
  function createTimeoutEnv() {
    const timeouts: number[] = [];
    return {
      timeouts,
      env: {
        timeout: (_request: Request, seconds: number) => {
          timeouts.push(seconds);
        },
      },
    };
  }

  it('keeps the server idle timeout for requests without a valid API key', async () => {
    const { env, timeouts } = createTimeoutEnv();

    const res = await createApp().request(
      'http://localhost/widget/submit',
      {
        method: 'POST',
        body: createVideoSubmitForm(
          8,
          'video/webm',
          'rec.webm',
          [0x1a, 0x45, 0xdf, 0xa3],
          'recording'
        ),
      },
      env
    );

    expect(res.status).toBe(401);
    expect(timeouts).toEqual([]);
  });

  it('keeps the server idle timeout for reports without a recording', async () => {
    const { env, timeouts } = createTimeoutEnv();

    const res = await createApp().request(
      'http://localhost/widget/submit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': 'test_api_key_123' },
        body: JSON.stringify(validSubmitBody),
      },
      env
    );

    expect(res.status).toBe(201);
    expect(timeouts).toEqual([]);
  });

  it('extends the idle timeout to a finite bound once a recording has been received', async () => {
    const { env, timeouts } = createTimeoutEnv();

    await createApp().request(
      'http://localhost/widget/submit',
      {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(
          8,
          'video/webm',
          'rec.webm',
          [0x1a, 0x45, 0xdf, 0xa3],
          'recording'
        ),
      },
      env
    );

    expect(timeouts).toEqual([255]);
  });
});

describe('widget routes', () => {
  describe('POST /widget/submit', () => {
    it('returns 401 when API key is missing', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(401);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('UNAUTHORIZED');
    });

    it('returns 401 when API key is invalid', async () => {
      projectResult = null;

      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'invalid_key',
        },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(401);
      const body = (await res.json()) as { message: string };
      expect(body.message).toBe('Invalid API key');
    });

    it('accepts API key from header', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'test_api_key_123',
        },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(201);
    });

    it('rejects deprecated API key query param', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/widget/submit?apiKey=test_api_key_123', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('DEPRECATED');
    });

    it('returns 403 when origin is not allowed', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          security: {
            allowedOrigins: ['allowed.com'],
          },
        },
      };

      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'test_api_key_123',
          origin: 'https://not-allowed.com',
        },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('ORIGIN_NOT_ALLOWED');
    });

    it('allows request when origin matches allowed domain', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          security: {
            allowedOrigins: ['example.com'],
          },
        },
      };

      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'test_api_key_123',
          origin: 'https://example.com',
        },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(201);
    });

    it('allows request when origin matches subdomain', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          security: {
            allowedOrigins: ['example.com'],
          },
        },
      };

      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'test_api_key_123',
          origin: 'https://sub.example.com',
        },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(201);
    });

    it('returns 400 when validation fails', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'test_api_key_123',
        },
        body: JSON.stringify({
          title: 'ab', // Too short
          metadata: {},
        }),
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('VALIDATION_ERROR');
    });

    it('creates report successfully', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'test_api_key_123',
        },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(201);
      const body = (await res.json()) as { success: boolean; reportId: string };
      expect(body.success).toBe(true);
      expect(body.reportId).toBe('rpt_1');
    });

    it('answers a repeated submission with the existing report instead of a new one', async () => {
      const created: string[] = [];
      const stored = new Map<string, string>();
      reportsService.findIdByWidgetSubmission = (projectId, submissionId) =>
        stored.get(`${projectId}:${submissionId}`) ?? null;
      reportsService.create = async (input) => {
        // Slow enough that the retry arrives while the first request is still running
        await new Promise((resolve) => setTimeout(resolve, 20));
        const id = `rpt_${created.length + 1}`;
        created.push(id);
        if (input.submissionId) stored.set(`prj_1:${input.submissionId}`, id);
        return Result.ok({ ...baseReport, id });
      };

      const app = createApp();
      const submit = () =>
        app.request('http://localhost/widget/submit', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': 'test_api_key_123' },
          body: JSON.stringify({ ...validSubmitBody, submissionId: 'sub_0123456789' }),
        });

      const responses = await Promise.all([submit(), submit()]);
      expect(responses.map((res) => res.status).sort()).toEqual([200, 201]);
      const retry = responses.find((res) => res.status === 200);
      expect(await retry?.json()).toMatchObject({
        success: true,
        reportId: 'rpt_1',
        duplicate: true,
      });
      expect(created).toEqual(['rpt_1']);

      const later = await submit();
      expect(later.status).toBe(200);
      expect(created).toEqual(['rpt_1']);
    });

    it('rejects a malformed submission id', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': 'test_api_key_123' },
        body: JSON.stringify({ ...validSubmitBody, submissionId: 'bad id' }),
      });
      expect(res.status).toBe(400);
    });

    it('returns 400 when service fails', async () => {
      reportsService.create = async () => Result.fail('Creation failed', 'CREATE_ERROR');

      const app = createApp();
      const res = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'test_api_key_123',
        },
        body: JSON.stringify(validSubmitBody),
      });

      expect(res.status).toBe(400);
    });

    it('normalizes recorded video MIME parameters before validation and persistence', async () => {
      let submittedMimeType: string | undefined;
      reportsService.create = async (input) => {
        submittedMimeType = input.files?.[0]?.mimeType;
        return Result.ok(baseReport);
      };

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(8, 'video/mp4; codecs=avc1.42000a'),
      });

      expect(res.status).toBe(201);
      expect(submittedMimeType).toBe('video/mp4');
    });

    it('accepts uploaded MOV videos while screen recording is disabled', async () => {
      let submittedMimeType: string | undefined;
      reportsService.create = async (input) => {
        submittedMimeType = input.files?.[0]?.mimeType;
        return Result.ok(baseReport);
      };

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(8, 'video/quicktime', 'clip.mov'),
      });

      expect(res.status).toBe(201);
      expect(submittedMimeType).toBe('video/quicktime');
    });

    it('accepts WebM uploads with an EBML signature', async () => {
      let submittedFile: { mimeType: string; data: Buffer | Uint8Array } | undefined;
      reportsService.create = async (input) => {
        submittedFile = input.files?.[0];
        return Result.ok(baseReport);
      };

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(8, 'video/webm', 'clip.webm', [0x1a, 0x45, 0xdf, 0xa3]),
      });

      expect(res.status).toBe(201);
      expect(submittedFile?.mimeType).toBe('video/webm');
      expect(Array.from(submittedFile?.data.slice(0, 4) ?? [])).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    });

    it.each([2000.4, 61234.7])(
      'accepts the widget-built payload for a recovered duration of %s ms',
      async (durationMs) => {
        profile.config.reports.capture.enableScreenRecording = true;
        let submittedFiles: Parameters<typeof reportsService.create>[0]['files'];
        reportsService.create = async (input) => {
          submittedFiles = input.files;
          return Result.ok(baseReport);
        };
        const { formData } = buildSubmitFormData({
          ...validSubmitBody,
          media: [
            {
              blob: new Blob([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])], {
                type: 'video/mp4',
              }),
              mimeType: 'video/mp4',
              source: 'recording',
              recordingQuality: 'high',
              durationMs,
            },
          ],
        });
        const response = await createApp().request('http://localhost/widget/submit', {
          method: 'POST',
          headers: { 'x-api-key': 'test_api_key_123' },
          body: formData,
        });
        expect(response.status).toBe(201);
        expect(submittedFiles).toMatchObject([
          { recordingQuality: 'high', durationMs: Math.round(durationMs) },
        ]);
      }
    );

    it('matches attachment metadata by filename and keeps quality only for recordings', async () => {
      profile.config.reports.capture.enableScreenRecording = true;
      let submittedFiles: Parameters<typeof reportsService.create>[0]['files'];
      reportsService.create = async (input) => {
        submittedFiles = input.files;
        return Result.ok(baseReport);
      };
      const form = new FormData();
      form.set(
        'data',
        JSON.stringify({
          ...validSubmitBody,
          mediaMetadata: [
            {
              filename: 'recording.mp4',
              recordingQuality: 'high',
              width: 1920,
              height: 1080,
              durationMs: 24000,
              capturedAt: '2026-11-08T14:00:00.000Z',
            },
            { filename: 'upload.mp4', recordingQuality: 'low', width: 800, height: 600 },
          ],
        })
      );
      const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
      form.append('recording', new File([mp4], 'recording.mp4', { type: 'video/mp4' }));
      form.append('media', new File([mp4], 'upload.mp4', { type: 'video/mp4' }));
      const response = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: form,
      });
      expect(response.status).toBe(201);
      expect(submittedFiles).toMatchObject([
        { filename: 'upload.mp4', width: 800, height: 600, recordingQuality: undefined },
        {
          filename: 'recording.mp4',
          recordingQuality: 'high',
          width: 1920,
          height: 1080,
          durationMs: 24000,
          capturedAt: '2026-11-08T14:00:00.000Z',
        },
      ]);
    });

    it.each([
      { recordingQuality: 'ultra' },
      { width: -1 },
      { durationMs: -1 },
      { capturedAt: 'invalid' },
    ])('rejects invalid media metadata %j', async (metadata) => {
      const response = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': 'test_api_key_123' },
        body: JSON.stringify({
          ...validSubmitBody,
          mediaMetadata: [{ filename: 'clip.mp4', ...metadata }],
        }),
      });
      expect(response.status).toBe(400);
    });

    it('accepts the Live annotation payload the widget builds for a full report', async () => {
      let submitted: Parameters<typeof reportsService.create>[0] | undefined;
      reportsService.create = async (input) => {
        submitted = input;
        return Result.ok(baseReport);
      };
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const page = {
        url: 'https://example.com/checkout',
        scrollX: 0,
        scrollY: 0,
        viewportWidth: 1920,
        viewportHeight: 1080,
        devicePixelRatio: 2,
      };
      const note = 'n'.repeat(500);
      const pass = () => ({
        blob: new Blob([png], { type: 'image/png' }),
        mimeType: 'image/png',
        pageMarks: {
          page,
          marks: Array.from({ length: 25 }, (_, index) => ({
            number: index + 1,
            note,
            rect: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
            element: {
              selector: '[data-testid="pay"]',
              tag: 'button',
              testAttribute: { name: 'data-testid', value: 'pay' },
            },
          })),
        },
      });
      const { formData } = buildSubmitFormData({
        ...validSubmitBody,
        media: [
          {
            blob: new Blob([png], { type: 'image/png' }),
            mimeType: 'image/png',
            annotations: { objects: [{ type: 'rect' }] },
          },
          pass(),
          pass(),
          pass(),
          pass(),
        ],
      });
      const response = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: formData,
      });

      expect(response.status).toBe(201);
      expect(submitted?.annotations?.pageMarks?.map((group) => group.filename)).toEqual([
        'screenshot-1.png',
        'screenshot-2.png',
        'screenshot-3.png',
        'screenshot-4.png',
      ]);
      expect(submitted?.annotations?.canvasAnnotations).toEqual([
        { filename: 'screenshot-0.png', objects: [{ type: 'rect' }] },
      ]);
      expect(submitted?.files?.map((file) => file.filename)).toEqual([
        'screenshot-0.png',
        'screenshot-1.png',
        'screenshot-2.png',
        'screenshot-3.png',
        'screenshot-4.png',
      ]);
    });

    it('marks only files from the recording field for remuxing', async () => {
      profile.config.reports.capture.enableScreenRecording = true;
      let submittedFiles: Array<{ filename: string; isRecording?: boolean }> = [];
      reportsService.create = async (input) => {
        submittedFiles =
          input.files?.map(({ filename, isRecording }) => ({ filename, isRecording })) ?? [];
        return Result.ok(baseReport);
      };

      const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const form = new FormData();
      form.set('data', JSON.stringify(validSubmitBody));
      form.append('media', new File([mp4], 'upload.mp4', { type: 'video/mp4' }));
      form.append('recording', new File([mp4], 'recording-1.mp4', { type: 'video/mp4' }));
      form.append('recording', new File([mp4], 'recording-2.mp4', { type: 'video/mp4' }));
      form.append('screenshot', new File([png], 'legacy.png', { type: 'image/png' }));

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: form,
      });

      expect(res.status).toBe(201);
      expect(submittedFiles).toEqual([
        { filename: 'upload.mp4', isRecording: false },
        { filename: 'recording-1.mp4', isRecording: true },
        { filename: 'recording-2.mp4', isRecording: true },
        { filename: 'legacy.png', isRecording: false },
      ]);
    });

    it('rejects recording fields while screen recording is disabled', async () => {
      const form = new FormData();
      form.set('data', JSON.stringify(validSubmitBody));
      form.set(
        'recording',
        new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])], 'recording.mp4', {
          type: 'video/mp4',
        })
      );

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: form,
      });

      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: 'SCREEN_RECORDING_DISABLED' });
    });

    it('rejects video when the project daily quota would be exceeded', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          uploadLimits: { maxVideoUploadMbPerDay: 1 },
        },
      };
      filesRepo.getVideoSizeByProjectSince = () => 1024 * 1024;
      let createCalled = false;
      reportsService.create = async () => {
        createCalled = true;
        return Result.ok(baseReport);
      };

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(),
      });

      expect(res.status).toBe(429);
      expect(((await res.json()) as { error: string }).error).toBe('VIDEO_QUOTA_EXCEEDED');
      expect(createCalled).toBe(false);
    });

    it('does not check video usage when the project quota is disabled', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          uploadLimits: { maxVideoUploadMbPerDay: 0 },
        },
      };
      let quotaChecked = false;
      filesRepo.getVideoSizeByProjectSince = () => {
        quotaChecked = true;
        return Number.MAX_SAFE_INTEGER;
      };

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(),
      });

      expect(res.status).toBe(201);
      expect(quotaChecked).toBe(false);
    });

    it('counts in-flight video uploads against the project quota', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          uploadLimits: { maxVideoUploadMbPerDay: 1 },
        },
      };
      filesRepo.getVideoSizeByProjectSince = () => 0;

      let releaseFirst: (() => void) | undefined;
      let markFirstStarted: (() => void) | undefined;
      const firstStarted = new Promise<void>((resolve) => {
        markFirstStarted = resolve;
      });
      const firstCanFinish = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      reportsService.create = async () => {
        markFirstStarted?.();
        await firstCanFinish;
        return Result.ok(baseReport);
      };

      const app = createApp();
      const firstResponse = app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(700 * 1024),
      });
      await firstStarted;

      const secondResponse = await app.request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(700 * 1024),
      });
      releaseFirst?.();

      expect(secondResponse.status).toBe(429);
      expect((await firstResponse).status).toBe(201);
    });

    it('allows uploads that exactly reach the project quota', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          uploadLimits: { maxVideoUploadMbPerDay: 1 },
        },
      };
      filesRepo.getVideoSizeByProjectSince = () => 512 * 1024;

      const res = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(512 * 1024),
      });

      expect(res.status).toBe(201);
    });

    it('releases reserved quota when report preparation throws', async () => {
      projectResult = {
        ...baseProject,
        settings: {
          ...baseProject.settings,
          uploadLimits: { maxVideoUploadMbPerDay: 1 },
        },
      };
      filesRepo.getVideoSizeByProjectSince = () => 0;
      reportsService.create = async () => {
        throw new Error('database unavailable');
      };

      const first = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(700 * 1024),
      });
      expect(first.status).toBe(500);

      reportsService.create = async () => Result.ok(baseReport);
      const second = await createApp().request('http://localhost/widget/submit', {
        method: 'POST',
        headers: { 'x-api-key': 'test_api_key_123' },
        body: createVideoSubmitForm(700 * 1024),
      });

      expect(second.status).toBe(201);
    });

    describe('reporter locale capture', () => {
      it('persists the normalized claimed locale for an auto-mode project', async () => {
        profile.config.language = { mode: 'auto', defaultLanguage: 'en' };

        let capturedLocale: string | undefined;
        reportsService.create = async (input) => {
          capturedLocale = input.reporterLocale;
          return Result.ok(baseReport);
        };

        const app = createApp();
        const res = await app.request('http://localhost/widget/submit', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': 'test_api_key_123',
          },
          body: JSON.stringify({ ...validSubmitBody, locale: 'fr-FR' }),
        });

        expect(res.status).toBe(201);
        expect(capturedLocale).toBe('fr');
      });

      it('overwrites the claimed locale with the project default in manual mode', async () => {
        profile.config.language = { mode: 'manual', defaultLanguage: 'de' };

        let capturedLocale: string | undefined;
        reportsService.create = async (input) => {
          capturedLocale = input.reporterLocale;
          return Result.ok(baseReport);
        };

        const app = createApp();
        const res = await app.request('http://localhost/widget/submit', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': 'test_api_key_123',
          },
          body: JSON.stringify({ ...validSubmitBody, locale: 'fr' }),
        });

        expect(res.status).toBe(201);
        expect(capturedLocale).toBe('de');
      });

      it('falls back to project default when claimed locale is unsupported in auto mode', async () => {
        profile.config.language = { mode: 'auto', defaultLanguage: 'es' };

        let capturedLocale: string | undefined;
        reportsService.create = async (input) => {
          capturedLocale = input.reporterLocale;
          return Result.ok(baseReport);
        };

        const app = createApp();
        const res = await app.request('http://localhost/widget/submit', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': 'test_api_key_123',
          },
          body: JSON.stringify({ ...validSubmitBody, locale: 'ko-KR' }),
        });

        expect(res.status).toBe(201);
        expect(capturedLocale).toBe('es');
      });

      it('falls back to en when the default profile receives no claimed locale', async () => {
        projectResult = {
          ...baseProject,
          settings: { ...baseProject.settings },
        };

        let capturedLocale: string | undefined;
        reportsService.create = async (input) => {
          capturedLocale = input.reporterLocale;
          return Result.ok(baseReport);
        };

        const app = createApp();
        const res = await app.request('http://localhost/widget/submit', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': 'test_api_key_123',
          },
          body: JSON.stringify(validSubmitBody),
        });

        expect(res.status).toBe(201);
        expect(capturedLocale).toBe('en');
      });
    });
  });

  describe('GET /widget/config/:apiKey', () => {
    it.each([
      [false, 'https://app.example.test', '', null],
      [true, 'https://app.example.test', '', 'https://app.example.test/reporter-portal/'],
      [
        true,
        'https://app.example.test',
        'https://feedback.example.test',
        'https://feedback.example.test/reporter-portal/',
      ],
      [true, '', '', null],
      [true, 'http://app.example.com', 'https://feedback.example.com', null],
      [true, 'https://app.example.com', 'http://feedback.example.com', null],
      [true, 'https://app.example.test', 'invalid', null],
    ])(
      'exposes a portal URL only for enabled, configured projects (%s, %s, %s)',
      async (enabled, appUrl, portalBaseUrl, expected) => {
        projectResult = {
          ...baseProject,
          settings: {
            ...baseProject.settings,
            reporterPortal: { enabled, allowNewReports: false },
          },
        };
        settingsService.getAll = async () =>
          Result.ok({ ...baseSettings, appUrl, portalBaseUrl } as AppSettings);
        const res = await createApp().request('http://localhost/widget/config/test_api_key_123');
        expect(res.status).toBe(200);
        const body = (await res.json()) as { config: { portalUrl: string | null } };
        expect(body.config.portalUrl).toBe(expected);
      }
    );

    it('records valid npm package metadata without changing the response', async () => {
      const app = createApp();
      const res = await app.request(
        'http://localhost/widget/config/test_api_key_123?widgetVersion=2.0.0&integration=npm',
        {
          headers: {
            origin: 'https://app.example.com',
            referer: 'https://app.example.com/account',
          },
        }
      );
      await Promise.resolve();

      expect(res.status).toBe(200);
      expect(observedWidgetVersions).toEqual([
        {
          projectId: 'prj_1',
          version: '2.0.0',
          origin: 'https://app.example.com',
          referer: 'https://app.example.com/account',
        },
      ]);
    });

    it('ignores hosted, missing, malformed, oversized, and unsupported metadata', async () => {
      const app = createApp();
      const urls = [
        'http://localhost/widget/config/test_api_key_123',
        'http://localhost/widget/config/test_api_key_123?integration=npm',
        'http://localhost/widget/config/test_api_key_123?widgetVersion=1.1&integration=npm',
        `http://localhost/widget/config/test_api_key_123?widgetVersion=${'1'.repeat(33)}&integration=npm`,
        'http://localhost/widget/config/test_api_key_123?widgetVersion=2.0.0&integration=hosted',
      ];

      for (const url of urls) {
        const res = await app.request(url);
        expect(res.status).toBe(200);
      }
      await Promise.resolve();

      expect(observedWidgetVersions).toEqual([]);
    });

    it('logs persistence failures without changing widget configuration', async () => {
      widgetPackageCompatibilityService.observe = async () =>
        Result.fail('database unavailable', 'OBSERVATION_ERROR');

      const app = createApp();
      const res = await app.request(
        'http://localhost/widget/config/test_api_key_123?widgetVersion=2.0.0&integration=npm'
      );
      const body = (await res.json()) as { config: { projectName: string } };
      await Promise.resolve();

      expect(res.status).toBe(200);
      expect(body.config.projectName).toBe('Test Project');
      expect(warningMessages).toContain('Failed to record widget package version');
    });

    it('returns automatic activity capture when EU Privacy Mode is off', async () => {
      settingsRepo.getAll = async () =>
        ({
          ...baseSettings,
          privacy: {
            euPrivacyMode: false,
          },
        }) as AppSettings;

      const app = createApp();
      const res = await app.request('http://localhost/widget/config/test_api_key_123');
      const body = (await res.json()) as {
        config: { features: { userActivityCapture: string; storageKeysCapture: boolean } };
      };

      expect(res.status).toBe(200);
      expect(body.config.features.userActivityCapture).toBe('automatic');
      expect(body.config.features.storageKeysCapture).toBe(false);
    });

    it('returns disabled activity capture for EU Privacy Mode', async () => {
      settingsRepo.getAll = async () =>
        ({
          ...baseSettings,
          privacy: {
            euPrivacyMode: true,
          },
        }) as AppSettings;

      const app = createApp();
      const disabledResponse = await app.request('http://localhost/widget/config/test_api_key_123');
      const disabledBody = (await disabledResponse.json()) as {
        config: { features: { userActivityCapture: string } };
      };
      expect(disabledBody.config.features.userActivityCapture).toBe('disabled');
    });

    it('returns 404 when project not found', async () => {
      projectResult = null;

      const app = createApp();
      const res = await app.request('http://localhost/widget/config/invalid_key');

      expect(res.status).toBe(404);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('INVALID_API_KEY');
    });

    it('returns widget config', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/widget/config/test_api_key_123');

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        config: {
          projectName: string;
          features: { screenRecording: boolean; recordingMicrophone: boolean };
          theme: unknown;
          position: unknown;
          maxRecordingDurationSeconds: number;
        };
      };
      expect(body.success).toBe(true);
      expect(body.config.projectName).toBe('Test Project');
      expect(body.config.features).toBeDefined();
      expect(body.config.theme).toBeDefined();
      expect(body.config.position).toBeDefined();
      expect(body.config.features.screenRecording).toBe(false);
      expect(body.config.features.recordingMicrophone).toBe(false);
      expect(body.config.maxRecordingDurationSeconds).toBe(180);
    });

    it('projects a single active purpose into the flat v2 response', async () => {
      const { reports } = profile.config;
      Object.assign(reports.capture, {
        enableScreenRecording: true,
        allowRecordingMicrophone: true,
        maxRecordingDurationSeconds: 90,
      });
      Object.assign(reports.launcher, {
        position: 'bottom-left',
        theme: 'dark',
        buttonIcon: null,
        buttonText: { en: 'Custom Text' },
        tooltipText: null,
        absentTexts: ['tooltipText'],
      });
      reports.dialogContent.showPriority = false;
      reports.dialogContent.title = { en: 'Report', de: 'Melden' };
      profile.config.language = { mode: 'manual', defaultLanguage: 'de' };
      const res = await createApp().request('http://localhost/widget/config/test_api_key_123');
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        config: {
          features: { screenRecording: true, recordingMicrophone: true },
          maxRecordingDurationSeconds: 90,
          buttonIcon: null,
          buttonText: { global: { en: 'Custom Text' } },
          tooltipText: { project: null },
          position: 'bottom-left',
          theme: 'dark',
          dialogTitle: { global: { en: 'Report', de: 'Melden' }, builtin: null },
          dialogShowPriority: false,
          language: profile.config.language,
          categories: [{ id: 'bug-report', public: true }],
          profile: { reports: { launcher: { buttonIcon: null, position: 'bottom-left' } } },
        },
      });
    });
  });
});
