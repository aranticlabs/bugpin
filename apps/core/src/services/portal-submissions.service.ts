import { intakeWorkflow, resolveIntake } from './submission-intake.service.js';
import { normalizeLocale } from '../utils/locale.js';
import { portalReportsRepo } from '../database/repositories/portal-reports.repo.js';
import { filesRepo } from '../database/repositories/files.repo.js';
import { reportsRepo } from '../database/repositories/reports.repo.js';
import { reportHistoryRepo } from '../database/repositories/report-history.repo.js';
import { reportersRepo } from '../database/repositories/reporters.repo.js';
import type { CreateFileData } from '../database/repositories/interfaces.js';
import { portalReportsService } from './portal-reports.service.js';
import { settingsCacheService } from './settings-cache.service.js';
import { uploadQuotaService } from './upload-quota.service.js';
import { videoQuotaService } from './video-quota.service.js';
import { notificationsService } from './notifications.service.js';
import { realtimeService } from './realtime.service.js';
import { githubSyncService } from './integrations/github-sync.service.js';
import { syncQueueService } from './integrations/sync-queue.service.js';
import type { MessageUpload } from './report-messages.service.js';
import { saveFile, deleteFile, validateFile, ALLOWED_MEDIA_MIME_TYPES } from '../storage/files.js';
import { portalSubmissionSchema } from '../utils/portal-schemas.js';
import { MAX_MESSAGE_FILES, MESSAGE_BODY_OVERHEAD_BYTES } from '../utils/request-limits.js';
import { generateReportId } from '../utils/id.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { getEEHooks } from '../utils/ee-hooks.js';
import { Result } from '../utils/result.js';
import { logger } from '../utils/logger.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';
import { normalizeMimeType } from '@shared/mime';
import { normalizePrioritySettings, normalizeWorkflowSettings } from '@shared/types';
import type { PortalReportDetail } from '@shared/portal-types';

export const portalSubmissionsService = {
  async uploadBodyLimit(
    reporterId: string
  ): Promise<
    Result<{ maxSize: number; errorCode: 'PAYLOAD_TOO_LARGE' | 'UPLOAD_QUOTA_EXCEEDED' }>
  > {
    const projects = await portalReportsService.projects({ kind: 'reporter', reporterId });
    if (!projects.success) return projects;
    const eligible = projects.value.filter((project) => project.allowNewReports);
    if (!eligible.length) return Result.fail('Report submissions are disabled', 'NOT_FOUND');
    const sizeMb = Math.max(
      ...eligible.map((project) => Math.max(project.maxImageMb, project.maxVideoMb))
    );
    const settings = await settingsCacheService.getAll();
    const remaining = uploadQuotaService.remaining(
      reporterId,
      settings.reporterPortalLimits.uploadMbPerReporterPerDay
    );
    if (!remaining.success) return remaining;
    const fileBytes = MAX_MESSAGE_FILES * sizeMb * 1024 * 1024;
    return Result.ok({
      maxSize: Math.min(fileBytes, remaining.value) + MESSAGE_BODY_OVERHEAD_BYTES,
      errorCode: remaining.value < fileBytes ? 'UPLOAD_QUOTA_EXCEEDED' : 'PAYLOAD_TOO_LARGE',
    });
  },

  async create(
    reporterId: string,
    input: unknown,
    files: MessageUpload[] = []
  ): Promise<Result<PortalReportDetail>> {
    const parsed = portalSubmissionSchema.safeParse(input);
    if (!parsed.success) return Result.fail('Invalid report request', 'VALIDATION_ERROR');
    if (files.length > MAX_MESSAGE_FILES)
      return Result.fail('Attach at most 5 image or video files', 'INVALID_FILE');
    const { projectId, description, submissionId, priority } = parsed.data;
    const id = generateReportId();
    const staged: CreateFileData[] = [];
    let committed = false;
    let releaseVideo: (() => void) | undefined;
    try {
      let settings = await settingsCacheService.getAll();
      const author = reportersRepo.findById(reporterId);
      if (!author || author.suspendedAt)
        return Result.fail('Authentication required', 'UNAUTHORIZED');
      const context = portalReportsRepo.submissionContext(projectId, reporterId);
      if (!context) return Result.fail('Project not found', 'NOT_FOUND');
      const license = checkProjectLicense(projectId);
      if (!license.success) return license;
      const previous =
        submissionId && reportsRepo.findIdBySubmission(projectId, submissionId, 'portal');
      if (previous)
        return portalReportsService.detail(previous, { kind: 'reporter', reporterId }, false);
      const uploads = files.map((file) => ({
        source: file,
        filename: 'data' in file ? file.filename : file.name,
        mimeType: normalizeMimeType('data' in file ? file.mimeType : file.type),
        sizeBytes: 'data' in file ? file.data.byteLength : file.size,
      }));
      for (const file of uploads) {
        const limit = file.mimeType.startsWith('video/')
          ? (context.settings.screenshot?.maxVideoUploadSizeMb ??
            settings.screenshot.maxVideoUploadSizeMb)
          : (context.settings.screenshot?.maxImageUploadSizeMb ??
            settings.screenshot.maxImageUploadSizeMb);
        if (
          !(ALLOWED_MEDIA_MIME_TYPES as readonly string[]).includes(file.mimeType) ||
          file.sizeBytes > limit * 1024 * 1024
        )
          return Result.fail('Invalid attached file', 'INVALID_FILE');
      }
      const quota = uploadQuotaService.check(
        reporterId,
        uploads.reduce((n, file) => n + file.sizeBytes, 0),
        settings.reporterPortalLimits.uploadMbPerReporterPerDay
      );
      if (!quota.success) return quota;
      const reservation = videoQuotaService.reserve(
        projectId,
        uploads.reduce(
          (n, file) => n + (file.mimeType.startsWith('video/') ? file.sizeBytes : 0),
          0
        ),
        (context.settings.screenshot?.maxVideoUploadMbPerDay ??
          settings.screenshot.maxVideoUploadMbPerDay) *
          1024 *
          1024
      );
      if (!reservation.success) return reservation;
      releaseVideo = reservation.value;
      for (const file of uploads) {
        const type = file.mimeType.startsWith('video/') ? 'video' : 'screenshot';
        let data: Buffer | Uint8Array;
        try {
          data =
            'data' in file.source
              ? file.source.data
              : new Uint8Array(await file.source.arrayBuffer());
        } catch {
          return Result.fail('Failed to read attached file', 'INVALID_FILE');
        }
        const limit =
          type === 'video'
            ? (context.settings.screenshot?.maxVideoUploadSizeMb ??
              settings.screenshot.maxVideoUploadSizeMb)
            : (context.settings.screenshot?.maxImageUploadSizeMb ??
              settings.screenshot.maxImageUploadSizeMb);
        const valid = validateFile({ data, mimeType: file.mimeType, type, maxSizeMb: limit });
        if (!valid.success) return Result.fail(valid.error, 'INVALID_FILE');
        const saved = await saveFile({
          reportId: id,
          type,
          filename: file.filename,
          mimeType: file.mimeType,
          data,
        });
        staged.push({ ...saved, reportId: id, type, uploadedByReporterId: reporterId });
      }
      // Queued with the settings writes, so the default status and priority cannot be deleted
      // between reading them and inserting the report.
      const result = await runSettingsWrite(async () => {
        settings = await settingsCacheService.getAll();
        const existing =
          submissionId && reportsRepo.findIdBySubmission(projectId, submissionId, 'portal');
        if (existing) return Result.ok(existing);
        const intake = await resolveIntake(
          projectId,
          'portal',
          parsed.data,
          normalizeLocale(context.locale) ?? 'en'
        );
        if (!intake.success) return intake;
        return portalReportsRepo.transaction((): Result<string> => {
          if (submissionId && reportsRepo.findIdBySubmission(projectId, submissionId))
            return Result.fail('Submission ID unavailable', 'INVALID_SUBMISSION_ID');
          const currentAuthor = reportersRepo.findById(reporterId);
          if (!currentAuthor || currentAuthor.suspendedAt)
            return Result.fail('Authentication required', 'UNAUTHORIZED');
          const current = portalReportsRepo.submissionContext(projectId, reporterId);
          if (!current) return Result.fail('Project not found', 'NOT_FOUND');
          const allowed = checkProjectLicense(projectId);
          if (!allowed.success) return allowed;
          for (const file of staged) {
            const limit =
              file.type === 'video'
                ? (current.settings.screenshot?.maxVideoUploadSizeMb ??
                  settings.screenshot.maxVideoUploadSizeMb)
                : (current.settings.screenshot?.maxImageUploadSizeMb ??
                  settings.screenshot.maxImageUploadSizeMb);
            if (file.sizeBytes > limit * 1024 * 1024)
              return Result.fail('File exceeds the project size limit', 'INVALID_FILE');
          }
          const currentQuota = uploadQuotaService.check(
            reporterId,
            staged.reduce((n, file) => n + file.sizeBytes, 0),
            settings.reporterPortalLimits.uploadMbPerReporterPerDay
          );
          if (!currentQuota.success) return currentQuota;
          releaseVideo?.();
          releaseVideo = undefined;
          const currentReservation = videoQuotaService.reserve(
            projectId,
            staged.reduce((n, file) => n + (file.type === 'video' ? file.sizeBytes : 0), 0),
            (current.settings.screenshot?.maxVideoUploadMbPerDay ??
              settings.screenshot.maxVideoUploadMbPerDay) *
              1024 *
              1024
          );
          if (!currentReservation.success) return currentReservation;
          releaseVideo = currentReservation.value;
          const workflow = current.settings.workflow
            ? normalizeWorkflowSettings(current.settings.workflow)
            : settings.workflow;
          const priorities = current.settings.priorities
            ? normalizePrioritySettings(current.settings.priorities)
            : settings.priorities;
          const fields = intakeWorkflow(
            'portal',
            intake.value.originalDestination,
            workflow,
            priorities,
            priority
          );
          if (!fields.success) return fields;
          const feedback = intake.value.originalDestination === 'feedback';
          const now = new Date().toISOString();
          reportsRepo.insert(
            id,
            {
              ...intake.value,
              source: 'portal',
              projectId,
              reporterId,
              description,
              reporterEmail: current.email,
              reporterName: current.displayName,
              reporterLocale: normalizeLocale(current.locale) ?? 'en',
              assignedTo: feedback ? undefined : (current.assignedTo ?? undefined),
              ...fields.value,
              metadata: { timestamp: now, portal: true },
            },
            now
          );
          for (const file of staged) filesRepo.insert(file);
          reportHistoryRepo.insert({ reportId: id, action: 'created' });
          if (!feedback && current.assignedTo)
            reportHistoryRepo.insert({
              reportId: id,
              action: 'assignee_changed',
              oldValue: null,
              newValue: current.assignedTo,
            });
          return Result.ok(id);
        });
      });
      if (!result.success) return result;
      if (result.value !== id)
        return portalReportsService.detail(result.value, { kind: 'reporter', reporterId }, false);
      committed = true;
      const report = await reportsRepo.findById(id);
      if (!report) return Result.fail('Report not found', 'NOT_FOUND');
      if (report.status === null) {
        realtimeService.publish('report.updated', { reportId: id, projectId });
        return portalReportsService.detail(id, { kind: 'reporter', reporterId }, false);
      }
      void Promise.resolve()
        .then(() => {
          realtimeService.publish('report.updated', { reportId: id, projectId });
          realtimeService.publish('reporter_activity.changed', { reportId: id, projectId });
          return notificationsService.notifyReporterActivity(report, reporterId);
        })
        .catch(() => logger.warn('Reporter activity notification failed', { reportId: id }));
      void Promise.resolve()
        .then(() => getEEHooks().onReportCreated(report))
        .catch(() => logger.warn('Report webhook dispatch failed', { reportId: id }));
      if (report.assignedTo) {
        const assigneeId = report.assignedTo;
        void Promise.resolve()
          .then(() => notificationsService.notifyAssignment(report, assigneeId))
          .catch(() => logger.warn('Assignment notification failed', { reportId: id }));
        void Promise.resolve()
          .then(() => notificationsService.notifyReporterAssignment(report, undefined, assigneeId))
          .catch(() => logger.warn('Reporter assignment notification failed', { reportId: id }));
      }
      void githubSyncService
        .getAutoSyncIntegration(projectId)
        .then((integration) =>
          integration ? syncQueueService.enqueue(id, integration.id) : undefined
        )
        .catch(() => logger.warn('Failed to queue report sync', { reportId: id }));
      return await portalReportsService.detail(id, { kind: 'reporter', reporterId }, false);
    } catch (error) {
      logger.error('Failed to save portal report', error, { reportId: id });
      return Result.fail('Failed to save report', 'SUBMISSION_WRITE_FAILED');
    } finally {
      releaseVideo?.();
      if (!committed)
        for (const file of staged) {
          if (!(await deleteFile(file.path)))
            logger.error('Failed to discard staged report file', { path: file.path });
        }
    }
  },
};
