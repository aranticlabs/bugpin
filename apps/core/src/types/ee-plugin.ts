import type { Readable } from 'node:stream';
import type { Hono } from 'hono';
import type {
  Report,
  Submission,
  EmailTemplateType,
  User,
  CustomEmailTemplates,
  ReportMessageCreatedEvent,
  ReportOwnerChangedEvent,
} from '@shared/types';
import type { Result } from '../utils/result.js';
import type { EnterpriseLicenseAcceptance } from '@shared/enterprise-license';

/**
 * Storage provider interface for S3 or other storage backends
 */
export interface StorageProvider {
  // False while the provider only serves reads and deletes of existing objects
  acceptsUploads(): boolean;
  read(path: string): Promise<Result<Uint8Array>>;
  readRange?(path: string, start: number, end: number): Promise<Result<Uint8Array>>;
  upload(options: StorageUploadOptions): Promise<Result<StorageUploadResult>>;
  delete(key: string): Promise<Result<void>>;
  exists(key: string): Promise<Result<boolean>>;
  testConnection(): Promise<Result<void>>;
  getStatus(): Promise<Result<StorageStatus>>;
}

export interface StorageUploadOptions {
  key: string;
  body: Buffer | Uint8Array | ReadableStream | Readable;
  contentLength?: number;
  checksumSHA256?: string;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface StorageUploadResult {
  key: string;
  url: string;
  bucket: string;
}

export interface StorageStatus {
  enabled: boolean;
  configured: boolean;
  bucket?: string;
  region?: string;
  endpoint?: string;
}

/**
 * API tokens service interface
 */
export interface ApiTokenService {
  isApiAccessEnabled(): boolean;
  validateToken(rawToken: string): Promise<Result<ApiTokenValidationResult>>;
  hasScope(token: ApiTokenInfo, requiredScope: string): boolean;
}

export interface ApiTokenInfo {
  id: string;
  userId: string;
  name: string;
  scopes: string[];
  expiresAt?: string;
  lastUsedAt?: string;
  createdAt: string;
}

export interface ApiTokenValidationResult extends ApiTokenInfo {
  user: User;
}

/**
 * Custom email template
 */
export interface CustomEmailTemplate {
  subject: string;
  html: string;
}

/**
 * Branding service interface for Admin Console branding features
 */
export interface ConsoleBrandingService {
  uploadLogo(mode: 'light' | 'dark', file: BrandingFileData): Promise<Result<string>>;
  uploadFavicon(mode: 'light' | 'dark', file: BrandingFileData): Promise<Result<FaviconSet>>;
  uploadIcon(mode: 'light' | 'dark', file: BrandingFileData): Promise<Result<string>>;
  updatePrimaryColor(color: string): Promise<Result<void>>;
  updateConsoleThemeColors(colors: Record<string, string>): Promise<Result<void>>;
  resetToDefaults(
    type?: 'logo' | 'icon' | 'favicon' | 'color',
    mode?: 'light' | 'dark'
  ): Promise<Result<void>>;
}

export interface BrandingFileData {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}

export interface FaviconSet {
  ico: string;
  appleTouchIcon: string;
  androidChrome192: string;
  androidChrome512: string;
  version: string;
}

/**
 * White-label configuration for removing BugPin branding
 */
export interface WhiteLabelConfig {
  enabled: boolean;
  hideFooterBranding: boolean;
  hideEmailBranding: boolean;
  hidePoweredBy: boolean;
  customCopyright?: string;
}

/**
 * White-label service interface
 */
export interface WhiteLabelService {
  getConfig(): Promise<WhiteLabelConfig>;
  updateConfig(updates: Partial<Omit<WhiteLabelConfig, 'enabled'>>): Promise<void>;
  resetConfig(): Promise<void>;
}

/**
 * EE Hooks - extension points for EE features
 *
 * CE code calls these hooks at appropriate points.
 * When EE is available and licensed, these hooks invoke EE functionality.
 * When EE is not available, these are no-ops or return defaults.
 */
export interface ProjectLicenseStatus {
  projectLimit: number | null;
  usedProjects: number;
  licensedProjectIds: string[];
  selectionRequired: boolean;
}

export interface ProjectLicenseService {
  agreementVersion?: string;
  getStatus(): ProjectLicenseStatus;
  checkAccess(projectId: string): Result<void>;
  reserveProject(projectId: string): Result<void>;
  activate(
    key: string,
    projectIds: unknown,
    acceptance: EnterpriseLicenseAcceptance
  ): Promise<Result<unknown> & { projectLimit?: number }>;
  selectProjects(projectIds: unknown): Result<ProjectLicenseStatus>;
}

export interface EEHooks {
  // Webhook hooks
  onFeedbackCreated?(report: Submission): Promise<void>;
  onReportCreated(report: Report): Promise<void>;
  onReportUpdated(
    report: Report,
    changes: Record<string, { old: unknown; new: unknown }>
  ): Promise<void>;
  onReportDeleted(report: Report): Promise<void>;
  onReportMessageCreated(event: ReportMessageCreatedEvent): Promise<void>;
  onReportOwnerChanged(event: ReportOwnerChangedEvent): Promise<void>;

  // Storage provider hook
  getStorageProvider(): StorageProvider | null;

  // Email template hook
  getCustomEmailTemplate(templateType: EmailTemplateType): Promise<CustomEmailTemplate | null>;

  // Per-locale email template overrides hook
  getCustomEmailTemplates(): Promise<CustomEmailTemplates | null>;

  // API token hooks
  getApiTokenService(): ApiTokenService | null;

  // Admin Console branding hooks
  getConsoleBrandingService(): ConsoleBrandingService | null;

  // White-label hooks
  getWhiteLabelService(): WhiteLabelService | null;
}

export type EEFeature =
  | 'custom-branding'
  | 'sso'
  | 'audit-log'
  | 'api-access'
  | 'webhooks'
  | 'white-label'
  | 'custom-templates'
  | 's3-storage'
  | 'advanced-roles';

/**
 * EE Plugin interface
 *
 * The EE module exports a plugin that implements this interface.
 * CE uses the plugin to integrate EE features.
 */
export interface EEPlugin {
  /**
   * Plugin name for logging/debugging
   */
  name: string;

  /**
   * Plugin version
   */
  version: string;

  /**
   * Initialize the plugin
   * Called once at server startup when EE is available
   */
  initialize(): Promise<void>;

  /**
   * Get EE routes to mount on the API router
   * Returns Hono app instances keyed by path prefix
   */
  getRoutes(): Map<string, Hono>;

  /**
   * Get EE hooks for extension points
   */
  getHooks(): EEHooks;

  /**
   * Check if a specific feature is available and licensed
   */
  hasFeature(feature: EEFeature): boolean;

  /**
   * Check if any EE license is active
   */
  isLicensed(): boolean;
}

/**
 * Create default no-op hooks for when EE is not available
 */
export function createDefaultHooks(): EEHooks {
  return {
    // Webhook hooks - no-op
    onReportCreated: async () => {},
    onReportUpdated: async () => {},
    onReportDeleted: async () => {},
    onReportMessageCreated: async () => {},
    onReportOwnerChanged: async () => {},

    // Storage provider - not available
    getStorageProvider: () => null,

    // Email template - not available (use default)
    getCustomEmailTemplate: async () => null,
    getCustomEmailTemplates: async () => null,

    // API token service - not available
    getApiTokenService: () => null,

    // Admin Console branding service - not available
    getConsoleBrandingService: () => null,

    // White-label service - not available
    getWhiteLabelService: () => null,
  };
}
