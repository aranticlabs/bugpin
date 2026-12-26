import { toCategoryCatalog, type CategoryCatalog } from '@shared/categories';
import { resolveCorrespondenceLanguage, type UploadLimits } from '@shared/widget-profiles';
import { isRetiredWidgetSetting } from '../../utils/retired-widget-settings.js';
import { effectiveUploadLimits } from '../../utils/upload-limits.js';
import { storeSetting } from './categories.repo.js';
import { getDb } from '../database.js';
import { normalizePasswordPolicy, type PasswordPolicy } from '@shared/password-policy';
import type {
  AppSettings,
  TwoFactorPolicy,
  NotificationDefaultSettings,
  BrandingSettings,
  ConsoleButtonColors,
  ReporterNotificationSettings,
  ReporterPortalProjectSettings,
  PrivacySettings,
} from '@shared/types';
import {
  DEFAULT_REPORTER_PORTAL_LIMITS,
  normalizeChannelSettings,
  normalizePrioritySettings,
  normalizeWorkflowSettings,
} from '@shared/types';
import { DEFAULT_REPORTER_PORTAL } from '@shared/reporter-portal';

// Database Row Type

interface SettingRow {
  key: string;
  value: string; // JSON string
  updated_at: string;
}

// Default values for nested settings

const DEFAULT_NOTIFICATIONS: NotificationDefaultSettings = {
  emailEnabled: true,
  notifyOnNewReport: true,
  notifyOnStatusChange: true,
  notifyOnPriorityChange: true,
  notifyOnAssignment: true,
  notifyOnDeletion: true,
  notifyOnNewFeedback: false,
  notifyOnReporterReply: true,
};

export const DEFAULT_BRANDING: BrandingSettings = {
  primaryColor: '#02658D',
  logoLightUrl: null,
  logoDarkUrl: null,
  iconLightUrl: null,
  iconDarkUrl: null,
  faviconLightVersion: 'default',
  faviconDarkVersion: 'default',
};

const DEFAULT_REPORTER_NOTIFICATIONS: ReporterNotificationSettings = {
  emailEnabled: true,
  notifyOnNewReport: true,
  notifyOnStatusChange: true,
  notifyOnPriorityChange: true,
  notifyOnAssignment: true,
  messagingEnabled: true,
};

const DEFAULT_PRIVACY: PrivacySettings = {
  euPrivacyMode: false,
};

export const DEFAULT_CONSOLE_BUTTON: ConsoleButtonColors = {
  lightButtonColor: '#02658D',
  lightTextColor: '#ffffff',
  lightButtonHoverColor: '#024F6F',
  lightTextHoverColor: '#ffffff',
  darkButtonColor: '#02658D',
  darkTextColor: '#ffffff',
  darkButtonHoverColor: '#036F9B',
  darkTextHoverColor: '#ffffff',
};

/**
 * Team sign-in to the Reporter Portal until an admin chooses: on where the portal shares the
 * Application URL, off on a separate portal address, which may be public while the Admin Console
 * is not.
 */
export function defaultPortalTeamSignIn(portalBaseUrl: string): boolean {
  return !portalBaseUrl.trim();
}

// Key mapping from camelCase to snake_case
const KEY_MAP: Record<string, string> = {
  uploadLimits: 'upload_limits',
  correspondenceLanguage: 'correspondence_language',
  appName: 'app_name',
  appUrl: 'app_url',
  portalBaseUrl: 'portal_base_url',
  portalTeamSignIn: 'portal_team_sign_in',
  emailLegalFooter: 'email_legal_footer',
  reporterPortalLimits: 'reporter_portal_limits',
  retentionDays: 'retention_days',
  rateLimitPerMinute: 'rate_limit_per_minute',
  sessionMaxAgeDays: 'session_max_age_days',
  invitationExpirationDays: 'invitation_expiration_days',
  updateCheckEnabled: 'update_check_enabled',
  enforceHttps: 'enforce_https',
  twoFactorPolicy: 'two_factor_policy',
  passwordPolicy: 'password_policy',
  privacy: 'privacy',
  smtpEnabled: 'smtp_enabled',
  smtpConfig: 'smtp_config',
  s3Enabled: 's3_enabled',
  s3Config: 's3_config',
  notifications: 'notifications',
  branding: 'branding',
  reporterNotifications: 'reporter_notifications',
  reporterPortal: 'reporter_portal',
  consoleButton: 'console_button',
  emailTemplates: 'email_templates',
  workflow: 'workflow',
  priorities: 'priorities',
  channels: 'channels',
  categories: 'categories',
};

// Repository

export const settingsRepo = {
  /**
   * Get a single setting by key
   */
  async get<T>(key: string): Promise<T | null> {
    const db = getDb();
    const row = db.query('SELECT value FROM settings WHERE key = ?').get(key) as {
      value: string;
    } | null;

    if (!row) {
      return null;
    }

    return JSON.parse(row.value) as T;
  },

  /**
   * Set a single setting
   */
  async set<T>(key: string, value: T): Promise<void> {
    const db = getDb();
    const now = new Date().toISOString();
    db.transaction(() => {
      db.run(
        `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [key, storeSetting(key, value), now]
      );
    })();
  },

  compareAndSet<T>(key: string, expected: T, value: T): boolean {
    const db = getDb();
    return db
      .transaction(() => {
        const expectedJson = JSON.stringify(
          key === 'categories' && expected
            ? toCategoryCatalog(expected as unknown as CategoryCatalog)
            : expected
        );
        if (
          key === 'categories' &&
          !db.query('SELECT 1 FROM settings WHERE key = ? AND value = ?').get(key, expectedJson)
        )
          return false;
        const result = db.run(
          'UPDATE settings SET value = ?, updated_at = ? WHERE key = ? AND value = ?',
          [storeSetting(key, value), new Date().toISOString(), key, expectedJson]
        );
        return result.changes === 1;
      })
      .immediate();
  },

  /** Whether a setting holds a saved value rather than its default */
  isStored(key: keyof AppSettings): boolean {
    const dbKey = KEY_MAP[key];
    return (
      dbKey !== undefined &&
      getDb().query('SELECT 1 FROM settings WHERE key = ?').get(dbKey) !== null
    );
  },

  mutate<T>(key: string, update: (current: T | null) => T): void {
    const db = getDb();
    db.transaction(() => {
      const row = db.query('SELECT value FROM settings WHERE key = ?').get(key) as {
        value: string;
      } | null;
      const value = update(row ? (JSON.parse(row.value) as T) : null);
      db.run(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [key, storeSetting(key, value), new Date().toISOString()]
      );
    })();
  },

  /**
   * Get all settings as a structured object
   */
  async getAll(): Promise<AppSettings> {
    return readAll();
  },

  /**
   * Update multiple settings at once, in a single transaction
   */
  async updateAll(updates: Partial<AppSettings>): Promise<AppSettings> {
    const db = getDb();
    const now = new Date().toISOString();

    const stmt = db.prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    db.transaction(() => {
      for (const [propName, value] of Object.entries(updates)) {
        const dbKey = KEY_MAP[propName];
        if (dbKey && value !== undefined) {
          stmt.run(dbKey, storeSetting(dbKey, value), now);
        }
      }
    })();

    return this.getAll();
  },

  /**
   * Merge updates into a nested setting; the read and the write share one transaction
   */
  async updateNested<K extends keyof AppSettings>(
    key: K,
    updates: Partial<AppSettings[K]>
  ): Promise<AppSettings> {
    const dbKey = KEY_MAP[key];
    if (dbKey) {
      const db = getDb();
      db.transaction(() => {
        const currentValue = readAll()[key];
        const newValue =
          typeof currentValue === 'object' && currentValue !== null
            ? { ...currentValue, ...updates }
            : updates;
        db.run(
          `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          [dbKey, storeSetting(dbKey, newValue), new Date().toISOString()]
        );
      })();
    }

    return this.getAll();
  },

  /**
   * Delete a setting (reset to default)
   */
  async delete(key: string): Promise<boolean> {
    const db = getDb();
    return db.transaction(() => {
      const result = db.run('DELETE FROM settings WHERE key = ?', [key]);
      if (key === 'categories' && result.changes) storeSetting(key, toCategoryCatalog());
      return result.changes > 0;
    })();
  },
};

function readAll(): AppSettings {
  const db = getDb();
  // Custom templates can be large and are read separately by the template service.
  const rows = db
    .query('SELECT key, value FROM settings WHERE key <> ?')
    .all(KEY_MAP.emailTemplates) as SettingRow[];

  const settings: Record<string, unknown> = {};

  for (const row of rows) {
    if (!isRetiredWidgetSetting(row.key)) settings[camelCase(row.key)] = JSON.parse(row.value);
  }

  return {
    uploadLimits: effectiveUploadLimits(undefined, settings.uploadLimits as Partial<UploadLimits>),
    correspondenceLanguage: resolveCorrespondenceLanguage({
      global: settings.correspondenceLanguage as string,
    }),
    // System settings
    appName: (settings.appName as string) ?? 'BugPin',
    appUrl: (settings.appUrl as string) ?? '',
    portalBaseUrl: (settings.portalBaseUrl as string) ?? '',
    emailLegalFooter: (settings.emailLegalFooter as string) ?? '',
    portalTeamSignIn:
      (settings.portalTeamSignIn as boolean | undefined) ??
      defaultPortalTeamSignIn((settings.portalBaseUrl as string | undefined) ?? ''),
    reporterPortalLimits: {
      ...DEFAULT_REPORTER_PORTAL_LIMITS,
      ...(settings.reporterPortalLimits as Partial<AppSettings['reporterPortalLimits']>),
    },
    retentionDays: (settings.retentionDays as number) ?? 90,
    rateLimitPerMinute: (settings.rateLimitPerMinute as number) ?? 10,
    sessionMaxAgeDays: (settings.sessionMaxAgeDays as number) ?? 7,
    invitationExpirationDays: (settings.invitationExpirationDays as number) ?? 7,
    updateCheckEnabled: (settings.updateCheckEnabled as boolean) ?? true,
    // Security settings
    enforceHttps: (settings.enforceHttps as boolean) ?? false,
    twoFactorPolicy: (settings.twoFactorPolicy as TwoFactorPolicy) ?? 'off',
    passwordPolicy: normalizePasswordPolicy(settings.passwordPolicy as Partial<PasswordPolicy>),
    // Privacy settings
    privacy: {
      ...DEFAULT_PRIVACY,
      ...(settings.privacy as Partial<PrivacySettings>),
    },
    // SMTP settings
    smtpEnabled: (settings.smtpEnabled as boolean) ?? false,
    smtpConfig: (settings.smtpConfig as AppSettings['smtpConfig']) ?? {},
    // S3 settings
    s3Enabled: (settings.s3Enabled as boolean) ?? false,
    s3Config: (settings.s3Config as AppSettings['s3Config']) ?? {},
    // Notification defaults
    notifications: {
      ...DEFAULT_NOTIFICATIONS,
      notifyOnReporterReply: (settings.defaultNotifyOnReporterReply as boolean) ?? true,
      ...(settings.notifications as Partial<NotificationDefaultSettings>),
    },
    // Reporter notification settings
    reporterNotifications: {
      ...DEFAULT_REPORTER_NOTIFICATIONS,
      ...(settings.reporterNotifications as Partial<ReporterNotificationSettings>),
    },
    reporterPortal: {
      ...DEFAULT_REPORTER_PORTAL,
      ...(settings.reporterPortal as Partial<ReporterPortalProjectSettings>),
    },
    // Branding settings
    branding: {
      ...DEFAULT_BRANDING,
      ...(settings.branding as Partial<BrandingSettings>),
    },
    // Admin Console settings
    consoleButton: {
      ...DEFAULT_CONSOLE_BUTTON,
      ...(settings.consoleButton as Partial<ConsoleButtonColors>),
    },
    // Workflow settings
    workflow: normalizeWorkflowSettings(settings.workflow),
    // Priorities and channels
    priorities: normalizePrioritySettings(settings.priorities),
    channels: normalizeChannelSettings(settings.channels),
    categories: (settings.categories as CategoryCatalog | undefined) ?? toCategoryCatalog(),
  };
}

// Utilities

/**
 * Convert snake_case to camelCase
 */
function camelCase(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}
