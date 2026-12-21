import { Hono } from 'hono';
import { z } from 'zod';
import { upgradeInvitationAttribution } from '@shared/widget-invitations';
import { effectiveInvitations } from '@shared/widget-profiles';
import { RECORDING_QUALITIES } from '@shared/recording-quality';
import { WORKFLOW_ID_PATTERN, getDefaultPriorityId, getVisiblePriorities } from '@shared/types';
import { normalizeMimeType } from '@shared/mime';
import { widgetProfilesService } from '../../services/widget-profiles.service.js';
import { resolveWidgetSubmission } from '../../services/widget-submission.service.js';
import { effectiveUploadLimits } from '../../utils/upload-limits.js';
import { publicWidgetProfile } from '../../utils/public-widget-profile.js';
import { projectPortalUrl } from '../../utils/portal-url.js';
import { withEffectiveBranding } from '../../utils/effective-branding.js';
import { getEEHooks } from '../../utils/ee-hooks.js';
import { reportsService, type MediaFile } from '../../services/reports.service.js';
import { submissionFields } from '../../utils/submission-schema.js';
import { projectsService } from '../../services/projects.service.js';
import { settingsService } from '../../services/settings.service.js';
import { privacyPolicyService } from '../../services/privacy-policy.service.js';
import { dynamicRateLimiter, widgetSubmitKeyGenerator } from '../../middleware/rate-limit.js';
import { logger } from '../../utils/logger.js';
import { ALLOWED_MEDIA_MIME_TYPES } from '../../storage/files.js';
import { settingsCacheService } from '../../services/settings-cache.service.js';
import { videoQuotaService } from '../../services/video-quota.service.js';
import { resolveSubmitLocale } from '../../utils/locale.js';
import { widgetPackageCompatibilityService } from '../../services/widget-package-compatibility.service.js';
import { widgetConfigRequest } from '../../middleware/unsupported-widget.js';
import { prioritiesService } from '../../services/priorities.service.js';
import { reportAnnotationsSchema } from '../../utils/report-annotations-schema.js';

const widget = new Hono();

function submissionStatus(code?: string) {
  return code === 'SCREEN_RECORDING_DISABLED' || code === 'PROJECT_INACTIVE' ? 403 : 400;
}

const MAX_DISPLAY_LENGTH = 128;
const CONTROL_CHARS_PATTERN = /[\x00-\x1F\x7F]/g;

function sanitizeForDisplay(value: string): string {
  return value.replace(CONTROL_CHARS_PATTERN, '').slice(0, MAX_DISPLAY_LENGTH);
}

// Retries of one widget submission (offline buffer, other tabs) wait for the first
// request instead of creating a second report next to it.
const submissionsInFlight = new Map<string, Promise<void>>();

function holdSubmission(key: string): () => void {
  let release: () => void = () => undefined;
  submissionsInFlight.set(
    key,
    new Promise<void>((resolve) => {
      release = resolve;
    })
  );
  return () => {
    submissionsInFlight.delete(key);
    release();
  };
}

// The largest idle timeout Bun.serve accepts.
const PROCESSING_IDLE_TIMEOUT_SECONDS = 255;

interface RequestTimeoutServer {
  timeout(request: Request, seconds: number): void;
}

function isRequestTimeoutServer(value: unknown): value is RequestTimeoutServer {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { timeout?: unknown }).timeout === 'function'
  );
}

// Validation Schemas

const submitReportSchema = z.object({
  mediaMetadata: z
    .array(
      z.object({
        filename: z.string().min(1).max(255),
        capturedAt: z.string().datetime().optional(),
        width: z.number().int().positive().max(65535).optional(),
        height: z.number().int().positive().max(65535).optional(),
        durationMs: z.number().int().nonnegative().optional(),
        recordingQuality: z.enum(RECORDING_QUALITIES).optional(),
      })
    )
    .optional(),
  title: z.string().min(4, 'Title must be at least 4 characters').max(200).optional(),
  description: z.string().optional(),
  priority: z.string().regex(WORKFLOW_ID_PATTERN).optional(),
  reporterName: z.string().optional(),
  reporterEmail: z.string().email().optional().or(z.literal('')),
  locale: z.string().optional(),
  ...submissionFields,
  invitationId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
  invitationQuestion: z.string().trim().min(1).max(300).optional(),
  expectedDestination: z.enum(['reports', 'feedback']).optional(),
  metadata: z
    .object({
      url: z.string(),
      title: z.string().optional(),
      referrer: z.string().optional(),
      browser: z.object({
        name: z.string(),
        version: z.string(),
        userAgent: z.string(),
      }),
      device: z.object({
        type: z.enum(['desktop', 'tablet', 'mobile']),
        os: z.string(),
        osVersion: z.string().optional(),
      }),
      viewport: z.object({
        width: z.number(),
        height: z.number(),
        devicePixelRatio: z.number(),
        orientation: z.enum(['landscape', 'portrait']).optional(),
      }),
      timestamp: z.string(),
      timezone: z.string().optional(),
      pageLoadTime: z.number().optional(),
      consoleErrors: z
        .array(
          z.object({
            type: z.enum(['error', 'warn', 'log']),
            message: z.string(),
            source: z.string().optional(),
            line: z.number().optional(),
            timestamp: z.string(),
          })
        )
        .optional(),
      networkErrors: z
        .array(
          z.object({
            url: z.string(),
            method: z.string(),
            status: z.number(),
            statusText: z.string(),
            timestamp: z.string(),
          })
        )
        .optional(),
      userActivity: z
        .array(
          z.object({
            type: z.enum(['button', 'link', 'input', 'select', 'checkbox', 'other']),
            text: z.string().optional(),
            url: z.string().optional(),
            inputType: z.string().optional(),
            timestamp: z.string(),
          })
        )
        .optional(),
      storageKeys: z
        .object({
          cookies: z.array(z.string()),
          localStorage: z.array(z.string()),
          sessionStorage: z.array(z.string()),
        })
        .optional(),
    })
    .or(z.object({ timestamp: z.string() }).strict())
    .optional(),
  annotations: reportAnnotationsSchema.optional(),
});

// Submit Report

widget.post(
  '/submit',
  dynamicRateLimiter({ keyGenerator: widgetSubmitKeyGenerator }),
  async (c) => {
    // Reject deprecated query parameter - API key must be in header
    if (c.req.query('apiKey')) {
      return c.json(
        {
          success: false,
          error: 'DEPRECATED',
          message: 'API key query parameter is deprecated. Use x-api-key header instead.',
        },
        400
      );
    }

    // Get API key from header only
    const apiKey = c.req.header('x-api-key');

    if (!apiKey) {
      return c.json(
        { success: false, error: 'UNAUTHORIZED', message: 'x-api-key header is required' },
        401
      );
    }

    // Validate API key, project active status, and origin
    const origin = c.req.header('origin');
    const projectResult = await projectsService.validateWidgetAccess(apiKey, origin);

    if (!projectResult.success) {
      const statusCode = projectResult.code === 'INVALID_API_KEY' ? 401 : 403;
      return c.json(
        { success: false, error: projectResult.code, message: projectResult.error },
        statusCode
      );
    }

    // Parse request body
    const contentType = c.req.header('content-type') ?? '';
    let body: Record<string, unknown>;
    let mediaFiles: Array<{ file: File; isRecording: boolean }> = [];

    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.parseBody({ all: true });

      // Extract JSON data
      const dataStr = formData['data'] as string;
      if (dataStr) {
        try {
          body = JSON.parse(dataStr);
        } catch {
          return c.json(
            { success: false, error: 'INVALID_JSON', message: 'Invalid JSON in data field' },
            400
          );
        }
      } else {
        body = {};
      }

      // Extract media files (can be single file or array of files)
      const mediaField = formData['media'];
      if (mediaField) {
        if (Array.isArray(mediaField)) {
          mediaFiles = mediaField
            .filter((f): f is File => f instanceof File)
            .map((file) => ({ file, isRecording: false }));
        } else if (mediaField instanceof File) {
          mediaFiles = [{ file: mediaField, isRecording: false }];
        }
      }

      const recordingField = formData['recording'];
      if (Array.isArray(recordingField)) {
        mediaFiles.push(
          ...recordingField
            .filter((file): file is File => file instanceof File)
            .map((file) => ({ file, isRecording: true }))
        );
      } else if (recordingField instanceof File) {
        mediaFiles.push({ file: recordingField, isRecording: true });
      }

      // Also check for legacy 'screenshot' field for backwards compatibility
      if (formData['screenshot'] instanceof File) {
        mediaFiles.push({ file: formData['screenshot'], isRecording: false });
      }
    } else {
      body = await c.req.json();
    }

    upgradeInvitationAttribution(body);
    const validation = submitReportSchema.safeParse(body);
    if (!validation.success) {
      return c.json(
        {
          success: false,
          error: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: validation.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400
      );
    }

    const data = validation.data;
    const projectId = projectResult.value.id;
    const submissionKey = data.submissionId ? `${projectId}:${data.submissionId}` : null;

    // Recordings can wait in the remux queue, and retries wait for the first attempt,
    // without any bytes flowing. The server-wide idle timeout would treat that as a dead
    // connection. The body is fully read by now, so a longer bound cannot hold a socket
    // open for a client that never finishes sending.
    const waitsWithoutTraffic =
      mediaFiles.some((media) => media.isRecording) ||
      (submissionKey !== null && submissionsInFlight.has(submissionKey));
    if (waitsWithoutTraffic && isRequestTimeoutServer(c.env)) {
      c.env.timeout(c.req.raw, PROCESSING_IDLE_TIMEOUT_SECONDS);
    }

    if (submissionKey && data.submissionId) {
      for (
        let pending = submissionsInFlight.get(submissionKey);
        pending;
        pending = submissionsInFlight.get(submissionKey)
      ) {
        await pending;
      }
      const existingId = reportsService.findIdByWidgetSubmission(projectId, data.submissionId);
      if (existingId) {
        return c.json(
          {
            success: true,
            reportId: existingId,
            duplicate: true,
            message: 'Bug report already received',
          },
          200
        );
      }
    }
    const releaseSubmission = submissionKey ? holdSubmission(submissionKey) : () => undefined;

    try {
      // Reading a multipart body or waiting for another submission can outlive an assignment.
      const current = await projectsService.validateWidgetAccess(apiKey, origin);
      if (!current.success) {
        return c.json(
          { success: false, error: current.code, message: current.error },
          current.code === 'INVALID_API_KEY' ? 401 : 403
        );
      }
      const policy = await resolveWidgetSubmission(current.value, data, mediaFiles);
      if (!policy.success) {
        return c.json(
          { success: false, error: policy.code, message: policy.error },
          submissionStatus(policy.code)
        );
      }
      if (policy.value.category.fields.media === 'hidden') mediaFiles = [];
      const settings = await settingsCacheService.getAll();
      const limits = effectiveUploadLimits(
        settings.uploadLimits,
        current.value.settings.uploadLimits
      );
      const maxFileSizeBytes = limits.maxImageUploadSizeMb * 1024 * 1024;
      const maxVideoSizeBytes = limits.maxVideoUploadSizeMb * 1024 * 1024;
      const allowedTypes: readonly string[] = ALLOWED_MEDIA_MIME_TYPES;

      const media: MediaFile[] = [];
      for (const { file, isRecording } of mediaFiles) {
        const mimeType = normalizeMimeType(file.type);
        // Reject unsupported types before copying file contents.
        if (!allowedTypes.includes(mimeType)) {
          logger.warn('Media file rejected: invalid MIME type', {
            filename: file.name,
            mimeType,
          });
          return c.json(
            {
              success: false,
              error: 'UNSUPPORTED_MEDIA_TYPE',
              message: `Unsupported media type "${sanitizeForDisplay(mimeType)}" for "${sanitizeForDisplay(file.name)}".`,
              details: { filename: file.name, mimeType },
            },
            415
          );
        }

        // Reject oversized files before copying file contents.
        const isVideo = mimeType.startsWith('video/');
        const sizeLimit = isVideo ? maxVideoSizeBytes : maxFileSizeBytes;
        if (file.size > sizeLimit) {
          const limitMb = Math.round(sizeLimit / (1024 * 1024));
          const sizeMb = Math.round((file.size / (1024 * 1024)) * 10) / 10;
          logger.warn('Media file rejected: too large', {
            filename: file.name,
            size: file.size,
            limit: sizeLimit,
          });
          return c.json(
            {
              success: false,
              error: 'FILE_TOO_LARGE',
              message: `${isVideo ? 'Video' : 'Image'} "${sanitizeForDisplay(file.name)}" is ${sizeMb}MB; maximum is ${limitMb}MB.`,
              details: {
                filename: file.name,
                size: file.size,
                limit: sizeLimit,
                kind: isVideo ? 'video' : 'image',
              },
            },
            413
          );
        }

        try {
          const buffer = Buffer.from(await file.arrayBuffer());
          const metadata = data.mediaMetadata?.find((item) => item.filename === file.name);
          media.push({
            ...metadata,
            data: buffer,
            filename: file.name,
            mimeType,
            isRecording,
            recordingQuality: isRecording ? metadata?.recordingQuality : undefined,
          });
        } catch (error) {
          logger.error('Failed to process media file', error, { filename: file.name });
          return c.json(
            {
              success: false,
              error: 'FILE_READ_ERROR',
              message: `Failed to read uploaded file "${sanitizeForDisplay(file.name)}"`,
              details: { filename: file.name },
            },
            400
          );
        }
      }

      const incomingVideoBytes = media.reduce(
        (total, file) => total + (file.mimeType.startsWith('video/') ? file.data.length : 0),
        0
      );
      const reservationResult = videoQuotaService.reserve(
        projectId,
        incomingVideoBytes,
        limits.maxVideoUploadMbPerDay * 1024 * 1024
      );
      if (!reservationResult.success) {
        if (reservationResult.code === 'VIDEO_QUOTA_EXCEEDED') {
          return c.json(
            {
              success: false,
              error: reservationResult.code,
              message: reservationResult.error,
            },
            429
          );
        }

        logger.error('Failed to check video upload quota', {
          projectId,
          error: reservationResult.error,
        });
        return c.json(
          {
            success: false,
            error: reservationResult.code,
            message: 'Unable to verify the video upload limit.',
          },
          500
        );
      }

      try {
        const effectiveLanguage = policy.value.language;
        const reporterLocale = resolveSubmitLocale({
          claimed: data.locale,
          projectMode: effectiveLanguage.mode,
          projectDefault: effectiveLanguage.defaultLanguage,
        });

        const result = await reportsService.create({
          apiKey,
          title: data.title,
          categoryId: data.categoryId,
          invitationId: data.invitationId,
          invitationQuestion: data.invitationQuestion,
          expectedDestination: data.expectedDestination,
          rating: data.rating,
          description: data.description,
          priority: data.priority,
          files: media,
          annotations: data.annotations,
          metadata: data.metadata ?? { timestamp: new Date().toISOString() },
          reporterEmail: data.reporterEmail || undefined,
          reporterName: data.reporterName || undefined,
          reporterLocale,
          submissionId: data.submissionId,
        });

        if (!result.success) {
          return c.json(
            { success: false, error: result.code, message: result.error },
            submissionStatus(result.code)
          );
        }

        return c.json(
          {
            success: true,
            reportId: result.value.id,
            message: 'Bug report submitted successfully',
          },
          201
        );
      } finally {
        reservationResult.value();
      }
    } finally {
      releaseSubmission();
    }
  }
);

// Get Widget Config

widget.get('/config/:apiKey', async (c) => {
  const apiKey = c.req.param('apiKey');

  // Validate API key and get project
  const projectResult = await projectsService.validateWidgetAccess(apiKey);

  if (!projectResult.success) {
    const statusCode = projectResult.code === 'INVALID_API_KEY' ? 404 : 403;
    return c.json(
      { success: false, error: projectResult.code, message: projectResult.error },
      statusCode
    );
  }

  const project = projectResult.value;

  void widgetPackageCompatibilityService.observeConfigRequest(widgetConfigRequest(c, project.id));

  // Get global app settings
  const settingsResult = await settingsService.getAll();
  if (!settingsResult.success) {
    return c.json(
      { success: false, error: 'SETTINGS_ERROR', message: 'Failed to load settings' },
      500
    );
  }
  const appSettings = withEffectiveBranding(settingsResult.value);

  const resolved = await widgetProfilesService.resolveForProject(project);
  if (!resolved.success) {
    logger.warn('Widget profile unavailable', {
      projectId: project.id,
      code: resolved.code,
      issues: resolved.issues?.map((issue) => issue.kind),
    });
    return c.json(
      {
        success: false,
        error: 'WIDGET_CONFIG_UNAVAILABLE',
        message: 'Widget configuration unavailable.',
      },
      503
    );
  }
  const {
    profile: { config },
    catalog,
    forms,
  } = resolved.value;
  const profile = publicWidgetProfile(config, forms);
  const invitationSettings = effectiveInvitations(config, catalog);
  const limits = effectiveUploadLimits(appSettings.uploadLimits, project.settings.uploadLimits);
  for (const purpose of [profile.reports, profile.feedback]) {
    if (purpose)
      purpose.capture.maxScreenshotSizeMb = Math.min(
        purpose.capture.maxScreenshotSizeMb,
        limits.maxImageUploadSizeMb
      );
  }
  const diagnostics = privacyPolicyService.resolveDiagnosticPolicy(
    appSettings.privacy,
    forms.reports.categories.some((item) => item.diagnostics)
      ? config.reports.diagnostics
      : undefined
  );
  // Flat clients cannot suspend Reports collectors when switching purposes.
  const flat = profile.reports ?? profile.feedback;
  const launcher = profile.combinedLauncher ?? flat.launcher;
  const priorityConfig = await prioritiesService.getForProjectSettings(project.settings);
  const dialogPriorities = getVisiblePriorities(priorityConfig).map(({ id, label }) => ({
    id,
    label,
  }));
  const dialogDefaultPriority = getDefaultPriorityId(priorityConfig);

  const whiteLabel = await getEEHooks().getWhiteLabelService()?.getConfig();
  return c.json({
    success: true,
    config: {
      hidePoweredBy: Boolean(whiteLabel?.enabled && whiteLabel.hidePoweredBy),
      portalUrl: projectPortalUrl(project, appSettings),
      projectName: project.name,
      branding: project.settings?.branding || {},
      brandingPrimaryColor: appSettings.branding.primaryColor,
      profile,
      ...launcher,
      ...flat.dialog,
      ...flat.capture,
      features: { ...flat.capture.features, attachments: false, ...diagnostics },
      categories: [...flat.categories].sort(
        (a, b) => Number(b.id === flat.defaultCategoryId) - Number(a.id === flat.defaultCategoryId)
      ),
      dialogPriorities,
      dialogDefaultPriority,
      ...(invitationSettings && { invitationSettings, projectId: project.id }),
      maxImageUploadSizeMb: limits.maxImageUploadSizeMb,
      maxVideoUploadSizeMb: limits.maxVideoUploadSizeMb,
      language: config.language,
    },
  });
});

export { widget as widgetRoutes };
