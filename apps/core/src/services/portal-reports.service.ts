import { reporterCopy } from '../i18n/reporter-copy.js';
import { normalizeLocale } from '../utils/locale.js';
import { reportersRepo } from '../database/repositories/reporters.repo.js';
import { getPriorityLabel } from '../i18n/labels.js';
import { localizeCategory, publicCategories, type CategorySettings } from '@shared/categories';
import {
  portalReportsRepo,
  type ListRow,
  type PortalFileRow,
  type PortalScope,
} from '../database/repositories/portal-reports.repo.js';
import { reportHistoryRepo } from '../database/repositories/report-history.repo.js';
import { settingsCacheService } from './settings-cache.service.js';
import { workflowService } from './workflow.service.js';
import { createStoredFileHandle, type StoredFileHandle } from '../storage/files.js';
import {
  portalCursorSchema,
  type PortalReportQuery,
  type PortalReportCursor,
} from '../utils/portal-schemas.js';
import { Result } from '../utils/result.js';
import { API_V2_BASE_PATH } from '../utils/api-version.js';
import {
  DEFAULT_WORKFLOW_STATUSES,
  normalizePrioritySettings,
  getVisiblePriorities,
  getPortalStatuses,
  getStatusCategory,
  mergeWorkflows,
  type LocaleCode,
  type PrioritySettings,
  type WorkflowSettings,
  type WorkflowStatus,
} from '@shared/types';
import { stripUrlQueryAndFragment } from '@shared/privacy';
import type {
  PortalFile,
  PortalFeedbackPage,
  PortalLatestReply,
  PortalProject,
  PortalReportBoard,
  PortalReportDetail,
  PortalReportEnvironment,
  PortalReportList,
  PortalReportPage,
  PortalReportSummary,
  PortalMessage,
  PortalPageMarkNotes,
  PortalStatusEvent,
  PortalStatusInfo,
} from '@shared/portal-types';
import type {
  FileRecord,
  ReportAnnotations,
  ReportMessage,
  ReportMetadata,
  ReportStatus,
} from '@shared/types';

type WorkflowOf = (projectId: string) => WorkflowSettings;

const DEFAULT_STATUSES = new Map(DEFAULT_WORKFLOW_STATUSES.map((status) => [status.id, status]));

async function loadWorkflows(projectIds?: readonly string[]): Promise<WorkflowOf> {
  const { global, byProject } = await workflowService.getEffectiveForProjects(projectIds);
  return (projectId) => byProject.get(projectId) ?? global;
}

/** Built-in statuses keep their default definition when a custom workflow no longer lists them */
function findStatus(workflow: WorkflowSettings, statusId: string): WorkflowStatus | undefined {
  return (
    workflow.statuses.find((status) => status.id === statusId) ?? DEFAULT_STATUSES.get(statusId)
  );
}

function toStatusInfo(status: WorkflowStatus): PortalStatusInfo {
  return {
    id: status.id,
    label: status.label,
    category: status.category,
    color: status.color,
    icon: status.icon,
  };
}

function statusInfo(workflow: WorkflowSettings, statusId: string): PortalStatusInfo {
  const status = findStatus(workflow, statusId);
  if (status) return toStatusInfo(status);
  return {
    id: statusId,
    label: statusId,
    category: getStatusCategory(workflow, statusId),
    color: 'slate',
    icon: 'circle-dot',
  };
}

/** The statuses the portal shows as tabs and columns, from the workflows of the given projects */
function portalStatuses(projectIds: readonly string[], workflowOf: WorkflowOf): PortalStatusInfo[] {
  // Projects without a custom workflow resolve to the same global object, which then leads the
  // order and the labels, so they do not depend on which project name sorts first.
  const global = workflowOf('');
  const used = [...new Set(projectIds.map(workflowOf))];
  const base = used.length === 0 || used.includes(global) ? global : used[0]!;
  const others = used.filter((workflow) => workflow !== base);
  return getPortalStatuses(mergeWorkflows(base, others)).map(toStatusInfo);
}

function toPortalFile(reportId: string, file: PortalFileRow | FileRecord): PortalFile {
  return {
    id: file.id,
    type: file.type,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    width: file.width ?? null,
    height: file.height ?? null,
    url: `${API_V2_BASE_PATH}/portal/reports/${encodeURIComponent(reportId)}/files/${encodeURIComponent(file.id)}`,
  };
}

function toPageMarkNotes(annotations?: ReportAnnotations): PortalPageMarkNotes[] {
  const groups = annotations?.pageMarks;
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((group) => {
    if (typeof group?.fileId !== 'string' || !Array.isArray(group.marks)) return [];
    const marks = group.marks.flatMap((mark) => {
      // A report sent straight to the API can hold a note of only whitespace.
      const note = typeof mark?.note === 'string' ? mark.note.trim() : '';
      return typeof mark?.number === 'number' && note ? [{ number: mark.number, note }] : [];
    });
    return marks.length ? [{ fileId: group.fileId, marks }] : [];
  });
}

function toPortalMessage(
  message: Pick<
    ReportMessage,
    'id' | 'authorKind' | 'authorName' | 'reporterId' | 'body' | 'createdAt'
  >,
  reporterId: string,
  files: PortalFile[]
): PortalMessage {
  const previous = isPreviousReporter(message, reporterId);
  return {
    id: message.id,
    authorKind: message.authorKind,
    authorName: previous ? '' : message.authorName,
    isPreviousReporter: previous,
    isOwn: message.authorKind === 'reporter' && message.reporterId === reporterId,
    body: message.body,
    createdAt: message.createdAt,
    files,
  };
}

function isPreviousReporter(
  message: { authorKind: string; reporterId: string | null },
  reporterId: string
): boolean {
  return message.authorKind === 'reporter' && message.reporterId !== reporterId;
}

function latestReply(row: ListRow, perspective: string): PortalLatestReply | null {
  if (!row.latestAuthorKind || row.latestBody === null || !row.latestCreatedAt) return null;
  const message = { authorKind: row.latestAuthorKind, reporterId: row.latestReporterId };
  const previous = isPreviousReporter(message, perspective);
  return {
    authorKind: row.latestAuthorKind,
    authorName: previous ? '' : (row.latestAuthorName ?? ''),
    isOwn: row.latestAuthorKind === 'reporter' && row.latestReporterId === perspective,
    isPreviousReporter: previous,
    body: row.latestBody,
    fileCount: row.latestFileCount,
    createdAt: row.latestCreatedAt,
  };
}

function viewerLocale(scope: PortalScope): LocaleCode {
  return scope.kind === 'reporter'
    ? (normalizeLocale(reportersRepo.findById(scope.reporterId)?.locale) ?? 'en')
    : 'en';
}

function visiblePriorities(settings: PrioritySettings, locale: LocaleCode) {
  return getVisiblePriorities(settings).map(({ id }) => ({
    id,
    label: getPriorityLabel(id, locale, settings),
  }));
}

function portalCategory(
  settings: CategorySettings | undefined,
  id: string | null,
  locale: LocaleCode
) {
  const item = settings?.categories.find((item) => item.id === id && item.public && !item.archived);
  return item ? { label: localizeCategory(item, locale).label } : undefined;
}

function toSummary(
  row: ListRow,
  scope: PortalScope,
  workflowOf: WorkflowOf,
  locale: LocaleCode,
  categories?: CategorySettings
): PortalReportSummary {
  // The team view shows each report as its current owner sees it.
  const perspective = scope.kind === 'reporter' ? scope.reporterId : (row.ownerId ?? '');
  return {
    id: row.id,
    title: row.title,
    category: portalCategory(categories, row.categoryId, locale),
    rating: row.rating ?? undefined,
    status: row.status,
    statusInfo: statusInfo(workflowOf(row.projectId), row.status),
    project: { id: row.projectId, name: row.projectName },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    unread: row.unread === 1,
    replyCount: row.replyCount,
    latestReply: latestReply(row, perspective),
  };
}

function text(value: unknown, maxLength = 200): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : null;
}

function dimension(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null;
}

/** Keeps http(s) addresses only, without credentials, query or fragment */
function webAddress(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.username = '';
  url.password = '';
  return stripUrlQueryAndFragment(url.href) || null;
}

/** Maps captured metadata through an allowlist, so diagnostics never reach the portal */
function toEnvironment(raw: string | null): PortalReportEnvironment | null {
  let metadata: Partial<ReportMetadata>;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    metadata = parsed as Partial<ReportMetadata>;
  } catch {
    return null;
  }
  if (metadata.portal === true) return null;
  const url = text(metadata.url, 2048);
  const browserName = text(metadata.browser?.name, 80);
  const browserVersion = text(metadata.browser?.version, 40);
  const osName = text(metadata.device?.os, 80);
  const osVersion = text(metadata.device?.osVersion, 40);
  const width = dimension(metadata.viewport?.width);
  const height = dimension(metadata.viewport?.height);
  const environment: PortalReportEnvironment = {
    pageUrl: url ? webAddress(url) : null,
    browser: browserName ? [browserName, browserVersion].filter(Boolean).join(' ') : null,
    os: osName ? [osName, osVersion].filter(Boolean).join(' ') : null,
    viewport: width && height ? { width, height } : null,
    timezone: text(metadata.timezone, 80),
  };
  return Object.values(environment).some((value) => value !== null) ? environment : null;
}

/** Changes involving a status the workflow does not know are left out, so raw IDs never reach the portal */
function statusEvents(reportId: string, workflow: WorkflowSettings): PortalStatusEvent[] {
  return reportHistoryRepo.statusChanges(reportId).flatMap((row) => {
    const from = row.oldValue === null ? undefined : findStatus(workflow, row.oldValue);
    const to = row.newValue === null ? undefined : findStatus(workflow, row.newValue);
    return from && to && from.id !== to.id
      ? [
          {
            id: row.id,
            from: toStatusInfo(from),
            to: toStatusInfo(to),
            actorName: row.actorName,
            createdAt: row.createdAt,
          },
        ]
      : [];
  });
}

function encodeCursor(cursor: PortalReportCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

export const portalReportsService = {
  access(reportId: string, reporterId: string): Result<void> {
    return portalReportsRepo.detail(reportId, { kind: 'reporter', reporterId })
      ? Result.ok(undefined)
      : Result.fail('Report not found', 'NOT_FOUND');
  },

  message(message: ReportMessage, reporterId: string): PortalMessage {
    return toPortalMessage(
      message,
      reporterId,
      message.files.map((file) => toPortalFile(message.reportId, file))
    );
  },
  async projects(scope: PortalScope): Promise<Result<PortalProject[]>> {
    const settings = await settingsCacheService.getAll();
    const locale = viewerLocale(scope);
    return Result.ok(
      portalReportsRepo.projects(scope).map((project) => ({
        id: project.id,
        name: project.name,
        priorities:
          scope.kind === 'reporter' && project.allowNewReports === 1
            ? visiblePriorities(
                project.priorities
                  ? normalizePrioritySettings(JSON.parse(project.priorities))
                  : settings.priorities,
                locale
              )
            : undefined,
        categories:
          scope.kind === 'reporter' && project.allowNewReports === 1
            ? publicCategories(
                project.categories
                  ? (JSON.parse(project.categories) as CategorySettings)
                  : settings.categories
              )
            : undefined,
        allowNewReports: scope.kind === 'reporter' && project.allowNewReports === 1,
        maxImageMb: project.maxImageMb ?? settings.screenshot.maxImageUploadSizeMb,
        maxVideoMb: project.maxVideoMb ?? settings.screenshot.maxVideoUploadSizeMb,
      }))
    );
  },

  feedback(
    reporterId: string,
    input: { limit: number; cursor?: string }
  ): Result<PortalFeedbackPage> {
    let cursor: PortalReportCursor | undefined;
    if (input.cursor) {
      try {
        cursor = portalCursorSchema.parse(
          JSON.parse(Buffer.from(input.cursor, 'base64url').toString())
        );
        if (cursor.sort !== 'newest') return Result.fail('Invalid cursor', 'VALIDATION_ERROR');
      } catch {
        return Result.fail('Invalid cursor', 'VALIDATION_ERROR');
      }
    }
    const rows = portalReportsRepo.feedback(reporterId, input.limit, cursor);
    const items = rows
      .slice(0, input.limit)
      .map(({ id, projectName, createdAt, message, rating, promoted, unread }) => ({
        id,
        projectName,
        createdAt,
        message,
        rating,
        promoted: Boolean(promoted),
        unread: Boolean(unread),
      }));
    const last = items.at(-1);
    return Result.ok({
      items,
      nextCursor:
        rows.length > input.limit && last
          ? encodeCursor({ sort: 'newest', at: last.createdAt, id: last.id })
          : null,
    });
  },

  async list(
    scope: PortalScope,
    input: PortalReportQuery
  ): Promise<Result<PortalReportList | PortalReportBoard>> {
    let cursor: PortalReportCursor | undefined;
    if (input.cursor) {
      try {
        const decoded = portalCursorSchema.safeParse(
          JSON.parse(Buffer.from(input.cursor, 'base64url').toString())
        );
        if (!decoded.success || decoded.data.sort !== input.sort)
          return Result.fail('Invalid cursor', 'VALIDATION_ERROR');
        cursor = decoded.data;
      } catch {
        return Result.fail('Invalid cursor', 'VALIDATION_ERROR');
      }
    }
    const locale = viewerLocale(scope);
    const global = (await settingsCacheService.getAll()).categories;
    const categories = new Map(
      portalReportsRepo
        .projects(scope)
        .map((project) => [
          project.id,
          project.categories ? (JSON.parse(project.categories) as CategorySettings) : global,
        ])
    );
    const projectIds = [...categories.keys()].filter(
      (id) => !input.projectId || id === input.projectId
    );
    const workflowOf = await loadWorkflows(projectIds);
    const statuses = portalStatuses(projectIds, workflowOf);
    const query = (status?: ReportStatus) =>
      portalReportsRepo.list(scope, {
        projectId: input.projectId,
        status,
        q: input.q,
        sort: input.sort,
        cursor,
        limit: input.limit,
      });
    const at = (row: ListRow) => (input.sort === 'updated' ? row.updatedAt : row.createdAt);
    const page = (status?: ReportStatus): PortalReportPage & { unreadCount: number } => {
      const result = query(status);
      const rows = result.rows.slice(0, input.limit);
      const last = rows.at(-1);
      return {
        reports: rows.map((row) =>
          toSummary(row, scope, workflowOf, locale, categories.get(row.projectId))
        ),
        nextCursor:
          result.rows.length > input.limit && last
            ? encodeCursor({ sort: input.sort, at: at(last), id: last.id })
            : null,
        total: result.total,
        unreadCount: result.unreadCount,
      };
    };
    if (!input.groupByStatus) {
      const statusCounts: Record<ReportStatus, number> = {};
      for (const row of portalReportsRepo.statusCounts(scope, {
        projectId: input.projectId,
        q: input.q,
      })) {
        statusCounts[row.status] = (statusCounts[row.status] ?? 0) + row.count;
      }
      return Result.ok({ ...page(input.status), statuses, statusCounts });
    }
    const columns: PortalReportBoard['columns'] = {};
    let unreadCount = 0;
    for (const status of statuses) {
      const column =
        input.status && status.id !== input.status
          ? { reports: [], nextCursor: null, total: 0, unreadCount: 0 }
          : page(status.id);
      columns[status.id] = {
        reports: column.reports,
        nextCursor: column.nextCursor,
        total: column.total,
      };
      unreadCount += column.unreadCount;
    }
    // Without a status filter the count covers every report, also those in statuses without a column.
    if (!input.status) unreadCount = query().unreadCount;
    return Result.ok({ statuses, columns, unreadCount });
  },

  async detail(
    reportId: string,
    scope: PortalScope,
    markSeen = true
  ): Promise<Result<PortalReportDetail>> {
    const [settings, workflowOf] = await Promise.all([
      settingsCacheService.getAll(),
      loadWorkflows(),
    ]);
    return portalReportsRepo.transaction(() => {
      const row = portalReportsRepo.detail(reportId, scope);
      if (!row) return Result.fail('Report not found', 'NOT_FOUND');
      const locale = viewerLocale(scope);
      const workflow = workflowOf(row.projectId);
      const status: PortalStatusInfo =
        row.status === null
          ? {
              id: 'received',
              label: reporterCopy[locale].received,
              category: 'open',
              color: 'slate',
              icon: 'circle-dot',
            }
          : statusInfo(workflow, row.status);
      const readOnly = scope.kind === 'operator';
      // The team view shows the thread as the current owner sees it.
      const perspective = scope.kind === 'reporter' ? scope.reporterId : (row.ownerId ?? '');
      const files = portalReportsRepo.files(reportId);
      const messages = portalReportsRepo.messages(reportId);
      const byMessage = new Map<string | null, PortalFile[]>();
      for (const file of files) {
        const group = byMessage.get(file.messageId) ?? [];
        group.push(toPortalFile(reportId, file));
        byMessage.set(file.messageId, group);
      }
      const report: PortalReportDetail = {
        id: row.id,
        title: row.title,
        rating: row.rating ?? undefined,
        category: portalCategory(
          row.categories ? (JSON.parse(row.categories) as CategorySettings) : settings.categories,
          row.categoryId,
          locale
        ),
        description: row.description,
        status: status.id,
        ...(row.status === null && { feedback: true }),
        statusInfo: status,
        project: { id: row.projectId, name: row.projectName },
        assigneeName: row.assigneeName,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        files: byMessage.get(null) ?? [],
        pageMarkNotes: row.handedOver ? [] : toPageMarkNotes(row.annotations),
        messages: messages.map((message) =>
          toPortalMessage(message, perspective, byMessage.get(message.id) ?? [])
        ),
        statusEvents: statusEvents(reportId, workflow),
        // Captured details describe the original reporter's device, so a new owner never sees them.
        environment: row.handedOver ? null : toEnvironment(row.metadata),
        canReply:
          !readOnly &&
          status.category !== 'closed' &&
          row.notifyReporter !== 0 &&
          (row.messagingEnabled === null
            ? (settings.reporterNotifications?.messagingEnabled ?? true)
            : row.messagingEnabled === 1),
        canSubmitNewReport: !readOnly && row.allowNewReports === 1,
      };
      if (!readOnly && markSeen) portalReportsRepo.markSeen(reportId, new Date().toISOString());
      return Result.ok(report);
    });
  },

  file(
    reportId: string,
    fileId: string,
    scope: PortalScope
  ): Result<{
    file: PortalFileRow & { filename: string };
    handle: StoredFileHandle;
  }> {
    const file = portalReportsRepo.file(reportId, fileId, scope);
    if (!file) return Result.fail('File not found', 'NOT_FOUND');
    return Result.ok({ file, handle: createStoredFileHandle(file.path) });
  },
};
