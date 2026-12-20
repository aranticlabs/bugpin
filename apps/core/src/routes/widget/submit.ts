import { upgradeInvitationAttribution } from '@shared/widget-invitations';
import { widgetInvitationsService } from '../../services/widget-invitations.service.js';
import { projectPortalUrl } from '../../utils/portal-url.js';
import { withEffectiveBranding } from '../../utils/effective-branding.js';
import { getEEHooks } from '../../utils/ee-hooks.js';
import { publicCategories } from '@shared/categories';
import { Hono } from 'hono';
import { z } from 'zod';
import { reportsService, type MediaFile } from '../../services/reports.service.js';
import { submissionFields } from '../../utils/submission-schema.js';
import { RECORDING_QUALITIES } from '@shared/recording-quality';
import { projectsService } from '../../services/projects.service.js';
import { settingsService } from '../../services/settings.service.js';
import { privacyPolicyService } from '../../services/privacy-policy.service.js';
import { dynamicRateLimiter, widgetSubmitKeyGenerator } from '../../middleware/rate-limit.js';
import { logger } from '../../utils/logger.js';
import { ALLOWED_MEDIA_MIME_TYPES } from '../../storage/files.js';
import { settingsCacheService } from '../../services/settings-cache.service.js';
import { videoQuotaService } from '../../services/video-quota.service.js';
import { resolveSubmitLocale } from '../../utils/locale.js';
import { tooltipLauncherDefaults } from '../../i18n/tooltip-defaults.js';
import { widgetPackageCompatibilityService } from '../../services/widget-package-compatibility.service.js';
import { widgetConfigRequest } from '../../middleware/unsupported-widget.js';
import {
  WORKFLOW_ID_PATTERN,
  getDefaultPriorityId,
  getVisiblePriorities,
  type LauncherTextBundle,
  type ReportMetadata,
} from '@shared/types';
import { prioritiesService } from '../../services/priorities.service.js';
import { normalizeMimeType } from '@shared/mime';
import { resolveLiveAnnotationSettings } from '../../utils/live-annotation-settings.js';
import { reportAnnotationsSchema } from '../../utils/report-annotations-schema.js';

const widget = new Hono();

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
      const statusCode =
        projectResult.code === 'INVALID_API_KEY'
          ? 401
          : projectResult.code === 'ORIGIN_NOT_ALLOWED'
            ? 403
            : 403;
      return c.json(
        { success: false, error: projectResult.code, message: projectResult.error },
        statusCode
      );
    }

    // Project validation successful (access validated, project is active, origin allowed)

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
      // Filter and prepare media files data
      const settings = await settingsCacheService.getAll();
      if (!data.categoryId && mediaFiles.length) {
        const categories = projectResult.value.settings?.categories ?? settings.categories;
        const legacy = publicCategories(categories).find(
          (item) => item.id === 'bug-report' && item.preset === 'bug-report'
        );
        if (legacy?.fields.media === 'hidden') mediaFiles = [];
      }
      const projScreenshot = projectResult.value.settings?.screenshot;
      const globalScreenshot = settings.screenshot;
      const maxScreenshotMb =
        projScreenshot?.maxScreenshotSize ?? globalScreenshot.maxScreenshotSize ?? 10;
      const maxImageMb =
        projScreenshot?.maxImageUploadSizeMb ?? globalScreenshot.maxImageUploadSizeMb ?? 10;
      const maxVideoMb =
        projScreenshot?.maxVideoUploadSizeMb ?? globalScreenshot.maxVideoUploadSizeMb ?? 50;
      const maxVideoUploadMbPerDay =
        projScreenshot?.maxVideoUploadMbPerDay ?? globalScreenshot.maxVideoUploadMbPerDay ?? 2048;
      const enableScreenRecording =
        projScreenshot?.enableScreenRecording ?? globalScreenshot.enableScreenRecording ?? false;
      if (!enableScreenRecording && mediaFiles.some((file) => file.isRecording)) {
        return c.json(
          {
            success: false,
            error: 'SCREEN_RECORDING_DISABLED',
            message: 'Screen recording is disabled for this project.',
          },
          403
        );
      }
      const imageLimitMb = Math.max(maxScreenshotMb, maxImageMb);
      const maxFileSizeBytes = imageLimitMb * 1024 * 1024;
      const maxVideoSizeBytes = maxVideoMb * 1024 * 1024;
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
        projectResult.value.id,
        incomingVideoBytes,
        maxVideoUploadMbPerDay * 1024 * 1024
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
          projectId: projectResult.value.id,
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
        const globalSettingsResult = await settingsService.getAll();
        const globalLanguage = globalSettingsResult.success
          ? globalSettingsResult.value.language
          : undefined;
        const effectiveLanguage = projectResult.value.settings?.language ?? globalLanguage;
        const reporterLocale = resolveSubmitLocale({
          claimed: data.locale,
          projectMode: effectiveLanguage?.mode,
          projectDefault: effectiveLanguage?.defaultLanguage,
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
          metadata: privacyPolicyService.applySubmissionPolicy(
            (data.metadata ?? { timestamp: new Date().toISOString() }) as ReportMetadata,
            settings.privacy,
            projectResult.value.settings,
            settings.diagnostics
          ),
          reporterEmail: data.reporterEmail || undefined,
          reporterName: data.reporterName || undefined,
          reporterLocale,
          submissionId: data.submissionId,
        });

        if (!result.success) {
          return c.json({ success: false, error: result.code, message: result.error }, 400);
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

  // Get branding primary color
  const brandingPrimaryColor = appSettings.branding.primaryColor;

  // Shortcuts for project and global settings
  const projButton = project.settings?.widgetLauncherButton;
  const projDialog = project.settings?.widgetDialog;
  const projScreenshot = project.settings?.screenshot;
  const projLanguage = project.settings?.language ?? appSettings.language;
  const globalButton = appSettings.widgetLauncherButton;
  const globalDialog = appSettings.widgetDialog;
  const projDialogContent = project.settings?.widgetDialogContent;
  const globalDialogContent = appSettings.widgetDialogContent;
  const globalScreenshot = appSettings.screenshot;
  const liveAnnotationSettings = resolveLiveAnnotationSettings(globalScreenshot, projScreenshot);
  const diagnosticPolicy = privacyPolicyService.resolveDiagnosticPolicy(
    appSettings.privacy,
    project.settings,
    appSettings.diagnostics
  );

  // Use project-level settings if defined, otherwise fall back to global settings.
  // For nullable fields (buttonIcon, buttonText, tooltipText), check for undefined specifically
  // because null is a valid explicit value (e.g., "No Icon") and ?? would treat it as unset.
  const useScreenCaptureAPI =
    projScreenshot?.useScreenCaptureAPI ?? globalScreenshot.useScreenCaptureAPI;
  const maxScreenshotSizeMb =
    projScreenshot?.maxScreenshotSize ?? globalScreenshot.maxScreenshotSize;
  const maxImageUploadSizeMb =
    projScreenshot?.maxImageUploadSizeMb ?? globalScreenshot.maxImageUploadSizeMb;
  const maxVideoUploadSizeMb =
    projScreenshot?.maxVideoUploadSizeMb ?? globalScreenshot.maxVideoUploadSizeMb;
  const enableScreenRecording =
    projScreenshot?.enableScreenRecording ?? globalScreenshot.enableScreenRecording;
  const allowRecordingMicrophone =
    projScreenshot?.allowRecordingMicrophone ?? globalScreenshot.allowRecordingMicrophone;
  const maxRecordingDurationSeconds =
    projScreenshot?.maxRecordingDurationSeconds ?? globalScreenshot.maxRecordingDurationSeconds;
  const recordingQuality = projScreenshot?.recordingQuality ?? globalScreenshot.recordingQuality;
  const theme = projButton?.theme ?? globalButton.theme;
  const position = projButton?.position ?? globalButton.position;
  const buttonShape = projButton?.buttonShape ?? globalButton.buttonShape;
  const buttonIcon =
    projButton?.buttonIcon !== undefined ? projButton.buttonIcon : globalButton.buttonIcon;
  const buttonIconSize = projButton?.buttonIconSize ?? globalButton.buttonIconSize;
  const buttonIconStroke = projButton?.buttonIconStroke ?? globalButton.buttonIconStroke;
  const buttonOffsetX = projButton?.buttonOffsetX ?? globalButton.buttonOffsetX;
  const buttonOffsetY = projButton?.buttonOffsetY ?? globalButton.buttonOffsetY;
  const buttonSizeUnit = projButton?.buttonSizeUnit ?? globalButton.buttonSizeUnit;
  const enableHoverScaleEffect =
    projButton?.enableHoverScaleEffect ?? globalButton.enableHoverScaleEffect;
  const enableQuickActions =
    projButton?.enableQuickActions ?? globalButton.enableQuickActions ?? false;
  const tooltipEnabled = projButton?.tooltipEnabled ?? globalButton.tooltipEnabled;

  const buttonTextBundle: LauncherTextBundle = {
    project: projButton && 'buttonText' in projButton ? projButton.buttonText : undefined,
    global: globalButton.buttonText,
    builtin: null,
  };

  const tooltipTextBundle: LauncherTextBundle = {
    project: projButton && 'tooltipText' in projButton ? projButton.tooltipText : undefined,
    global: globalButton.tooltipText,
    builtin: tooltipLauncherDefaults,
  };

  const dialogTextBundle = (
    key: 'title' | 'titlePlaceholder' | 'descriptionPlaceholder' | 'submitButtonText'
  ): LauncherTextBundle => ({
    project: projDialogContent && key in projDialogContent ? projDialogContent[key] : undefined,
    global: globalDialogContent[key],
    builtin: null,
  });
  const dialogShowPriority = projDialogContent?.showPriority ?? globalDialogContent.showPriority;
  const priorityConfig = await prioritiesService.getForProjectSettings(project.settings);
  const dialogPriorities = getVisiblePriorities(priorityConfig).map(({ id, label }) => ({
    id,
    label,
  }));
  const dialogDefaultPriority = getDefaultPriorityId(priorityConfig);

  // Widget Button light mode colors
  const lightButtonColor = projButton?.lightButtonColor ?? globalButton.lightButtonColor;
  const lightTextColor = projButton?.lightTextColor ?? globalButton.lightTextColor;
  const lightButtonHoverColor =
    projButton?.lightButtonHoverColor ?? globalButton.lightButtonHoverColor;
  const lightTextHoverColor = projButton?.lightTextHoverColor ?? globalButton.lightTextHoverColor;

  // Widget Button dark mode colors
  const darkButtonColor = projButton?.darkButtonColor ?? globalButton.darkButtonColor;
  const darkTextColor = projButton?.darkTextColor ?? globalButton.darkTextColor;
  const darkButtonHoverColor =
    projButton?.darkButtonHoverColor ?? globalButton.darkButtonHoverColor;
  const darkTextHoverColor = projButton?.darkTextHoverColor ?? globalButton.darkTextHoverColor;

  // Widget Dialog colors (separate from launcher button)
  const dialogLightButtonColor = projDialog?.lightButtonColor ?? globalDialog.lightButtonColor;
  const dialogLightTextColor = projDialog?.lightTextColor ?? globalDialog.lightTextColor;
  const dialogLightButtonHoverColor =
    projDialog?.lightButtonHoverColor ?? globalDialog.lightButtonHoverColor;
  const dialogLightTextHoverColor =
    projDialog?.lightTextHoverColor ?? globalDialog.lightTextHoverColor;
  const dialogLightBackgroundColor =
    projDialog?.lightBackgroundColor ?? globalDialog.lightBackgroundColor;
  const dialogLightSecondaryColor =
    projDialog?.lightSecondaryColor ?? globalDialog.lightSecondaryColor;
  const dialogLightInputColor = projDialog?.lightInputColor ?? globalDialog.lightInputColor;
  const dialogLightForegroundColor =
    projDialog?.lightForegroundColor ?? globalDialog.lightForegroundColor;
  const dialogLightSecondaryButtonColor =
    projDialog?.lightSecondaryButtonColor ?? globalDialog.lightSecondaryButtonColor;
  const dialogLightSecondaryButtonTextColor =
    projDialog?.lightSecondaryButtonTextColor ?? globalDialog.lightSecondaryButtonTextColor;
  const dialogLightSecondaryButtonHoverColor =
    projDialog?.lightSecondaryButtonHoverColor ?? globalDialog.lightSecondaryButtonHoverColor;
  const dialogLightSecondaryButtonTextHoverColor =
    projDialog?.lightSecondaryButtonTextHoverColor ??
    globalDialog.lightSecondaryButtonTextHoverColor;
  const dialogLightTabBarColor = projDialog?.lightTabBarColor ?? globalDialog.lightTabBarColor;
  const dialogLightActiveTabColor =
    projDialog?.lightActiveTabColor ?? globalDialog.lightActiveTabColor;
  const dialogLightActiveTabTextColor =
    projDialog?.lightActiveTabTextColor ?? globalDialog.lightActiveTabTextColor;
  const dialogLightTabTextColor = projDialog?.lightTabTextColor ?? globalDialog.lightTabTextColor;
  const dialogLightTabTextHoverColor =
    projDialog?.lightTabTextHoverColor ?? globalDialog.lightTabTextHoverColor;
  const dialogDarkButtonColor = projDialog?.darkButtonColor ?? globalDialog.darkButtonColor;
  const dialogDarkTextColor = projDialog?.darkTextColor ?? globalDialog.darkTextColor;
  const dialogDarkButtonHoverColor =
    projDialog?.darkButtonHoverColor ?? globalDialog.darkButtonHoverColor;
  const dialogDarkTextHoverColor =
    projDialog?.darkTextHoverColor ?? globalDialog.darkTextHoverColor;
  const dialogDarkBackgroundColor =
    projDialog?.darkBackgroundColor ?? globalDialog.darkBackgroundColor;
  const dialogDarkSecondaryColor =
    projDialog?.darkSecondaryColor ?? globalDialog.darkSecondaryColor;
  const dialogDarkInputColor = projDialog?.darkInputColor ?? globalDialog.darkInputColor;
  const dialogDarkForegroundColor =
    projDialog?.darkForegroundColor ?? globalDialog.darkForegroundColor;
  const dialogDarkSecondaryButtonColor =
    projDialog?.darkSecondaryButtonColor ?? globalDialog.darkSecondaryButtonColor;
  const dialogDarkSecondaryButtonTextColor =
    projDialog?.darkSecondaryButtonTextColor ?? globalDialog.darkSecondaryButtonTextColor;
  const dialogDarkSecondaryButtonHoverColor =
    projDialog?.darkSecondaryButtonHoverColor ?? globalDialog.darkSecondaryButtonHoverColor;
  const dialogDarkSecondaryButtonTextHoverColor =
    projDialog?.darkSecondaryButtonTextHoverColor ?? globalDialog.darkSecondaryButtonTextHoverColor;
  const dialogDarkTabBarColor = projDialog?.darkTabBarColor ?? globalDialog.darkTabBarColor;
  const dialogDarkActiveTabColor =
    projDialog?.darkActiveTabColor ?? globalDialog.darkActiveTabColor;
  const dialogDarkActiveTabTextColor =
    projDialog?.darkActiveTabTextColor ?? globalDialog.darkActiveTabTextColor;
  const dialogDarkTabTextColor = projDialog?.darkTabTextColor ?? globalDialog.darkTabTextColor;
  const dialogDarkTabTextHoverColor =
    projDialog?.darkTabTextHoverColor ?? globalDialog.darkTabTextHoverColor;

  const whiteLabel = await getEEHooks().getWhiteLabelService()?.getConfig();
  const categories = publicCategories(project.settings.categories ?? appSettings.categories);
  const invitationSettings = await widgetInvitationsService.forWidget(
    project.settings.invitationOverrides,
    categories
  );
  // Return widget configuration
  return c.json({
    success: true,
    config: {
      hidePoweredBy: Boolean(whiteLabel?.enabled && whiteLabel.hidePoweredBy),
      portalUrl: projectPortalUrl(project, appSettings),
      projectName: project.name,
      branding: project.settings?.branding || {},
      brandingPrimaryColor,
      features: {
        screenshot: true, // Always enabled
        annotation: true, // Always enabled for now
        liveAnnotation: liveAnnotationSettings.enableLiveAnnotation,
        attachments: false, // Not implemented yet
        consoleCapture: diagnosticPolicy.consoleCapture,
        networkCapture: diagnosticPolicy.networkCapture,
        storageKeysCapture: diagnosticPolicy.storageKeysCapture,
        userActivityCapture: diagnosticPolicy.userActivityCapture,
        screenRecording: enableScreenRecording,
        recordingMicrophone: enableScreenRecording && allowRecordingMicrophone,
      },
      liveAnnotationSelectorAttributes: liveAnnotationSettings.liveAnnotationSelectorAttributes,
      theme,
      position,
      buttonText: buttonTextBundle,
      buttonShape,
      buttonIcon,
      buttonIconSize,
      buttonIconStroke,
      buttonOffsetX,
      buttonOffsetY,
      buttonSizeUnit,
      // Light mode colors
      lightButtonColor,
      lightTextColor,
      lightButtonHoverColor,
      lightTextHoverColor,
      // Dark mode colors (launcher button)
      darkButtonColor,
      darkTextColor,
      darkButtonHoverColor,
      darkTextHoverColor,
      // Dialog colors (light mode)
      dialogLightButtonColor,
      dialogLightTextColor,
      dialogLightButtonHoverColor,
      dialogLightTextHoverColor,
      dialogLightBackgroundColor,
      dialogLightSecondaryColor,
      dialogLightInputColor,
      dialogLightForegroundColor,
      dialogLightSecondaryButtonColor,
      dialogLightSecondaryButtonTextColor,
      dialogLightSecondaryButtonHoverColor,
      dialogLightSecondaryButtonTextHoverColor,
      dialogLightTabBarColor,
      dialogLightActiveTabColor,
      dialogLightActiveTabTextColor,
      dialogLightTabTextColor,
      dialogLightTabTextHoverColor,
      // Dialog colors (dark mode)
      dialogDarkButtonColor,
      dialogDarkTextColor,
      dialogDarkButtonHoverColor,
      dialogDarkTextHoverColor,
      dialogDarkBackgroundColor,
      dialogDarkSecondaryColor,
      dialogDarkInputColor,
      dialogDarkForegroundColor,
      dialogDarkSecondaryButtonColor,
      dialogDarkSecondaryButtonTextColor,
      dialogDarkSecondaryButtonHoverColor,
      dialogDarkSecondaryButtonTextHoverColor,
      dialogDarkTabBarColor,
      dialogDarkActiveTabColor,
      dialogDarkActiveTabTextColor,
      dialogDarkTabTextColor,
      dialogDarkTabTextHoverColor,
      enableHoverScaleEffect,
      enableQuickActions,
      tooltipEnabled,
      tooltipText: tooltipTextBundle,
      dialogTitle: dialogTextBundle('title'),
      dialogTitlePlaceholder: dialogTextBundle('titlePlaceholder'),
      dialogDescriptionPlaceholder: dialogTextBundle('descriptionPlaceholder'),
      dialogSubmitButtonText: dialogTextBundle('submitButtonText'),
      dialogShowPriority,
      dialogPriorities,
      dialogDefaultPriority,
      categories,
      ...(invitationSettings && { invitationSettings, projectId: project.id }),
      captureMethod: 'visible', // Default capture method
      useScreenCaptureAPI,
      maxScreenshotSizeMb,
      maxImageUploadSizeMb,
      maxVideoUploadSizeMb,
      maxRecordingDurationSeconds,
      recordingQuality,
      language: {
        mode: projLanguage.mode,
        defaultLanguage: projLanguage.defaultLanguage,
      },
    },
  });
});

export { widget as widgetRoutes };
