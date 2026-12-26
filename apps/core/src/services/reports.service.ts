import { widgetInvitationsService } from './widget-invitations.service.js';
import { normalizeCategorySubmission } from '@shared/category-submission';
import {
  intakeWorkflow,
  selectedIntake,
  type SubmissionInput,
} from './submission-intake.service.js';
import type { CategoryItem } from '@shared/categories';
import { categoriesService } from './categories.service.js';
import { feedbackReviewService } from './feedback-review.service.js';
import { publishSubmission } from './submission-events.service.js';
import { realtimeService } from './realtime.service.js';
import {
  InvalidReportCursorError,
  reportsRepo,
  type CreateReportData,
  type WorkflowSortOrder,
} from '../database/repositories/reports.repo.js';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { filesRepo, type CreateFileData } from '../database/repositories/files.repo.js';
import {
  saveFile,
  deleteFile,
  deleteReportFiles,
  isReportDeleting,
  withReportDeletionFence,
  createStoredFileHandle,
  type StoredFileHandle,
  validateFile,
  validateFileContent,
} from '../storage/files.js';
import { settingsCacheService } from './settings-cache.service.js';
import { Result } from '../utils/result.js';
import { resolveCorrespondenceLanguage, type UploadLimits } from '@shared/widget-profiles';
import { effectiveUploadLimits } from '../utils/upload-limits.js';
import { videoQuotaService } from './video-quota.service.js';
import { normalizeEmail } from '../utils/email-normalize.js';
import { logger } from '../utils/logger.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';
import { dashboardProjects } from './dashboard-projects.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { getEEHooks } from '../utils/ee-hooks.js';
import { notificationsService } from './notifications.service.js';
import { githubSyncService } from './integrations/github-sync.service.js';
import { syncQueueService } from './integrations/sync-queue.service.js';
import { usersService } from './users.service.js';
import { reportHistoryService } from './report-history.service.js';
import { reportHistoryRepo } from '../database/repositories/report-history.repo.js';
import { reporterOwnershipRepo } from '../database/repositories/reporter-ownership.repo.js';
import { reporterOwnershipService } from './reporter-ownership.service.js';
import { isValidEmail, normalizeUrl } from '../utils/validators.js';
import { effectiveReporterPortal } from '@shared/reporter-portal';
import { inspectRecording, remuxRecording } from './video-remux.service.js';
import {
  findTransition,
  getStatusCategory,
  getStatusLabelFromWorkflow,
  getTransitionName,
  type StatusCategory,
  type WorkflowSettings,
} from '@shared/workflow';
import type { PrioritySettings } from '@shared/priorities';
import type { ChannelSettings } from '@shared/channels';
import { workflowService } from './workflow.service.js';
import { prioritiesService } from './priorities.service.js';
import { channelsService } from './channels.service.js';
import { privacyPolicyService } from './privacy-policy.service.js';
import { resolveWidgetSubmission } from './widget-submission.service.js';
import type {
  Report,
  Submission,
  ReportAnnotations,
  ReportFilter,
  ReportStatus,
  ReportPriority,
  ReportBoardMove,
  ReportMetadata,
  ReportSource,
  ManualReportChannel,
  PaginatedResponse,
  FileType,
  FileRecord,
  LocaleCode,
  StatusChangeDetails,
  SubmittedReportAnnotations,
} from '@shared/types';
import type { MediaMetadata } from '@shared/media-metadata';

// Types

export interface MediaFile extends MediaMetadata {
  data: Buffer | Uint8Array;
  filename: string;
  mimeType: string;
  isRecording?: boolean;
}

export interface CreateReportInput extends SubmissionInput {
  invitationId?: string;
  invitationQuestion?: string;
  apiKey: string;
  priority?: ReportPriority;
  files?: MediaFile[];
  annotations?: SubmittedReportAnnotations;
  metadata: ReportMetadata;
  reporterEmail?: string;
  reporterName?: string;
  reporterLocale?: LocaleCode;
}

export interface CreateManualReportInput extends SubmissionInput {
  projectId: string;
  priority?: ReportPriority;
  assignedTo?: string | null;
  reporterLocale?: LocaleCode;
  reporterEmail?: string;
  reporterName?: string;
  url?: string;
  channel?: ManualReportChannel;
  files?: MediaFile[];
}

export interface UpdateReportInput {
  title?: string;
  description?: string;
  status?: ReportStatus;
  priority?: ReportPriority;
  assignedTo?: string | null;
  resolvedBy?: string;
  /** Stored in the history when the status transition asks for one */
  reason?: string;
}

async function validateAssignee(assignedTo: string | null | undefined): Promise<Result<void>> {
  if (assignedTo === undefined || assignedTo === null) {
    return Result.ok(undefined);
  }

  const assigneeResult = await usersService.getAssignableById(assignedTo);
  if (!assigneeResult.success) {
    return Result.fail(assigneeResult.error, 'INVALID_ASSIGNEE');
  }

  return Result.ok(undefined);
}

async function resolveDefaultAssignee(projectId: string, userId: string | null | undefined) {
  if (!userId) {
    return undefined;
  }

  const assigneeResult = await usersService.getAssignableById(userId);
  if (!assigneeResult.success) {
    logger.warn('Skipping invalid project default assignee during report creation', {
      projectId,
      userId,
      code: assigneeResult.code,
    });
    return undefined;
  }

  return userId;
}

function normalizeOptionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeOptionalUrl(value: string | undefined): string | undefined {
  const normalized = value ? normalizeUrl(value) : '';
  return normalized || undefined;
}

function determineFileType(mimeType: string): FileType {
  if (mimeType.startsWith('video/')) {
    return 'video';
  }

  if (mimeType.startsWith('image/')) {
    return 'screenshot';
  }

  return 'attachment';
}

function fileLimitMb(limits: UploadLimits, type: FileType): number {
  return type === 'video' ? limits.maxVideoUploadSizeMb : limits.maxImageUploadSizeMb;
}

function validateSubmittedFiles(
  projectId: string,
  files: MediaFile[] | undefined,
  limits: UploadLimits,
  source: ReportSource
): Result<void> {
  let videoBytes = 0;
  for (const file of files ?? []) {
    const type = determineFileType(file.mimeType);
    const maxSizeMb = fileLimitMb(limits, type);
    if (source === 'manual') {
      const validation = validateFile({
        data: file.data,
        mimeType: file.mimeType,
        type,
        maxSizeMb,
      });
      if (!validation.success) return validation;
    } else if (file.data.byteLength > maxSizeMb * 1024 * 1024) {
      return Result.fail(`File exceeds the ${maxSizeMb}MB limit`, 'FILE_TOO_LARGE');
    }
    if (type === 'video') videoBytes += file.data.byteLength;
  }
  if (source === 'manual') return Result.ok(undefined);
  // The widget route already holds a reservation for this batch.
  return videoQuotaService.check(
    projectId,
    videoBytes,
    limits.maxVideoUploadMbPerDay * 1024 * 1024,
    source !== 'widget'
  );
}

// Limits apply to the uploaded bytes; remuxing a recording can grow the stored file slightly.
async function persistReportFile(
  projectId: string,
  file: CreateFileData,
  source: ReportSource,
  uploadedBytes: number
): Promise<Result<FileRecord>> {
  return runSettingsWrite(async () => {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'PROJECT_NOT_FOUND');
    const settings = await settingsCacheService.getAll();
    const limits = effectiveUploadLimits(settings.uploadLimits, project.settings.uploadLimits);
    const limit = fileLimitMb(limits, file.type);
    if (uploadedBytes > limit * 1024 * 1024)
      return Result.fail(`File exceeds the ${limit}MB limit`, 'FILE_TOO_LARGE');
    if (file.type === 'video' && source !== 'manual') {
      const quota = videoQuotaService.check(
        projectId,
        uploadedBytes,
        limits.maxVideoUploadMbPerDay * 1024 * 1024,
        source !== 'widget'
      );
      if (!quota.success) return quota;
    }
    if (isReportDeleting(file.reportId)) return Result.fail('Report not found', 'NOT_FOUND');
    return Result.ok(await filesRepo.create(file));
  });
}

interface RecordingPolicy {
  allowMicrophone: boolean;
  maxDurationSeconds: number;
}

// Browsers stop recorders asynchronously and container timestamps round, so a recording stopped
// exactly at the limit can measure slightly longer.
const RECORDING_DURATION_TOLERANCE_SECONDS = 5;

/**
 * Recordings the server cannot parse are kept, matching the remux fallback: the same bytes are
 * accepted through the regular media field, so failing closed here would not add protection.
 */
async function checkRecordingPolicy(
  file: MediaFile,
  policy: RecordingPolicy
): Promise<Result<void>> {
  const inspection = await inspectRecording(file);
  if (!inspection.success) {
    logger.warn('Recording inspection failed, skipping policy checks', {
      filename: file.filename,
      reason: inspection.error,
      code: inspection.code,
    });
    return Result.ok(undefined);
  }

  if (inspection.value.hasAudio && !policy.allowMicrophone) {
    return Result.fail(
      'Recording contains audio but microphone recording is disabled',
      'RECORDING_AUDIO_NOT_ALLOWED'
    );
  }

  if (
    inspection.value.durationSeconds >
    policy.maxDurationSeconds + RECORDING_DURATION_TOLERANCE_SECONDS
  ) {
    return Result.fail(
      `Recording is ${Math.round(inspection.value.durationSeconds)} seconds; maximum is ${policy.maxDurationSeconds} seconds`,
      'RECORDING_TOO_LONG'
    );
  }

  return Result.ok(undefined);
}

async function saveSubmittedFiles(
  report: Submission,
  files: MediaFile[] | undefined,
  strict: boolean,
  recordingPolicy: RecordingPolicy | undefined,
  requiresMedia: boolean
): Promise<Result<Map<string, string | null>>> {
  const reportId = report.id;
  let savedMedia = false;
  const savedImageIds = new Map<string, string | null>();
  for (const file of files ?? []) {
    const fileType = determineFileType(file.mimeType);

    if (!strict) {
      const validation = validateFileContent({
        data: file.data,
        mimeType: file.mimeType,
        type: fileType,
      });
      if (!validation.success) {
        logger.warn('Submitted file rejected', {
          filename: file.filename,
          mimeType: file.mimeType,
          reason: validation.error,
          code: validation.code,
        });
        continue;
      }
    }

    if (file.isRecording && recordingPolicy) {
      const policyCheck = await checkRecordingPolicy(file, recordingPolicy);
      if (!policyCheck.success) {
        if (strict) {
          return policyCheck;
        }
        logger.warn('Submitted file rejected', {
          filename: file.filename,
          mimeType: file.mimeType,
          reason: policyCheck.error,
          code: policyCheck.code,
        });
        continue;
      }
    }

    let unrecordedPath: string | undefined;
    try {
      let data = file.data;
      if (file.isRecording) {
        const remuxResult = await remuxRecording(file);
        if (remuxResult.success) {
          data = remuxResult.value;
        } else {
          logger.warn('Recording remux failed, storing original', {
            filename: file.filename,
            reason: remuxResult.error,
            code: remuxResult.code,
          });
        }
      }

      const savedFile = await saveFile({
        reportId,
        type: fileType,
        filename: file.filename,
        mimeType: file.mimeType,
        data,
      });

      unrecordedPath = savedFile.path;
      const persisted = await persistReportFile(
        report.projectId,
        {
          reportId,
          type: fileType,
          filename: savedFile.filename,
          path: savedFile.path,
          mimeType: savedFile.mimeType,
          sizeBytes: savedFile.sizeBytes,
          width: savedFile.width ?? file.width,
          height: savedFile.height ?? file.height,
          capturedAt: file.capturedAt,
          durationMs: fileType === 'video' ? file.durationMs : undefined,
          recordingQuality: file.isRecording ? file.recordingQuality : undefined,
        },
        report.source,
        file.data.byteLength
      );
      if (!persisted.success) {
        await deleteFile(savedFile.path);
        return persisted;
      }
      unrecordedPath = undefined;
      const fileRecord = persisted.value;

      if (fileType !== 'attachment') savedMedia = true;
      if (fileType === 'screenshot' && !file.isRecording) {
        // A filename shared by multiple saved images cannot identify a single capture.
        savedImageIds.set(file.filename, savedImageIds.has(file.filename) ? null : fileRecord.id);
      }

      logger.info('Submitted file saved for report', {
        reportId,
        fileId: fileRecord.id,
        type: fileType,
      });
    } catch (error) {
      if (unrecordedPath) await deleteFile(unrecordedPath);
      logger.error('Failed to save submitted file', error, {
        reportId,
        filename: file.filename,
      });

      if (strict) {
        return Result.fail('Failed to save uploaded file', 'FILE_SAVE_FAILED');
      }
    }
  }

  if (requiresMedia && !savedMedia)
    return Result.fail('A valid image or video is required', 'INVALID_CATEGORY_FIELD');
  return Result.ok(savedImageIds);
}

function resolveAnnotationFiles(
  annotations: SubmittedReportAnnotations,
  savedImageIds: ReadonlyMap<string, string | null>
): ReportAnnotations {
  const pageMarks = annotations.pageMarks?.flatMap((group) => {
    const fileId = savedImageIds.get(group.filename);
    return fileId ? [{ ...group, fileId }] : [];
  });
  const canvasAnnotations = annotations.canvasAnnotations?.flatMap(({ filename, objects }) => {
    if (filename === undefined) return [{ objects }];
    const fileId = savedImageIds.get(filename);
    return fileId ? [{ filename, objects, fileId }] : [];
  });
  return {
    version: annotations.version,
    ...(pageMarks?.length ? { pageMarks } : {}),
    ...(canvasAnnotations?.length ? { canvasAnnotations } : {}),
  };
}

async function createForProject(
  project: Awaited<ReturnType<typeof projectsRepo.findById>> extends infer T
    ? NonNullable<T>
    : never,
  input: SubmissionInput & {
    invitationId?: string;
    invitationQuestion?: string;
    priority?: ReportPriority;
    annotations?: SubmittedReportAnnotations;
    metadata: ReportMetadata;
    reporterEmail?: string;
    reporterName?: string;
    reporterLocale?: LocaleCode;
    files?: MediaFile[];
  },
  options: {
    source: ReportSource;
    requestedAssignee?: string | null;
    strictFileValidation: boolean;
    createdByUserId?: string | null;
  }
): Promise<Result<Submission>> {
  const access = checkProjectLicense(project.id);
  if (!access.success) return access;

  if (input.title && input.title.length > 200) {
    return Result.fail('Title must be at most 200 characters', 'INVALID_TITLE');
  }

  let reporterEmail = normalizeOptionalText(input.reporterEmail);
  if (reporterEmail && !isValidEmail(reporterEmail)) {
    return Result.fail('Invalid email address', 'INVALID_EMAIL');
  }

  let assignedTo: string | undefined;
  if (options.requestedAssignee === undefined) {
    assignedTo = await resolveDefaultAssignee(project.id, project.settings?.defaultAssigneeUserId);
  } else if (options.requestedAssignee !== null) {
    const assigneeValidation = await validateAssignee(options.requestedAssignee);
    if (!assigneeValidation.success) {
      return assigneeValidation;
    }

    assignedTo = options.requestedAssignee;
  }

  let annotations: SubmittedReportAnnotations | undefined;
  let recordingPolicy: RecordingPolicy | undefined;

  // Queued with the settings writes, so the status, priority and channel cannot be deleted between
  // checking them and inserting the report.
  let requiresMedia = false;
  let replay = false;
  const inserted = await runSettingsWrite(async (): Promise<Result<Submission>> => {
    const current = await projectsRepo.findById(project.id);
    if (!current) return Result.fail('Project not found', 'PROJECT_NOT_FOUND');
    if (input.submissionId) {
      const id = reportsRepo.findIdBySubmission(project.id, input.submissionId);
      const previous = id && reportsRepo.findByIdSync(id);
      if (previous) {
        if (previous.source !== options.source)
          return Result.fail('Submission ID unavailable', 'INVALID_SUBMISSION_ID');
        replay = true;
        return Result.ok(previous);
      }
    }
    const currentSettings = await settingsCacheService.getAll();
    const portalEnabled = effectiveReporterPortal(current.settings, currentSettings).enabled;
    const widget = options.source === 'widget';
    let category: CategoryItem | undefined;
    if (widget) {
      if (!current.isActive) return Result.fail('Project is inactive', 'PROJECT_INACTIVE');
      const policy = await resolveWidgetSubmission(current, input, input.files);
      if (!policy.success) return policy;
      category = policy.value.category;
      const { capture, diagnostics } = policy.value;
      recordingPolicy = {
        allowMicrophone: capture.allowRecordingMicrophone,
        maxDurationSeconds: capture.maxRecordingDurationSeconds,
      };
      if (diagnostics) {
        input = {
          ...input,
          metadata: privacyPolicyService.applySubmissionPolicy(
            input.metadata,
            currentSettings.privacy,
            diagnostics
          ),
        };
      }
      if (input.annotations && category.fields.media !== 'hidden') {
        const enabled = capture.enableLiveAnnotation
          ? input.annotations
          : {
              version: input.annotations.version,
              canvasAnnotations: input.annotations.canvasAnnotations,
            };
        annotations = privacyPolicyService.sanitizeAnnotations(enabled, currentSettings.privacy);
      }
    } else {
      const selected = await categoriesService.select(project.id, input.categoryId, options.source);
      if (!selected.success) return selected;
      category = selected.value;
    }
    const legacyWidget = widget && input.categoryId === undefined;
    if (legacyWidget && category) {
      // Older clients always supply the old form fields and cannot know which ones are hidden.
      const fields = category.fields;
      if (fields.email === 'hidden') reporterEmail = undefined;
      input = {
        ...input,
        reporterEmail,
        reporterName: fields.name === 'hidden' ? undefined : input.reporterName,
        priority: fields.priority === 'hidden' ? undefined : input.priority,
        description: fields.description === 'hidden' ? undefined : input.description,
        files: fields.media === 'hidden' ? undefined : input.files,
      };
    }
    const limits = effectiveUploadLimits(
      currentSettings.uploadLimits,
      current.settings.uploadLimits
    );
    const fileValidation = validateSubmittedFiles(project.id, input.files, limits, options.source);
    if (!fileValidation.success) return fileValidation;
    const reportData: Omit<CreateReportData, 'status' | 'priority' | 'title'> = {
      projectId: project.id,
      source: options.source,
      description: normalizeOptionalText(input.description),
      metadata: input.metadata,
      reporterEmail,
      reporterName: normalizeOptionalText(input.reporterName),
      reporterLocale: resolveCorrespondenceLanguage({
        submission: input.reporterLocale,
        project: current.settings.correspondenceLanguage,
        global: currentSettings.correspondenceLanguage,
      }),
      claimableEmail:
        options.source === 'widget' && portalEnabled && reporterEmail
          ? normalizeEmail(reporterEmail)
          : undefined,
    };

    const normalized = widget
      ? normalizeCategorySubmission(
          category,
          { ...input, annotations },
          !!input.files?.length,
          legacyWidget
        )
      : undefined;
    if (normalized && !normalized.success) return normalized;
    const intake = selectedIntake(
      category,
      input,
      reportData.reporterLocale,
      {
        source: options.source,
        hasFiles: !!input.files?.length,
        hasMedia: !!input.files?.some((file) => determineFileType(file.mimeType) !== 'attachment'),
      },
      normalized
    );
    if (!intake.success) return intake;
    if (normalized) {
      const attribution = widgetInvitationsService.attribution(category, input);
      if (!attribution.success) return attribution;
      Object.assign(reportData, attribution.value);
      reportData.metadata = normalized.value.metadata;
      annotations = normalized.value.annotations;
      requiresMedia = !legacyWidget && category?.fields.media === 'required';
      if (
        requiresMedia &&
        !input.files?.some((file) => {
          const type = determineFileType(file.mimeType);
          return (
            type !== 'attachment' &&
            validateFileContent({ data: file.data, mimeType: file.mimeType, type }).success
          );
        })
      )
        return Result.fail('Attach a valid image or video', 'INVALID_CATEGORY_FIELD');
    }
    const [workflow, priorityConfig, channelConfig] = await Promise.all([
      workflowService.getForProjectSettings(current.settings),
      prioritiesService.getForProjectSettings(current.settings),
      channelsService.getForProjectSettings(current.settings),
    ]);
    // A team member is told about an unavailable choice; a widget visitor gets the default.
    if (options.source === 'manual') {
      const channelValid = validateChannelField(
        channelConfig,
        input.metadata.manualContext?.channel
      );
      if (!channelValid.success) return channelValid;
    }
    const fields = intakeWorkflow(
      options.source,
      intake.value.originalDestination,
      workflow,
      priorityConfig,
      input.priority
    );
    if (!fields.success) return fields;
    if (input.priority && input.priority !== fields.value.priority) {
      logger.info('Submitted priority is not available in the project priorities', {
        projectId: project.id,
        submitted: input.priority,
        used: fields.value.priority,
      });
    }
    return Result.ok(
      await reportsRepo.create({
        ...reportData,
        ...intake.value,
        ...fields.value,
        assignedTo: fields.value.status ? assignedTo : undefined,
      })
    );
  });
  if (!inserted.success || replay) return inserted;
  let report = inserted.value;

  const saveFilesResult = await saveSubmittedFiles(
    report,
    input.files,
    options.strictFileValidation,
    recordingPolicy,
    requiresMedia
  );
  if (!saveFilesResult.success) {
    await deleteReportFiles(report.id);
    await filesRepo.deleteByReportId(report.id);
    await reportsRepo.delete(report.id);
    return saveFilesResult;
  }

  if (annotations) {
    const resolved = resolveAnnotationFiles(annotations, saveFilesResult.value);
    const saved = Result.try(() =>
      reportsRepo.transaction(() => {
        reportsRepo.applyUpdate(report.id, { annotations: resolved });
        return reportsRepo.findByIdSync(report.id);
      })
    );
    if (saved.success && saved.value) {
      report = saved.value;
    } else {
      logger.error(
        'Failed to store submitted annotations',
        saved.success ? 'Report not found' : saved.error,
        { reportId: report.id }
      );
    }
  }

  logger.info('Report created', {
    reportId: report.id,
    projectId: project.id,
    title: report.title,
    source: report.source,
  });

  await reportHistoryService.record(report.id, options.createdByUserId ?? null, 'created');

  if (report.assignedTo) {
    await reportHistoryService.record(
      report.id,
      options.createdByUserId ?? null,
      'assignee_changed',
      null,
      report.assignedTo
    );
  }

  publishSubmission(report, options.source);
  return Result.ok(report);
}

// Service

type ReportChanges = Record<string, { old: unknown; new: unknown }>;

/** Webhooks, notifications, and GitHub sync for committed report changes; none of them block */
function announceReportChanges(report: Report, changes: ReportChanges): void {
  realtimeService.publish('report.updated', { reportId: report.id, projectId: report.projectId });
  // Trigger webhooks via EE hooks if there are changes (async, don't block)
  if (Object.keys(changes).length > 0) {
    getEEHooks()
      .onReportUpdated(report, changes)
      .catch((error) => {
        logger.error('Failed to trigger webhooks for report update', error, {
          reportId: report.id,
        });
      });
  }

  // Send email notifications for changes (async, don't block)
  if (changes.status) {
    notificationsService
      .notifyStatusChange(report, changes.status.old as string, changes.status.new as string)
      .catch((error) => {
        logger.error('Failed to send status change notification', error, { reportId: report.id });
      });

    // Notify reporter of status change (async, don't block)
    notificationsService
      .notifyReporterStatusChange(
        report,
        changes.status.old as ReportStatus,
        changes.status.new as ReportStatus
      )
      .catch((error) => {
        logger.error('Failed to send reporter status change notification', error, {
          reportId: report.id,
        });
      });
  }

  if (changes.priority) {
    notificationsService
      .notifyPriorityChange(report, changes.priority.old as string, changes.priority.new as string)
      .catch((error) => {
        logger.error('Failed to send priority change notification', error, { reportId: report.id });
      });

    // Notify reporter of priority change (async, don't block)
    notificationsService
      .notifyReporterPriorityChange(
        report,
        changes.priority.old as ReportPriority,
        changes.priority.new as ReportPriority
      )
      .catch((error) => {
        logger.error('Failed to send reporter priority change notification', error, {
          reportId: report.id,
        });
      });
  }

  if (changes.assignedTo && changes.assignedTo.new) {
    notificationsService
      .notifyAssignment(report, changes.assignedTo.new as string)
      .catch((error) => {
        logger.error('Failed to send assignment notification', error, { reportId: report.id });
      });

    notificationsService
      .notifyReporterAssignment(
        report,
        (changes.assignedTo.old as string | undefined) ?? undefined,
        changes.assignedTo.new as string
      )
      .catch((error) => {
        logger.error('Failed to send reporter assignment notification', error, {
          reportId: report.id,
        });
      });
  }

  // If report has GitHub issue and there are changes, queue update sync (async, don't block)
  if (report.githubIssueNumber && Object.keys(changes).length > 0) {
    githubSyncService
      .getAutoSyncIntegration(report.projectId)
      .then((integration) => {
        if (integration) {
          syncQueueService.enqueue(report.id, integration.id).catch((error) => {
            logger.error('Failed to queue report update for sync', error, { reportId: report.id });
          });
        }
      })
      .catch((error) => {
        logger.error('Failed to check for auto-sync integration', error, {
          projectId: report.projectId,
        });
      });
  }
}

const MIN_BOARD_GAP = 1e-6;

/** A position between two neighbors, or null when they are too close to fit another one */
export function positionBetween(previous?: number, next?: number): number | null {
  if (previous === undefined) return next === undefined ? 0 : next - 1;
  if (next === undefined) return previous + 1;
  if (next - previous < MIN_BOARD_GAP) return null;
  return (previous + next) / 2;
}

/** Status and priority order for sorting: one project's config, or all configs combined */
async function workflowSortOrder(projectId?: string): Promise<WorkflowSortOrder> {
  const [workflow, priorityConfig] = projectId
    ? await Promise.all([
        workflowService.getForProject(projectId),
        prioritiesService.getForProject(projectId),
      ])
    : await Promise.all([
        workflowService.getEffectiveForProjects().then((res) => res.merged),
        prioritiesService.getEffectiveForProjects().then((res) => res.merged),
      ]);
  return {
    statuses: workflow.statuses.map((item) => item.id),
    priorities: priorityConfig.priorities.map((item) => item.id),
  };
}

/** The positions a dropped report goes between, from the neighbors that are still in the column */
function boardBounds(
  id: string,
  target: ReportBoardMove
): { above: number | undefined; below: number | undefined } {
  const placements = reportsRepo.boardPlacements(
    [target.previousId, target.nextId].filter((neighborId): neighborId is string =>
      Boolean(neighborId)
    )
  );
  const column = target.status;
  const inColumn = (neighborId: string | null | undefined) => {
    const placement = neighborId ? placements.get(neighborId) : undefined;
    return placement && placement.status === column ? placement : undefined;
  };
  const previous = inColumn(target.previousId);
  const next = inColumn(target.nextId);

  // The card above anchors the drop and the card below it is looked up again, so a client with
  // an outdated view of the column still places the report directly under that card.
  if (previous) {
    return {
      above: previous.position,
      below: reportsRepo.adjacentBoardPosition(column, id, { after: previous.position }),
    };
  }
  if (next) {
    return {
      above: reportsRepo.adjacentBoardPosition(column, id, { before: next.position }),
      below: next.position,
    };
  }
  // Neighbors that left the column since the client loaded it: a drop below a card goes to the
  // end of the column, anything else to the top.
  if (target.previousId) {
    return {
      above: reportsRepo.adjacentBoardPosition(column, id, 'last'),
      below: undefined,
    };
  }
  return { above: undefined, below: reportsRepo.adjacentBoardPosition(column, id, 'first') };
}

function statusUpdates(
  status: ReportStatus,
  userId: string | undefined,
  category: StatusCategory
): Partial<Report> {
  return category === 'resolved' && userId ? { status, resolvedBy: userId } : { status };
}

function transitionNotAllowed<T>(workflow: WorkflowSettings, from: string, to: string): Result<T> {
  return Result.fail(
    `Transition from "${getStatusLabelFromWorkflow(workflow, from)}" to "${getStatusLabelFromWorkflow(workflow, to)}" is not allowed by the workflow`,
    'INVALID_STATUS_TRANSITION'
  );
}

/**
 * Checks a status change against the report's workflow. Returns what the history keeps about the
 * step, or nothing when the status stays the same.
 */
function checkStatusChange(
  workflow: WorkflowSettings,
  from: string,
  to: string | undefined,
  reason: string | undefined
): Result<StatusChangeDetails | undefined> {
  const statusValid = validateStatusField(workflow, to, from);
  if (!statusValid.success) return statusValid;
  if (to === undefined || to === from) return Result.ok(undefined);
  const transition = findTransition(workflow, from, to);
  if (!transition) return transitionNotAllowed(workflow, from, to);
  const details: StatusChangeDetails = {
    transitionId: transition.id,
    label: getTransitionName(transition),
  };
  if (!transition.requiresReason) return Result.ok(details);
  const given = reason?.trim();
  if (!given) {
    return Result.fail(
      `Moving a report to "${getStatusLabelFromWorkflow(workflow, to)}" needs a reason`,
      'TRANSITION_REASON_REQUIRED'
    );
  }
  return Result.ok({ ...details, reason: given });
}

interface PlannedBoardMove {
  report: Report;
  status: string;
  category: StatusCategory;
  from: StatusCategory;
  details?: StatusChangeDetails;
}

function validateStatusField(
  workflow: WorkflowSettings,
  value: string | undefined,
  existingValue?: string
): Result<void> {
  if (value === undefined) return Result.ok(undefined);
  if (existingValue !== undefined && value === existingValue) return Result.ok(undefined);
  const found = workflow.statuses.find((s) => s.id === value && !s.archived);
  if (!found) return Result.fail(`Invalid status: "${value}"`, 'INVALID_STATUS');
  return Result.ok(undefined);
}

function validatePriorityField(
  priorities: PrioritySettings,
  value: string | undefined,
  existingValue?: string
): Result<void> {
  if (value === undefined) return Result.ok(undefined);
  if (existingValue !== undefined && value === existingValue) return Result.ok(undefined);
  const found = priorities.priorities.find((p) => p.id === value && !p.archived);
  if (!found) return Result.fail(`Invalid priority: "${value}"`, 'INVALID_PRIORITY');
  return Result.ok(undefined);
}

function validateChannelField(
  channels: ChannelSettings,
  value: string | undefined,
  existingValue?: string
): Result<void> {
  if (value === undefined) return Result.ok(undefined);
  if (existingValue !== undefined && value === existingValue) return Result.ok(undefined);
  const found = channels.channels.find((c) => c.id === value && !c.archived);
  if (!found) return Result.fail(`Invalid channel: "${value}"`, 'INVALID_CHANNEL');
  return Result.ok(undefined);
}

class BoardPlacementError extends Error {}

const MAX_BOARD_MOVE = 100;
// A unit gap fits 20 midpoint insertions, including one when the gap equals MIN_BOARD_GAP.
const UNIT_GAP_CAPACITY = Math.floor(Math.log2(1 / MIN_BOARD_GAP)) + 1;

/** How many cards fit before the first renumber. Leave rounding ties to placeOnBoard. */
function cardsBeforeRenumber(above: number, below: number, count: number): number | undefined {
  for (let i = 0; i < count; i++) {
    const midpoint = positionBetween(above, below);
    if (midpoint === null) return i;
    if (midpoint <= above || midpoint >= below) return;
    above = midpoint;
  }
  return undefined;
}

/** Positions to write together, up to the last required renumber on mixed boards. */
function boardBlockPositions(
  moves: PlannedBoardMove[],
  target: ReportBoardMove
): number[] | undefined {
  const { previousId, nextId, status } = target;
  const count = moves.length;
  if (!previousId || !nextId) return;
  if (moves.some(({ report }) => report.status !== status)) return;
  const mixed = reportsRepo.hasOtherBoardColumns(status);
  if (mixed && count <= 2 * UNIT_GAP_CAPACITY) return;

  const neighbors = reportsRepo.boardPlacements([previousId, nextId]);
  const previous = neighbors.get(previousId);
  const next = neighbors.get(nextId);
  if (previous?.status !== status || next?.status !== status) return;
  const above = previous.position;
  const below = next.position;
  const step = (below - above) / (count + 1);
  if (!Number.isFinite(step) || step < MIN_BOARD_GAP) return;

  // Check the whole column, including hidden and still-to-be-moved cards.
  const first = cardsBeforeRenumber(above, below, count);
  if (first === undefined) return;
  if (reportsRepo.adjacentBoardPosition(status, previousId, { after: above }) !== below) return;
  let prefix = count;
  if (mixed) {
    // Cross-status cursors need the exact positions. Each renumber restores a unit gap
    // between the last inserted card and the lower neighbor. Skip only intermediate
    // renumbers. The last one must have at least one card left to place.
    const intervals = Math.floor((count - first - 1) / UNIT_GAP_CAPACITY);
    if (intervals === 0) return;
    prefix = first + intervals * UNIT_GAP_CAPACITY;
  }

  const size = reportsRepo.untiedBoardColumnSize(status);
  if (size === undefined) return;
  // Even the smallest midpoint offset must be exactly representable at the largest rank.
  if (mixed && !Number.isSafeInteger(size * 2 ** UNIT_GAP_CAPACITY)) return;

  const positions: number[] = [];
  let last = above;
  for (let i = 1; i <= prefix; i++) {
    const position = above + step * i;
    if (position - last < MIN_BOARD_GAP) return;
    positions.push(position);
    last = position;
  }
  if (below - last < MIN_BOARD_GAP) return;
  return positions;
}

/** Writes a report's position between its neighbors, renumbering the column when they touch */
function placeOnBoard(id: string, target: ReportBoardMove): void {
  let { above, below } = boardBounds(id, target);
  let position = positionBetween(above, below);
  if (position === null) {
    reportsRepo.renumberBoardColumn(target.status);
    ({ above, below } = boardBounds(id, target));
    position = positionBetween(above, below);
  }
  if (position === null) {
    throw new BoardPlacementError('No room between the neighbors after renumbering');
  }
  reportsRepo.setBoardPosition(id, position);
}

interface Promotion {
  categoryId?: string;
  title: string;
  description?: string;
  status?: string;
  priority?: string;
  assignedTo?: string | null;
}

function changeCategory(report: Submission, category: CategoryItem, userId: string): void {
  const categoryId = category.id;
  if (report.categoryId === categoryId) return;
  reportsRepo.reclassify(report.id, categoryId, category.preset);
  reportHistoryRepo.insert({
    reportId: report.id,
    userId,
    action: 'category_changed',
    oldValue: report.categoryId,
    newValue: categoryId,
  });
}

export const reportsService = {
  async reclassify(id: string, categoryId: string, userId: string): Promise<Result<Submission>> {
    const result = await runSettingsWrite(async (): Promise<Result<Submission>> => {
      const current = reportsRepo.findByIdSync(id);
      if (!current) return Result.fail('Report not found', 'NOT_FOUND');
      const access = checkProjectLicense(current.projectId);
      if (!access.success) return access;
      const selection = await categoriesService.select(current.projectId, categoryId, 'manual');
      if (!selection.success) return selection;
      const category = selection.value;
      if (!category) return Result.fail('Category unavailable', 'INVALID_CATEGORY');
      return reportsRepo.transaction(() => {
        const report = reportsRepo.findByIdSync(id);
        if (!report) return Result.fail<Submission>('Report not found', 'NOT_FOUND');
        changeCategory(report, category, userId);
        return Result.ok({ ...report, categoryId });
      });
    });
    if (result.success)
      realtimeService.publish('report.updated', {
        reportId: id,
        projectId: result.value.projectId,
      });
    return result;
  },

  async promote(id: string, input: Promotion, userId: string): Promise<Result<Report>> {
    const title = input.title.trim();
    if (title.length < 4 || title.length > 500)
      return Result.fail('Enter a title between 4 and 500 characters', 'INVALID_TITLE');
    const result = await runSettingsWrite(async (): Promise<Result<Report>> => {
      const current = reportsRepo.findByIdSync(id);
      if (!current || current.originalDestination !== 'feedback')
        return Result.fail('Feedback not found', 'NOT_FOUND');
      const access = checkProjectLicense(current.projectId);
      if (!access.success) return access;
      if (current.promotedAt)
        return Result.fail('Feedback has already been promoted', 'ALREADY_PROMOTED');
      const project = await projectsRepo.findById(current.projectId);
      if (!project) return Result.fail('Project unavailable', 'NOT_FOUND');
      let category: CategoryItem | undefined;
      if (input.categoryId && input.categoryId !== current.categoryId) {
        const selection = await categoriesService.select(project.id, input.categoryId, 'manual');
        if (!selection.success) return selection;
        category = selection.value;
        if (!category) return Result.fail('Category unavailable', 'INVALID_CATEGORY');
      }
      const workflow = await workflowService.getForProjectSettings(project.settings);
      const priorities = await prioritiesService.getForProjectSettings(project.settings);
      const defaults = intakeWorkflow('manual', 'reports', workflow, priorities);
      if (!defaults.success) return defaults;
      const status = input.status ?? defaults.value.status;
      if (
        !workflow.statuses.some(
          (item) => item.id === status && item.category === 'open' && !item.archived
        ) ||
        !status
      )
        return Result.fail('Choose an active open status', 'INVALID_STATUS');
      const priority = input.priority ?? current.priority ?? defaults.value.priority;
      if (
        !priority ||
        !validatePriorityField(priorities, priority, current.priority ?? undefined).success
      )
        return Result.fail('Choose a valid priority', 'INVALID_PRIORITY');
      const valid = await validateAssignee(input.assignedTo);
      if (!valid.success) return valid;
      const assignedTo =
        input.assignedTo === undefined
          ? await resolveDefaultAssignee(project.id, project.settings.defaultAssigneeUserId)
          : (input.assignedTo ?? undefined);
      return reportsRepo.transaction((): Result<Report> => {
        if (isReportDeleting(id) || !reportsRepo.findByIdSync(id))
          return Result.fail('Feedback not found', 'NOT_FOUND');
        if (
          !reportsRepo.promote(id, {
            promotedBy: userId,
            title,
            description: input.description?.trim(),
            status,
            priority,
            assignedTo,
          })
        )
          return Result.fail('Feedback has already been promoted', 'ALREADY_PROMOTED');
        if (category) changeCategory(current, category, userId);
        reportHistoryRepo.insert({
          reportId: id,
          userId,
          action: 'feedback_promoted',
          newValue: status,
        });
        if (assignedTo)
          reportHistoryRepo.insert({
            reportId: id,
            userId,
            action: 'assignee_changed',
            newValue: assignedTo,
          });
        const promoted = reportsRepo.findByIdSync(id);
        if (!promoted || promoted.status === null)
          throw new Error('Promotion did not create an actionable report');
        return Result.ok(promoted);
      });
    });
    if (result.success) publishSubmission(result.value, 'promotion');
    return result;
  },

  reporterActivityCount(): Result<number> {
    return Result.ok(reportsRepo.countReporterActivity());
  },

  async acknowledgeReporterActivity(id: string, displayedAt: string): Promise<Result<void>> {
    const report = await reportsRepo.findById(id);
    if (!report) return Result.fail('Report not found', 'NOT_FOUND');
    const access = checkProjectLicense(report.projectId);
    if (!access.success) return access;
    reportsRepo.acknowledgeReporterActivity(id, displayedAt);
    realtimeService.publish('reporter_activity.changed', {
      reportId: id,
      projectId: report.projectId,
    });
    return Result.ok(undefined);
  },

  /** The report an earlier widget submission with this id created, if any */
  findIdByWidgetSubmission(projectId: string, submissionId: string): string | null {
    return reportsRepo.findIdBySubmission(projectId, submissionId, 'widget');
  },

  /**
   * Create a new bug report (from widget submission)
   */
  async create(input: CreateReportInput): Promise<Result<Submission>> {
    const project = await projectsRepo.findByApiKey(input.apiKey);
    if (!project) {
      logger.warn('Invalid API key', { apiKey: input.apiKey });
      return Result.fail('Invalid API key', 'INVALID_API_KEY');
    }

    return createForProject(
      project,
      {
        title: input.title,
        rating: input.rating,
        categoryId: input.categoryId,
        invitationId: input.invitationId,
        invitationQuestion: input.invitationQuestion,
        expectedDestination: input.expectedDestination,
        description: input.description,
        priority: input.priority,
        annotations: input.annotations,
        metadata: input.metadata,
        reporterEmail: input.reporterEmail,
        reporterName: input.reporterName,
        reporterLocale: input.reporterLocale,
        files: input.files,
        submissionId: input.submissionId,
      },
      {
        source: 'widget',
        strictFileValidation: false,
      }
    );
  },

  async createManual(input: CreateManualReportInput, userId: string): Promise<Result<Submission>> {
    const project = await projectsRepo.findById(input.projectId);

    if (!project) {
      return Result.fail('Project not found', 'PROJECT_NOT_FOUND');
    }

    if (!project.isActive) {
      return Result.fail('Project is inactive', 'PROJECT_INACTIVE');
    }

    const metadata: ReportMetadata = {
      timestamp: new Date().toISOString(),
      url: normalizeOptionalUrl(input.url),
      manualContext: {
        channel: input.channel,
        submittedByUserId: userId,
      },
    };

    return createForProject(
      project,
      {
        title: input.title,
        rating: input.rating,
        categoryId: input.categoryId,
        description: input.description,
        priority: input.priority,
        submissionId: input.submissionId,
        metadata,
        reporterEmail: input.reporterEmail,
        reporterName: input.reporterName,
        reporterLocale: input.reporterLocale,
        files: input.files,
      },
      {
        source: 'manual',
        requestedAssignee: input.assignedTo,
        strictFileValidation: true,
        createdByUserId: userId,
      }
    );
  },

  /**
   * Get a report by ID
   */
  async getById(id: string): Promise<Result<Submission>> {
    const report = await reportsRepo.findById(id);

    if (!report || !(await feedbackReviewService.canRead(report))) {
      return Result.fail('Report not found', 'NOT_FOUND');
    }

    return Result.ok(report);
  },

  /**
   * Get a report by ID with files
   */
  async getByIdWithFiles(
    id: string
  ): Promise<
    Result<{ report: Submission; files: Awaited<ReturnType<typeof filesRepo.findByReportId>> }>
  > {
    const report = await reportsRepo.findById(id);

    if (!report || !(await feedbackReviewService.canRead(report))) {
      return Result.fail('Report not found', 'NOT_FOUND');
    }

    const files = await filesRepo.findOriginalByReportId(id);

    return Result.ok({
      report: {
        ...report,
        licenseLocked: !checkProjectLicense(report.projectId).success,
        owner: Result.unwrap(reporterOwnershipService.describeOwner(report)),
      },
      files,
    });
  },

  /**
   * List reports with filtering and pagination
   */
  async list(
    filter: ReportFilter & { dashboard?: boolean }
  ): Promise<Result<PaginatedResponse<Report>>> {
    let result: Awaited<ReturnType<typeof reportsRepo.find>>;
    try {
      const projects = filter.dashboard ? await dashboardProjects(filter.projectId) : undefined;
      if (projects && !projects.success) return projects;
      result = await reportsRepo.find(
        projects ? { ...filter, projectIds: projects.value.map((project) => project.id) } : filter,
        await workflowSortOrder(filter.projectId),
        filter.statusCategory ? await workflowService.getProjectScope() : undefined
      );
    } catch (error) {
      if (error instanceof InvalidReportCursorError) {
        return Result.fail('The cursor does not match this list', 'INVALID_CURSOR');
      }
      throw error;
    }

    const page = filter.page ?? 1;
    const limit = filter.limit ?? 20;

    return Result.ok({
      data: result.data.map((report) => ({
        ...report,
        licenseLocked: !checkProjectLicense(report.projectId).success,
      })),
      total: result.total,
      page,
      limit,
      totalPages: Math.ceil(result.total / limit),
      nextCursor: result.nextCursor,
    });
  },

  /**
   * Update a report
   */
  async update(id: string, input: UpdateReportInput, userId?: string): Promise<Result<Report>> {
    let result: Result<{ report: Report; changes: ReportChanges }>;
    try {
      const assignee = await validateAssignee(input.assignedTo);
      const current = await reportsRepo.findById(id);
      if (!current) return Result.fail('Report not found', 'NOT_FOUND');
      // Queued with the settings writes, so no status or priority the update relies on can be
      // deleted between reading it and writing the report.
      result = await runSettingsWrite(async () => {
        const [workflow, priorityConfig] = await Promise.all([
          workflowService.getForProject(current.projectId),
          prioritiesService.getForProject(current.projectId),
        ]);
        return reportsRepo.transaction((): Result<{ report: Report; changes: ReportChanges }> => {
          const existing = reportsRepo.findByIdSync(id);
          if (!existing || existing.status === null)
            return Result.fail('Report not found', 'NOT_FOUND');
          const access = checkProjectLicense(existing.projectId);
          if (!access.success) return access;
          if (!assignee.success) return assignee;

          const statusChange = checkStatusChange(
            workflow,
            existing.status,
            input.status,
            input.reason
          );
          if (!statusChange.success) return statusChange;
          const priorityValid = validatePriorityField(
            priorityConfig,
            input.priority,
            existing.priority
          );
          if (!priorityValid.success) return priorityValid;

          const updates: Partial<Report> = {};
          if (input.title !== undefined) {
            if (input.title.trim().length < 4)
              return Result.fail('Title must be at least 4 characters', 'INVALID_TITLE');
            if (input.title.length > 500)
              return Result.fail('Title must be at most 500 characters', 'INVALID_TITLE');
            updates.title = input.title.trim();
          }
          if (input.description !== undefined) updates.description = input.description.trim();
          const statusCategory =
            input.status !== undefined ? getStatusCategory(workflow, input.status) : undefined;
          if (input.status !== undefined && statusCategory) {
            Object.assign(updates, statusUpdates(input.status, userId, statusCategory));
          }
          if (input.priority !== undefined) updates.priority = input.priority;
          if (input.assignedTo !== undefined) updates.assignedTo = input.assignedTo ?? undefined;

          reportsRepo.applyUpdate(
            id,
            updates,
            Boolean(userId),
            statusCategory,
            getStatusCategory(workflow, existing.status)
          );
          const report = reportsRepo.findByIdSync(id);
          if (!report || report.status === null) throw new Error('Updated report not found');
          const changes: ReportChanges = {};
          for (const [field, action] of [
            ['status', 'status_changed'],
            ['priority', 'priority_changed'],
            ['assignedTo', 'assignee_changed'],
          ] as const) {
            const oldValue = existing[field] ?? null;
            const newValue = report[field] ?? null;
            if (oldValue === newValue) continue;
            changes[field] = { old: oldValue, new: newValue };
            reportHistoryRepo.insert({
              reportId: id,
              userId,
              action,
              oldValue,
              newValue,
              details: field === 'status' ? statusChange.value : undefined,
            });
          }
          return Result.ok({ report, changes });
        });
      });
    } catch (error) {
      logger.error('Failed to update report', error, { reportId: id });
      return Result.fail('Failed to update report', 'UPDATE_FAILED');
    }
    if (!result.success) return result;
    logger.info('Report updated', { reportId: id, updates: Object.keys(input) });
    announceReportChanges(result.value.report, result.value.changes);
    return Result.ok(result.value.report);
  },

  /**
   * Places a report in a board column between two neighbors, changing its status when the
   * column differs. A missing neighbor means the report goes to that end of the column, and a
   * neighbor that has left the column is ignored. With `adoptSort`, the scoped reports' hand-made
   * order first becomes that sort, so a drop on a sorted board keeps every other card where the
   * user saw it. All writes commit together; notifications follow the commit.
   */
  async moveOnBoard(id: string, target: ReportBoardMove, userId?: string): Promise<Result<Report>> {
    const moved = await this.moveManyOnBoard([id], target, userId);
    return moved.success ? Result.ok(moved.value[0]) : moved;
  },

  /**
   * Places several reports, in the given order, as one block at a board position. The first goes
   * between the neighbors and each next one directly under the one before it. Either every report
   * moves or none does.
   */
  async moveManyOnBoard(
    ids: string[],
    target: ReportBoardMove,
    userId?: string
  ): Promise<Result<Report[]>> {
    if (ids.length === 0) {
      return Result.fail('No report IDs provided', 'INVALID_INPUT');
    }
    if (ids.length > MAX_BOARD_MOVE) {
      return Result.fail(`Cannot move more than ${MAX_BOARD_MOVE} reports at once`, 'TOO_MANY_IDS');
    }
    if (new Set(ids).size !== ids.length) {
      return Result.fail('Each report can be moved only once', 'INVALID_INPUT');
    }
    if (
      (target.previousId && ids.includes(target.previousId)) ||
      (target.nextId && ids.includes(target.nextId))
    ) {
      return Result.fail('A moved report cannot be a neighbor', 'INVALID_BOARD_POSITION');
    }

    const projectIds = new Set<string>();
    for (const id of ids) {
      const report = await reportsRepo.findById(id);
      if (!report || report.status === null) return Result.fail('Report not found', 'NOT_FOUND');
      const access = checkProjectLicense(report.projectId);
      if (!access.success) return access;
      projectIds.add(report.projectId);
    }
    // Queued with the settings and report writes, so neither the target status nor the reports'
    // current statuses change mid-move.
    const written = await runSettingsWrite(async (): Promise<Result<PlannedBoardMove[]>> => {
      const { byProject, global } = await workflowService.getEffectiveForProjects([...projectIds]);
      const adoptSort = target.adoptSort?.sortBy === 'position' ? undefined : target.adoptSort;
      const sortOrder = adoptSort ? await workflowSortOrder(adoptSort.scope?.projectId) : undefined;
      const scopeWorkflows = adoptSort?.scope?.statusCategory
        ? await workflowService.getProjectScope()
        : undefined;

      try {
        return reportsRepo.transaction((): Result<PlannedBoardMove[]> => {
          // Read here, so the checks and the history see what earlier queued writes left behind.
          const existing: PlannedBoardMove[] = [];
          for (const id of ids) {
            const report = reportsRepo.findByIdSync(id);
            if (!report || report.status === null)
              return Result.fail('Report not found', 'NOT_FOUND');
            const access = checkProjectLicense(report.projectId);
            if (!access.success) return access;
            const workflow = byProject.get(report.projectId) ?? global;
            const status = target.status;
            const statusChange = checkStatusChange(workflow, report.status, status, target.reason);
            if (!statusChange.success) return statusChange;
            existing.push({
              report,
              status,
              category: getStatusCategory(workflow, status),
              from: getStatusCategory(workflow, report.status),
              details: statusChange.value,
            });
          }
          let placed = 0;
          if (adoptSort) {
            reportsRepo.adoptBoardOrder(
              adoptSort.sortBy,
              adoptSort.sortOrder,
              adoptSort.scope ?? {},
              sortOrder,
              scopeWorkflows
            );
          } else if (existing.length > UNIT_GAP_CAPACITY) {
            // Sort adoption can move unselected cards across a cursor. Keep its usual placement.
            const positions = boardBlockPositions(existing, target);
            if (positions) {
              positions.forEach((position, i) =>
                reportsRepo.setBoardPosition(existing[i].report.id, position)
              );
              placed = positions.length;
              if (placed < existing.length) reportsRepo.renumberBoardColumn(target.status);
            }
          }
          for (let index = placed; index < existing.length; index++) {
            const { report, status, category, from, details } = existing[index];
            if (report.status !== status) {
              reportsRepo.applyUpdate(
                report.id,
                statusUpdates(status, userId, category),
                Boolean(userId),
                category,
                from
              );
              reportHistoryRepo.insert({
                reportId: report.id,
                userId: userId ?? null,
                action: 'status_changed',
                oldValue: report.status,
                newValue: status,
                details,
              });
            }
            const slot: ReportBoardMove =
              index === 0 ? target : { ...target, previousId: existing[index - 1]!.report.id };
            placeOnBoard(report.id, slot);
          }
          return Result.ok(existing);
        });
      } catch (error) {
        if (error instanceof BoardPlacementError) {
          logger.error('Failed to place reports on the board', error, { reportIds: ids });
          return Result.fail('Failed to move report', 'UPDATE_FAILED');
        }
        throw error;
      }
    });
    if (!written.success) return written;

    const moved: Report[] = [];
    for (const { report: before } of written.value) {
      const report = await reportsRepo.findById(before.id);
      if (!report || report.status === null)
        return Result.fail('Failed to move report', 'UPDATE_FAILED');
      moved.push(report);
      if (before.status !== report.status) {
        logger.info('Report updated', { reportId: report.id, updates: ['status'] });
        announceReportChanges(report, { status: { old: before.status, new: report.status } });
      } else {
        realtimeService.publish('report.updated', {
          reportId: report.id,
          projectId: report.projectId,
        });
      }
    }
    return Result.ok(moved);
  },

  /**
   * Delete a report
   */
  async delete(id: string): Promise<Result<void>> {
    const existing = await reportsRepo.findById(id);

    if (!existing) {
      return Result.fail('Report not found', 'NOT_FOUND');
    }

    const access = checkProjectLicense(existing.projectId);
    if (!access.success) return access;

    try {
      const deleted = await withReportDeletionFence(id, async () => {
        await deleteReportFiles(id);
        await filesRepo.deleteByReportId(id);
        const owner = reporterOwnershipRepo.findByReportId(id);
        const removed = await reportsRepo.delete(id);
        if (removed && owner?.reporterId)
          realtimeService.invalidatePortalAccess({ reporterId: owner.reporterId });
        return removed;
      });
      if (!deleted) return Result.fail('Report not found', 'NOT_FOUND');
    } catch (error) {
      logger.error('Failed to delete report', error, { reportId: id });
      return Result.fail(
        'Stored files could not be deleted; retry deletion',
        'STORAGE_DELETE_FAILED'
      );
    }

    if (existing.status != null) {
      getEEHooks()
        .onReportDeleted(existing)
        .catch((error) => {
          logger.error('Failed to trigger webhooks for report deletion', error, { reportId: id });
        });

      // Send deletion notification after deleting (async, don't block)
      notificationsService.notifyReportDeleted(existing).catch((error) => {
        logger.error('Failed to send report deleted notification', error, { reportId: id });
      });
    }
    logger.info('Report deleted', { reportId: id });
    realtimeService.publish('report.updated', { reportId: id, projectId: existing.projectId });
    return Result.ok(undefined);
  },

  /**
   * Bulk update reports
   */
  async bulkUpdate(
    ids: string[],
    updates: Pick<UpdateReportInput, 'status' | 'priority' | 'assignedTo' | 'reason'>,
    userId?: string
  ): Promise<Result<number>> {
    if (ids.length === 0) {
      return Result.fail('No report IDs provided', 'INVALID_INPUT');
    }

    if (ids.length > 100) {
      return Result.fail('Cannot update more than 100 reports at once', 'TOO_MANY_IDS');
    }

    const reports: Report[] = [];
    for (const id of ids) {
      const report = await reportsRepo.findById(id);
      if (!report || report.status === null) return Result.fail('Report not found', 'NOT_FOUND');
      const access = checkProjectLicense(report.projectId);
      if (!access.success) return access;
      reports.push(report);
    }
    const projectIds = [...new Set(reports.map((report) => report.projectId))];
    const [wfScope, prioScope] = await Promise.all([
      workflowService.getEffectiveForProjects(projectIds),
      prioritiesService.getEffectiveForProjects(projectIds),
    ]);
    for (const report of reports) {
      const workflow = wfScope.byProject.get(report.projectId) ?? wfScope.global;
      const priorityConfig = prioScope.byProject.get(report.projectId) ?? prioScope.global;
      const statusChange = checkStatusChange(
        workflow,
        report.status,
        updates.status,
        updates.reason
      );
      if (!statusChange.success) return statusChange;
      const priorityValid = validatePriorityField(
        priorityConfig,
        updates.priority,
        report.priority
      );
      if (!priorityValid.success) return priorityValid;
    }

    if (updates.assignedTo !== undefined) {
      const assigneeValidation = await validateAssignee(updates.assignedTo);
      if (!assigneeValidation.success) {
        return assigneeValidation;
      }
    }

    let count = 0;

    for (const id of ids) {
      const result = await this.update(id, updates, userId);
      if (result.success) count += 1;
      else if (result.code === 'UPDATE_FAILED') return result;
    }

    logger.info('Bulk update completed', { count, updates: Object.keys(updates) });
    return Result.ok(count);
  },

  /**
   * Get report statistics
   */
  async getStats(
    projectId?: string
  ): Promise<Result<Awaited<ReturnType<typeof reportsRepo.getStats>>>> {
    const stats = await reportsRepo.getStats(projectId);
    return Result.ok(stats);
  },

  /**
   * Add file to report
   */
  async addFile(
    reportId: string,
    file: { data: Buffer | Uint8Array; filename: string; mimeType: string; type: FileType }
  ): Promise<Result<void>> {
    if (isReportDeleting(reportId)) {
      return Result.fail('Report not found', 'NOT_FOUND');
    }
    const report = await reportsRepo.findById(reportId);

    if (!report) {
      return Result.fail('Report not found', 'NOT_FOUND');
    }

    const access = checkProjectLicense(report.projectId);
    if (!access.success) return access;

    const project = await projectsRepo.findById(report.projectId);
    if (!project) return Result.fail('Project not found', 'PROJECT_NOT_FOUND');
    const settings = await settingsCacheService.getAll();
    const limits = effectiveUploadLimits(settings.uploadLimits, project.settings.uploadLimits);
    const maxSizeMb = fileLimitMb(limits, file.type);
    const validation = validateFile({
      data: file.data,
      mimeType: file.mimeType,
      type: file.type,
      maxSizeMb,
    });

    if (!validation.success) {
      return Result.fail(validation.error, validation.code);
    }

    let unrecordedPath: string | undefined;
    try {
      const savedFile = await saveFile({
        reportId,
        type: file.type,
        filename: file.filename,
        mimeType: file.mimeType,
        data: file.data,
      });

      unrecordedPath = savedFile.path;
      const persisted = await persistReportFile(
        report.projectId,
        {
          reportId,
          type: file.type,
          filename: savedFile.filename,
          path: savedFile.path,
          mimeType: savedFile.mimeType,
          sizeBytes: savedFile.sizeBytes,
          width: savedFile.width,
          height: savedFile.height,
        },
        'manual',
        file.data.byteLength
      );
      if (!persisted.success) {
        await deleteFile(savedFile.path);
        return persisted;
      }

      unrecordedPath = undefined;
      logger.info('File added to report', { reportId, fileId: savedFile.id, type: file.type });
      return Result.ok(undefined);
    } catch (error) {
      if (unrecordedPath) await deleteFile(unrecordedPath);
      logger.error('Failed to add file to report', error, { reportId });
      return Result.fail('Failed to save file', 'FILE_SAVE_FAILED');
    }
  },

  /**
   * Get original files for a report
   */
  async getReportFiles(reportId: string): Promise<Result<FileRecord[]>> {
    const report = await this.getById(reportId);
    if (!report.success) return report;
    const files = await filesRepo.findOriginalByReportId(reportId);
    return Result.ok(files);
  },

  async serveFile(
    reportId: string,
    fileId: string
  ): Promise<Result<{ file: FileRecord; handle: StoredFileHandle }>> {
    const file = await filesRepo.findById(fileId);

    if (!file || file.reportId !== reportId || !(await this.getById(reportId)).success) {
      return Result.fail('File not found', 'NOT_FOUND');
    }

    return Result.ok({ file, handle: createStoredFileHandle(file.path) });
  },
};
