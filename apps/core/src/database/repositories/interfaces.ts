import type {
  Report,
  Submission,
  ReportAnnotations,
  ReportFilter,
  ReportStatus,
  ReportPriority,
  ReportMetadata,
  ReportSource,
  Project,
  ProjectSettings,
  ProjectSummary,
  DefaultProjectReference,
  RecentReport,
  UserPreferences,
  User,
  UserRole,
  Session,
  FileRecord,
  FileType,
  Webhook,
  WebhookEvent,
  Integration,
  IntegrationType,
  IntegrationConfig,
  AppSettings,
  NotificationPreferences,
  ProjectNotificationDefaults,
  ApiToken,
  ApiTokenScope,
  ReportMessage,
  LocaleCode,
} from '@shared/types';

import type { CategoryCatalog } from '@shared/categories';
import type {
  WidgetProfile,
  UpdateWidgetProfile,
  WidgetProfileUsage,
  WidgetProfileSummary,
} from '@shared/widget-profiles';

export interface CreateWidgetProfileData extends Pick<WidgetProfile, 'name' | 'config'> {
  createdFromProjectId?: string;
  assignToProjectId?: string;
}

export interface WidgetProjectCatalog {
  projectId: string;
  projectName: string;
  widgetProfileId: string | null;
  deletedAt: string | null;
  catalog: CategoryCatalog;
  inheritsCatalog: boolean;
}

export interface IWidgetProfilesRepository {
  transaction<T>(work: () => T extends PromiseLike<unknown> ? never : T): T;
  findAll(): WidgetProfile[];
  summaries(): WidgetProfileSummary[];
  findById(id: string): WidgetProfile | null;
  findDefault(): WidgetProfile;
  catalogs(projectId?: string): { global: CategoryCatalog; projects: WidgetProjectCatalog[] };
  usage(id: string, includeDeleted?: boolean): WidgetProfileUsage[];
  create(data: CreateWidgetProfileData): WidgetProfile;
  update(id: string, data: UpdateWidgetProfile): WidgetProfile | null;
  setDefault(id: string): WidgetProfile;
  assign(projectId: string, profileId: string | null): boolean;
  delete(id: string, reassignTo?: string | null): boolean;
}

// Report Repository Interface

export interface CreateReportData extends Pick<
  Report,
  | 'categoryId'
  | 'originalCategoryId'
  | 'originalCategoryLabel'
  | 'originalCategoryPreset'
  | 'rating'
  | 'originalDestination'
  | 'reviewedAt'
> {
  projectId: string;
  source?: ReportSource;
  title: string;
  description?: string;
  status?: ReportStatus;
  priority?: ReportPriority;
  assignedTo?: string;
  annotations?: ReportAnnotations;
  metadata: ReportMetadata;
  reporterEmail?: string;
  reporterName?: string;
  reporterLocale?: LocaleCode;
  reporterId?: string;
  claimableEmail?: string;
  submissionId?: string;
  invitationId?: string;
  invitationQuestion?: string;
}

export interface IReportsRepository {
  create(data: CreateReportData): Promise<Submission>;
  findById(id: string): Promise<Submission | null>;
  find(filter: ReportFilter): Promise<{ data: Report[]; total: number }>;
  update(id: string, updates: Partial<Report>): Promise<Submission | null>;
  delete(id: string): Promise<boolean>;
  bulkUpdate(ids: string[], updates: Partial<Report>): Promise<number>;
  countByProject(projectId: string): Promise<number>;
  latestCreatedAtPerProject(): Promise<Record<string, string>>;
  getStats(projectId?: string): Promise<{
    total: number;
    byStatus: Record<ReportStatus, number>;
    byPriority: Record<ReportPriority, number>;
  }>;
  findIdsOlderThan(days: number): Promise<string[]>;
  updateGitHubSyncStatus(
    id: string,
    data: {
      status: string;
      error?: string | null;
      issueNumber?: number | null;
      issueUrl?: string | null;
    }
  ): Promise<Report | null>;
}

// Project Repository Interface

export interface CreateProjectData {
  name: string;
  settings?: ProjectSettings;
}

export interface ProjectDefaultAssignee extends DefaultProjectReference {
  userId: string;
}

export interface IProjectsRepository {
  create(data: CreateProjectData, id?: string): Promise<Project>;
  findDeleted(id: string): Project | null;
  restore(id: string): Project | null;
  findById(id: string): Promise<Project | null>;
  findByIds(ids: readonly string[]): Promise<Project[]>;
  findByApiKey(apiKey: string): Promise<Project | null>;
  findNonDefaultSettings(): Promise<Pick<Project, 'id' | 'settings'>[]>;
  findAll(): Promise<Project[]>;
  update(id: string, updates: Partial<Project>): Promise<Project | null>;
  delete(id: string): Promise<boolean>;
  regenerateApiKey(id: string): Promise<string | null>;
  count(): Promise<number>;
  findDefaultAssignees(): ProjectDefaultAssignee[];
}

// User Repository Interface

export interface CreateUserData {
  email: string;
  passwordHash: string;
  name: string;
  role?: UserRole;
  avatarUrl?: string;
  mustChangePassword?: boolean;
}

export interface CreateInvitedUserData {
  email: string;
  name: string;
  role?: UserRole;
  invitationToken: string;
  invitationTokenExpiresAt: string;
}

export interface UserWithPassword extends User {
  passwordHash: string;
}

export interface UserWithInvitationToken extends User {
  invitationToken: string | null;
  invitationTokenExpiresAt: string | null;
}

export interface IUsersRepository {
  create(data: CreateUserData): Promise<User>;
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  findByEmailWithPassword(email: string): Promise<UserWithPassword | null>;
  findByRole(role: UserRole): Promise<User[]>;
  findAll(): Promise<User[]>;
  findAssignable(): Promise<User[]>;
  update(id: string, updates: Partial<User>): Promise<User | null>;
  updatePassword(id: string, passwordHash: string): Promise<boolean>;
  setMustChangePassword(id: string, mustChangePassword: boolean): Promise<void>;
  setApiAccess(id: string, enabled: boolean): Promise<void>;
  updateLastLogin(id: string): Promise<boolean>;
  updateAvatarUrl(id: string, avatarUrl: string | null): Promise<User | null>;
  delete(id: string): Promise<boolean>;
  count(): Promise<number>;
  emailExists(email: string, excludeId?: string): Promise<boolean>;
}

// Session Repository Interface

export interface CreateSessionData {
  userId: string;
  expiresAt: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface ISessionsRepository {
  create(data: CreateSessionData): Promise<Session>;
  findById(id: string): Promise<Session | null>;
  findValidById(id: string): Promise<Session | null>;
  findByUserId(userId: string): Promise<Session[]>;
  updateActivity(id: string): Promise<void>;
  delete(id: string): Promise<boolean>;
  deleteByUserId(userId: string): Promise<number>;
  deleteByUserIdExcept(userId: string, exceptSessionId: string): Promise<number>;
  deleteExpired(): Promise<number>;
  extend(id: string, newExpiresAt: string): Promise<boolean>;
}

// Password Reset Token Repository Interface

export interface PasswordResetToken {
  id: string;
  userId: string;
  expiresAt: string;
  usedAt?: string;
  createdAt: string;
}

export interface IPasswordResetTokensRepository {
  create(userId: string, tokenHash: string, expiresAt: string): Promise<PasswordResetToken>;
  findValidByHash(tokenHash: string): Promise<PasswordResetToken | null>;
  markUsed(id: string): Promise<boolean>;
  deleteByUserId(userId: string): Promise<number>;
}

// Workspace View Repository Interfaces

export interface IPinnedProjectsRepository {
  listForUser(userId: string): Promise<ProjectSummary[]>;
  count(userId: string): Promise<number>;
  pin(userId: string, projectId: string): Promise<void>;
  unpin(userId: string, projectId: string): Promise<boolean>;
  reorder(userId: string, projectIds: string[]): Promise<void>;
}

export interface IRecentReportsRepository {
  record(userId: string, reportId: string, keep: number): Promise<void>;
  listForUser(userId: string, limit: number): Promise<RecentReport[]>;
}

// File Repository Interface

export interface CreateFileData extends Pick<
  FileRecord,
  'capturedAt' | 'durationMs' | 'recordingQuality'
> {
  reportId: string;
  messageId?: string;
  uploadedByReporterId?: string;
  type: FileType;
  filename: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

export interface IFilesRepository {
  insert(data: CreateFileData): FileRecord;
  create(data: CreateFileData): Promise<FileRecord>;
  findById(id: string): Promise<FileRecord | null>;
  findByReportId(reportId: string): Promise<FileRecord[]>;
  findOriginalByReportId(reportId: string): Promise<FileRecord[]>;
  findByReportMessages(reportId: string, visibleOnly?: boolean): Promise<FileRecord[]>;
  findByMessageId(messageId: string): Promise<FileRecord[]>;
  findByReportIdAndType(reportId: string, type: FileType): Promise<FileRecord[]>;
  getSizeByReporterSince(reporterId: string, since: string): number;
  getTotalSize(): Promise<number>;
  getSizeByReportId(reportId: string): Promise<number>;
  findAll(): Promise<FileRecord[]>;
  updatePath(id: string, newPath: string): Promise<boolean>;
  countByStorageType(): Promise<{ local: number; s3: number }>;
  delete(id: string): Promise<boolean>;
  deleteByReportId(reportId: string): Promise<number>;
  // Synchronous so callers can check usage and reserve capacity without yielding in between
  getVideoSizeByProjectSince(projectId: string, since: string): number;
}

// Webhook Repository Interface

export interface CreateWebhookData {
  projectId: string;
  name: string;
  url: string;
  secret?: string;
  events?: WebhookEvent[];
}

export interface IWebhooksRepository {
  create(data: CreateWebhookData): Promise<Webhook>;
  findById(id: string): Promise<Webhook | null>;
  findByProjectId(projectId: string): Promise<Webhook[]>;
  findActiveByProjectId(projectId: string): Promise<Webhook[]>;
  findActiveByProjectIdAndEvent(projectId: string, event: WebhookEvent): Promise<Webhook[]>;
  update(id: string, updates: Partial<Webhook>): Promise<Webhook | null>;
  updateLastTriggered(id: string, statusCode: number): Promise<boolean>;
  incrementFailureCount(id: string): Promise<boolean>;
  resetFailureCount(id: string): Promise<boolean>;
  delete(id: string): Promise<boolean>;
}

// Integration Repository Interface

export interface CreateIntegrationData {
  projectId: string;
  type: IntegrationType;
  name: string;
  config: IntegrationConfig;
  isActive?: boolean;
}

export interface IIntegrationsRepository {
  create(data: CreateIntegrationData): Promise<Integration>;
  findById(id: string): Promise<Integration | null>;
  findByProjectId(projectId: string): Promise<Integration[]>;
  findByProjectIdAndType(projectId: string, type: IntegrationType): Promise<Integration[]>;
  update(id: string, updates: Partial<Integration>): Promise<Integration | null>;
  updateLastUsed(id: string): Promise<boolean>;
  delete(id: string): Promise<boolean>;
  activeTypesPerProject(): Promise<Record<string, IntegrationType[]>>;
}

// Settings Repository Interface

export interface ISettingsRepository {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  getAll(): Promise<AppSettings>;
  updateAll(updates: Partial<AppSettings>): Promise<AppSettings>;
}

// Notification Preferences Repository Interface

export interface CreateNotificationPreferencesData {
  userId: string;
  projectId: string;
  notifyOnNewReport?: boolean;
  notifyOnStatusChange?: boolean;
  notifyOnPriorityChange?: boolean;
  notifyOnAssignment?: boolean;
  notifyOnDeletion?: boolean;
  notifyOnNewFeedback?: boolean;
  notifyOnReporterReply?: boolean;
  emailEnabled?: boolean;
}

export interface INotificationPreferencesRepository {
  findByUserAndProject(userId: string, projectId: string): Promise<NotificationPreferences | null>;
  findByProject(projectId: string): Promise<NotificationPreferences[]>;
  findByUser(userId: string): Promise<NotificationPreferences[]>;
  upsert(data: CreateNotificationPreferencesData): Promise<NotificationPreferences>;
  delete(userId: string, projectId: string): Promise<boolean>;
  getProjectDefaults(projectId: string): Promise<ProjectNotificationDefaults | null>;
  upsertProjectDefaults(
    projectId: string,
    defaults: Partial<ProjectNotificationDefaults>
  ): Promise<ProjectNotificationDefaults>;
}

// API Token Repository Interface

export interface CreateApiTokenData {
  userId: string;
  name: string;
  scopes?: ApiTokenScope[];
  expiresAt?: string;
}

export interface ApiTokenWithHash extends ApiToken {
  tokenHash: string;
}

export interface IApiTokensRepository {
  create(data: CreateApiTokenData): Promise<{ token: ApiToken; rawToken: string }>;
  findById(id: string): Promise<ApiToken | null>;
  findByTokenHash(tokenHash: string): Promise<ApiTokenWithHash | null>;
  findByUserId(userId: string): Promise<ApiToken[]>;
  updateLastUsed(id: string): Promise<boolean>;
  revoke(id: string): Promise<boolean>;
  revokeAllForUser(userId: string): Promise<number>;
  deleteExpired(): Promise<number>;
}

// Report Messages Repository Interface

export type StoredReportMessage = Omit<ReportMessage, 'files'>;

export type MessageAuthor =
  { kind: 'staff'; userId: string } | { kind: 'reporter'; reporterId: string };

export interface MessageWriteContext {
  claimableEmail: string | null;
  projectId: string;
  status: ReportStatus | null;
  reporterId: string | null;
  reporterEmail: string | null;
  settings: ProjectSettings;
  projectIsActive: boolean;
}

export interface IReportMessagesRepository {
  insert(reportId: string, author: MessageAuthor, body: string): StoredReportMessage | null;
  findById(reportId: string, messageId: string): StoredReportMessage | null;
  findByReportId(reportId: string, visibleOnly?: boolean): Promise<StoredReportMessage[]>;
  writeContext(reportId: string): MessageWriteContext | null;
  hasAuthor(author: MessageAuthor): boolean;
  recordActivity(reportId: string, author: MessageAuthor, now: string): void;
  setHidden(
    reportId: string,
    messageId: string,
    userId: string,
    hidden: boolean
  ): StoredReportMessage | null;
}

// User Preferences Repository Interface

export interface IUserPreferencesRepository {
  get(userId: string): Promise<UserPreferences>;
  save(userId: string, preferences: UserPreferences): Promise<void>;
  listGamificationOptOuts(): Promise<Set<string>>;
}
