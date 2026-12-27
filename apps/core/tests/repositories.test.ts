import { describe, it, expect, beforeAll, beforeEach, afterAll, spyOn } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';
import { config } from '../src/config';
import {
  initDatabase,
  initSchema,
  runMigrations,
  closeDatabase,
  getDb,
} from '../src/database/database';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { usersRepo } from '../src/database/repositories/users.repo';
import { sessionsRepo } from '../src/database/repositories/sessions.repo';
import { settingsRepo } from '../src/database/repositories/settings.repo';
import { integrationsRepo } from '../src/database/repositories/integrations.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { reportHistoryRepo } from '../src/database/repositories/report-history.repo';
import { filesRepo } from '../src/database/repositories/files.repo';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  UNASSIGNED_FILTER,
  type NotificationDefaultSettings,
  type ReportFilter,
  type ReportSortKey,
} from '../../../packages/shared/src/types';
import { webhooksRepo } from '../src/database/repositories/webhooks.repo';
import {
  notificationPreferencesRepo,
  projectNotificationDefaultsRepo,
} from '../src/database/repositories/notification-preferences.repo';
import { widgetVersionObservationsRepo } from '../src/database/repositories/widget-version-observations.repo';
import type { ReportMetadata } from '../../../packages/shared/src/types';

const originalConfig = { ...config };
let tempDir = '';

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-db-repo-'));
  Object.assign(config, {
    dataDir: tempDir,
    dbPath: path.join(tempDir, 'bugpin.db'),
    uploadsDir: path.join(tempDir, 'uploads'),
    screenshotsDir: path.join(tempDir, 'uploads', 'screenshots'),
    attachmentsDir: path.join(tempDir, 'uploads', 'attachments'),
    brandingDir: path.join(tempDir, 'uploads', 'branding'),
    avatarsDir: path.join(tempDir, 'uploads', 'avatars'),
  });
  await initDatabase();
  await initSchema();
  await runMigrations();
});

afterAll(() => {
  closeDatabase();
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  Object.assign(config, originalConfig);
});

function resetDb() {
  const db = getDb();
  db.exec('DELETE FROM widget_version_observations');
  db.exec('DELETE FROM report_history');
  db.exec('DELETE FROM files');
  db.exec('DELETE FROM reports');
  db.exec('DELETE FROM sessions');
  db.exec('DELETE FROM notification_preferences');
  db.exec('DELETE FROM project_notification_defaults');
  db.exec('DELETE FROM webhooks');
  db.exec('DELETE FROM integrations');
  db.exec('DELETE FROM users');
  db.exec('DELETE FROM projects');
  db.exec('DELETE FROM settings');
}

beforeEach(() => {
  resetDb();
});

async function createProject(name = 'Project') {
  return projectsRepo.create({ name });
}

async function createUser(email = 'user@example.com') {
  return usersRepo.create({
    email,
    name: 'User',
    passwordHash: 'hash',
    role: 'admin',
  });
}

const baseMetadata: ReportMetadata = {
  url: 'https://example.com',
  browser: { name: 'Chrome', version: '1', userAgent: 'UA' },
  device: { type: 'desktop', os: 'macOS' },
  viewport: { width: 100, height: 100, devicePixelRatio: 1 },
  timestamp: new Date().toISOString(),
};

describe('projectsRepo', () => {
  it('lists default assignees in project order, including inactive projects', () => {
    const insert = getDb().query(
      `INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings, position, is_active, deleted_at)
       VALUES (?1, 'Project ' || ?1, ?1, 'key', ?2, ?3, ?4, ?5)`
    );
    expect(projectsRepo.findDefaultAssignees()).toEqual([]);
    insert.run('Alpha', '{"defaultAssigneeUserId":"usr_1"}', 3, 1, null);
    insert.run('Beta', '{"defaultAssigneeUserId":"usr_2"}', 1, 0, null);
    insert.run('Gamma', '{"defaultAssigneeUserId":"usr_1"}', 2, 1, null);
    insert.run('Deleted', '{"defaultAssigneeUserId":"usr_1"}', 0, 1, '2026-01-01');
    insert.run('Missing', '{}', 0, 1, null);
    insert.run('Unrelated', '{"correspondenceLanguage":"de"}', 0, 1, null);
    for (const value of [null, '', 1, true, ['usr_1'], { id: 'usr_1' }]) {
      insert.run(
        JSON.stringify(value),
        JSON.stringify({ defaultAssigneeUserId: value }),
        0,
        1,
        null
      );
    }

    expect(projectsRepo.findDefaultAssignees()).toEqual([
      { id: 'Beta', name: 'Project Beta', userId: 'usr_2' },
      { id: 'Gamma', name: 'Project Gamma', userId: 'usr_1' },
      { id: 'Alpha', name: 'Project Alpha', userId: 'usr_1' },
    ]);
  });

  it('rejects malformed project settings unless the project is deleted', async () => {
    const project = await createProject();
    for (const settings of ['{', '{"defaultAssigneeUserId":"usr_1",}', 'null', null]) {
      getDb().run('UPDATE projects SET settings = ? WHERE id = ?', [settings, project.id]);
      expect(() => projectsRepo.findDefaultAssignees()).toThrow();
    }
    await projectsRepo.delete(project.id);
    expect(projectsRepo.findDefaultAssignees()).toEqual([]);
  });

  it('creates, updates, and deletes projects', async () => {
    const project = await projectsRepo.create({ name: 'Alpha' });
    expect(project.apiKey).toContain('proj_');

    const byApiKey = await projectsRepo.findByApiKey(project.apiKey);
    expect(byApiKey?.id).toBe(project.id);

    const updated = await projectsRepo.update(project.id, { name: 'Beta' });
    expect(updated?.name).toBe('Beta');

    const count = await projectsRepo.count();
    expect(count).toBe(1);

    const regenerated = await projectsRepo.regenerateApiKey(project.id);
    expect(regenerated).toBeTruthy();
    expect(regenerated?.apiKey).not.toBe(project.apiKey);

    const deleted = await projectsRepo.delete(project.id);
    expect(deleted).toBe(true);

    const all = await projectsRepo.findAll(true);
    expect(all).toHaveLength(1);
  });

  it('leaves correspondence language unset when the project has no override', async () => {
    const project = await projectsRepo.create({ name: 'NoLanguage' });
    expect(project.settings.correspondenceLanguage).toBeUndefined();

    const fetched = await projectsRepo.findById(project.id);
    expect(fetched?.settings.correspondenceLanguage).toBeUndefined();
  });

  it('preserves the stored correspondence language on read when present', async () => {
    const project = await projectsRepo.create({
      name: 'WithLanguage',
      settings: { correspondenceLanguage: 'de' },
    });

    const fetched = await projectsRepo.findById(project.id);
    expect(fetched?.settings.correspondenceLanguage).toBe('de');
  });
});

describe('widgetVersionObservationsRepo', () => {
  const key = (value: number) => value.toString().padStart(64, '0');

  it('replaces a deployment observation and removes stale rows on reads', async () => {
    const project = await createProject('Observed');
    const now = new Date();
    const staleBefore = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

    await widgetVersionObservationsRepo.upsert(
      {
        projectId: project.id,
        deploymentKey: key(1),
        version: '1.0.0',
        lastSeenAt: now.toISOString(),
      },
      staleBefore,
      100
    );
    await widgetVersionObservationsRepo.upsert(
      {
        projectId: project.id,
        deploymentKey: key(1),
        version: '1.0.1',
        lastSeenAt: new Date(now.getTime() + 1_000).toISOString(),
      },
      staleBefore,
      100
    );

    getDb().run(
      `INSERT INTO widget_version_observations
         (project_id, deployment_key, version, last_seen_at)
       VALUES (?, ?, ?, ?)`,
      [
        project.id,
        key(2),
        '1.0.0',
        new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000).toISOString(),
      ]
    );

    const observations = await widgetVersionObservationsRepo.listRecent(staleBefore);

    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      projectId: project.id,
      projectName: 'Observed',
      deploymentKey: key(1),
      version: '1.0.1',
    });
    const stored = getDb()
      .query('SELECT COUNT(*) AS count FROM widget_version_observations')
      .get() as { count: number };
    expect(stored.count).toBe(1);
  });

  it('keeps only the 100 most recent deployments per project', async () => {
    const project = await createProject('Bounded');
    const now = Date.now();
    const staleBefore = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

    for (let index = 0; index < 105; index += 1) {
      await widgetVersionObservationsRepo.upsert(
        {
          projectId: project.id,
          deploymentKey: key(index),
          version: '1.0.0',
          lastSeenAt: new Date(now + index).toISOString(),
        },
        staleBefore,
        100
      );
    }

    const observations = await widgetVersionObservationsRepo.listRecent(staleBefore);
    expect(observations).toHaveLength(100);
    expect(observations.some((entry) => entry.deploymentKey === key(0))).toBe(false);
    expect(observations.some((entry) => entry.deploymentKey === key(104))).toBe(true);
  });

  it('excludes inactive and soft-deleted projects', async () => {
    const active = await createProject('Active');
    const inactive = await createProject('Inactive');
    const deleted = await createProject('Deleted');
    const now = new Date();
    const staleBefore = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

    for (const [index, project] of [active, inactive, deleted].entries()) {
      await widgetVersionObservationsRepo.upsert(
        {
          projectId: project.id,
          deploymentKey: key(index),
          version: '1.0.0',
          lastSeenAt: now.toISOString(),
        },
        staleBefore,
        100
      );
    }
    await projectsRepo.update(inactive.id, { isActive: false });
    await projectsRepo.delete(deleted.id);

    const observations = await widgetVersionObservationsRepo.listRecent(staleBefore);
    expect(observations.map((entry) => entry.projectId)).toEqual([active.id]);
  });

  it('deletes observations when a project is hard-deleted', async () => {
    const project = await createProject('Cascade');
    const now = new Date();
    await widgetVersionObservationsRepo.upsert(
      {
        projectId: project.id,
        deploymentKey: key(1),
        version: '1.0.0',
        lastSeenAt: now.toISOString(),
      },
      new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      100
    );

    getDb().run('DELETE FROM projects WHERE id = ?', [project.id]);

    const stored = getDb()
      .query('SELECT COUNT(*) AS count FROM widget_version_observations WHERE project_id = ?')
      .get(project.id) as { count: number };
    expect(stored.count).toBe(0);
  });
});

describe('usersRepo', () => {
  it('creates, updates, and deletes users', async () => {
    const user = await createUser('Admin@Example.com');
    expect(user.email).toBe('admin@example.com');

    const viewer = await usersRepo.create({
      email: 'viewer@example.com',
      name: 'Viewer',
      passwordHash: 'hash',
      role: 'viewer',
    });

    const allUsers = await usersRepo.findAll();
    expect(allUsers).toHaveLength(2);

    const admins = await usersRepo.findByRole('admin');
    expect(admins.some((entry) => entry.id === user.id)).toBe(true);

    const viewers = await usersRepo.findByRole('viewer');
    expect(viewers.some((entry) => entry.id === viewer.id)).toBe(true);

    const withPassword = await usersRepo.findByEmailWithPassword('admin@example.com');
    expect(withPassword?.passwordHash).toBe('hash');

    const updated = await usersRepo.update(user.id, {
      name: 'Admin',
      isActive: false,
      email: 'Updated@Example.com',
      avatarUrl: '',
      role: 'viewer',
    });
    expect(updated?.isActive).toBe(false);
    expect(updated?.email).toBe('updated@example.com');

    const passwordUpdated = await usersRepo.updatePassword(user.id, 'hash2');
    expect(passwordUpdated).toBe(true);

    await usersRepo.updateLastLogin(user.id);
    const reloaded = await usersRepo.findById(user.id);
    expect(reloaded?.lastLoginAt).toBeTruthy();

    const avatarUpdated = await usersRepo.updateAvatarUrl(user.id, null);
    expect(avatarUpdated?.avatarUrl).toBeUndefined();

    const exists = await usersRepo.emailExists('updated@example.com');
    expect(exists).toBe(true);

    const excluded = await usersRepo.emailExists('updated@example.com', user.id);
    expect(excluded).toBe(false);

    const oldEmailExists = await usersRepo.emailExists('admin@example.com');
    expect(oldEmailExists).toBe(false);

    const deleted = await usersRepo.delete(user.id);
    expect(deleted).toBe(true);
  });

  it('never issues or accepts an invitation for an account that was not invited', async () => {
    const user = await usersRepo.create({
      email: 'direct@example.com',
      passwordHash: 'original-hash',
      name: 'Direct',
      role: 'admin',
    });
    const expiresAt = new Date(Date.now() + 60_000).toISOString();

    const reissued = await usersRepo.updateInvitationToken(user.id, 'planted-token', expiresAt);
    expect(reissued).toBeNull();

    getDb().run('UPDATE users SET invitation_token = ? WHERE id = ?', ['planted-token', user.id]);
    const accepted = await usersRepo.acceptInvitation(user.id, 'planted-token', 'attacker-hash');
    expect(accepted).toBeNull();

    const withPassword = await usersRepo.findByEmailWithPassword('direct@example.com');
    expect(withPassword?.passwordHash).toBe('original-hash');
  });

  it('accepts an invitation only once for a given token', async () => {
    const token = 'invite-token-once';
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const invited = await usersRepo.createInvited({
      email: 'invitee@example.com',
      name: 'Invitee',
      role: 'editor',
      invitationToken: token,
      invitationTokenExpiresAt: expiresAt,
    });

    const first = await usersRepo.acceptInvitation(invited.id, token, 'hash-one', 'Winner');
    expect(first?.name).toBe('Winner');
    expect(first?.isActive).toBe(true);

    const second = await usersRepo.acceptInvitation(invited.id, token, 'hash-two', 'Loser');
    expect(second).toBeNull();

    const reloaded = await usersRepo.findById(invited.id);
    expect(reloaded?.name).toBe('Winner');

    const withPassword = await usersRepo.findByEmailWithPassword('invitee@example.com');
    expect(withPassword?.passwordHash).toBe('hash-one');
  });
});

describe('sessionsRepo', () => {
  it('manages sessions lifecycle', async () => {
    const user = await createUser('session@example.com');
    const expiresAt = new Date(Date.now() + 60_000).toISOString();

    const session = await sessionsRepo.create({
      userId: user.id,
      expiresAt,
      ipAddress: '127.0.0.1',
    });

    const valid = await sessionsRepo.findValidById(session.id);
    expect(valid).toBeTruthy();

    await sessionsRepo.updateActivity(session.id);

    const extended = await sessionsRepo.extend(
      session.id,
      new Date(Date.now() + 120_000).toISOString()
    );
    expect(extended).toBe(true);

    const byUser = await sessionsRepo.findByUserId(user.id);
    expect(byUser).toHaveLength(1);

    const deleted = await sessionsRepo.delete(session.id);
    expect(deleted).toBe(true);
  });

  it('deletes expired sessions', async () => {
    const user = await createUser('expired@example.com');
    const expiresAt = new Date(Date.now() - 60_000).toISOString();

    await sessionsRepo.create({ userId: user.id, expiresAt });

    const removed = await sessionsRepo.deleteExpired();
    expect(removed).toBe(1);
  });
});

describe('settingsRepo', () => {
  it('returns defaults when settings are missing', async () => {
    const settings = await settingsRepo.getAll();
    expect(settings.appName).toBe('BugPin');
    expect(settings.notifications.notifyOnNewReport).toBe(true);
    expect(settings.privacy).toEqual({ euPrivacyMode: false });
    expect(settings.uploadLimits).toEqual({
      maxImageUploadSizeMb: 10,
      maxVideoUploadSizeMb: 50,
      maxVideoUploadMbPerDay: 2048,
    });
    expect(settings.correspondenceLanguage).toBe('en');
  });

  it('ignores obsolete widget rows on settings reads and updates', async () => {
    await settingsRepo.set('widget_launcher_button', { buttonText: 'Old' });
    await settingsRepo.set('widget_invitations', { invitations: [] });
    const input = { retentionDays: 60, widgetLauncherButton: { buttonText: 'New' } };
    const settings = await settingsRepo.updateAll(input);
    expect(settings.retentionDays).toBe(60);
    expect(settings).not.toHaveProperty('widgetLauncherButton');
    expect(settings).not.toHaveProperty('widgetInvitations');
    expect(await settingsRepo.get('widget_launcher_button')).toEqual({ buttonText: 'Old' });
  });

  it('keeps custom email templates separate from general settings', async () => {
    const templates = { newReport: { en: { subject: 'Report', html: '<p>New report</p>' } } };
    const before = await settingsRepo.getAll();
    await settingsRepo.set('email_templates', templates);

    expect(await settingsRepo.getAll()).toEqual(before);
    await settingsRepo.updateNested('branding', { primaryColor: '#123456' });
    expect(await settingsRepo.get('email_templates')).toEqual(templates);
  });

  it('only parses malformed template JSON on explicit access', async () => {
    getDb().run("INSERT INTO settings (key, value) VALUES ('email_templates', '{')");

    expect((await settingsRepo.getAll()).appName).toBe('BugPin');
    const updated = await settingsRepo.updateNested('branding', { primaryColor: '#123456' });
    expect(updated.branding.primaryColor).toBe('#123456');
    await expect(settingsRepo.get('email_templates')).rejects.toThrow(SyntaxError);
  });

  it('updates and reads settings', async () => {
    await settingsRepo.set('app_name', 'BugPin');
    const appName = await settingsRepo.get<string>('app_name');
    expect(appName).toBe('BugPin');

    const updated = await settingsRepo.updateAll({ appUrl: 'https://example.com' });
    expect(updated.appUrl).toBe('https://example.com');

    const merged = await settingsRepo.updateNested('branding', { primaryColor: '#123456' });
    expect(merged.branding.primaryColor).toBe('#123456');
  });

  it('writes every key of updateAll in one transaction', async () => {
    await settingsRepo.updateAll({ appName: 'Before', retentionDays: 30 });
    const unserializable = {
      euPrivacyMode: true,
      toJSON: () => {
        throw new Error('cannot serialize');
      },
    };

    await expect(
      settingsRepo.updateAll({
        appName: 'After',
        retentionDays: 60,
        privacy: unserializable,
      })
    ).rejects.toThrow('cannot serialize');

    const settings = await settingsRepo.getAll();
    expect(settings.appName).toBe('Before');
    expect(settings.retentionDays).toBe(30);
  });

  it('merges updateNested into the stored value', async () => {
    await settingsRepo.updateNested('consoleButton', { lightButtonColor: '#111111' });
    const settings = await settingsRepo.updateNested('consoleButton', {
      darkButtonColor: '#222222',
    });
    expect(settings.consoleButton.lightButtonColor).toBe('#111111');
    expect(settings.consoleButton.darkButtonColor).toBe('#222222');
  });

  it('caps stored video limits independently of screenshot settings', async () => {
    await settingsRepo.set('screenshot', { maxImageUploadSizeMb: 3 });
    await settingsRepo.set('upload_limits', { maxVideoUploadSizeMb: 500 });
    expect((await settingsRepo.getAll()).uploadLimits).toEqual({
      maxImageUploadSizeMb: 10,
      maxVideoUploadSizeMb: 100,
      maxVideoUploadMbPerDay: 2048,
    });
    const project = await projectsRepo.create({
      name: 'Video limit',
      settings: { uploadLimits: { maxVideoUploadSizeMb: 500 } },
    });
    expect(project.settings.uploadLimits).toEqual({ maxVideoUploadSizeMb: 100 });
  });
});

describe('integrationsRepo', () => {
  it('creates and updates integrations', async () => {
    const project = await createProject('Integrations');

    const integration = await integrationsRepo.create({
      projectId: project.id,
      type: 'github',
      name: 'GitHub',
      config: { owner: 'org', repo: 'repo', accessToken: 'token' },
    });

    const byProject = await integrationsRepo.findByProjectId(project.id);
    expect(byProject).toHaveLength(1);

    const updated = await integrationsRepo.update(integration.id, { isActive: false });
    expect(updated?.isActive).toBe(false);

    await integrationsRepo.updateLastUsed(integration.id);
    const afterUse = await integrationsRepo.findById(integration.id);
    expect(afterUse?.usageCount).toBe(1);

    const count = await integrationsRepo.countByProject(project.id);
    expect(count).toBe(1);

    const deleted = await integrationsRepo.delete(integration.id);
    expect(deleted).toBe(true);
  });
});

describe('reportsRepo', () => {
  it('counts repeated manual channels within the selected projects', async () => {
    const first = await createProject('First');
    const second = await createProject('Second');
    for (const [projectId, channel] of [
      [first.id, 'phone'],
      [first.id, 'phone'],
      [first.id, 'email'],
      [second.id, 'phone'],
    ] as const) {
      await reportsRepo.create({
        projectId,
        title: 'Report',
        source: 'manual',
        metadata: { ...baseMetadata, manualContext: { channel } },
      });
    }

    expect(reportsRepo.getChannelUsageCounts().channels).toEqual({ phone: 3, email: 1 });
    expect(reportsRepo.getChannelUsageCounts({ projectId: first.id }).channels).toEqual({
      phone: 2,
      email: 1,
    });
    expect(reportsRepo.getChannelUsageCounts({ excludeProjectIds: [first.id] }).channels).toEqual({
      phone: 1,
    });
  });

  it('counts workflow usage across included projects and only counts feedback after promotion', async () => {
    const first = await createProject('First');
    const second = await createProject('Second');
    const custom = await createProject('Custom');
    const report = { title: 'Report', metadata: baseMetadata };
    for (const project of [first, second, custom]) {
      await reportsRepo.create({ ...report, projectId: project.id });
    }
    const feedback = await reportsRepo.create({
      ...report,
      projectId: first.id,
      originalDestination: 'feedback',
      priority: 'high',
    });
    const inherited = { excludeProjectIds: [custom.id] };
    const project = { projectId: first.id };
    expect(reportsRepo.getWorkflowUsageCounts().statuses).toEqual({ open: 3 });
    expect(reportsRepo.getWorkflowUsageCounts(inherited).statuses).toEqual({ open: 2 });
    expect(reportsRepo.getWorkflowUsageCounts(project).statuses).toEqual({ open: 1 });

    reportsRepo.promote(feedback.id, {
      promotedBy: 'editor',
      title: 'Promoted',
      status: 'in_progress',
      priority: 'high',
    });
    expect(reportsRepo.getWorkflowUsageCounts().statuses).toEqual({ open: 3, in_progress: 1 });
    expect(reportsRepo.getWorkflowUsageCounts(inherited).statuses).toEqual({
      open: 2,
      in_progress: 1,
    });
    expect(reportsRepo.getWorkflowUsageCounts(project).statuses).toEqual({
      open: 1,
      in_progress: 1,
    });
    expect(
      reportsRepo.getWorkflowUsageCounts({ excludeProjectIds: [first.id, second.id, custom.id] })
        .statuses
    ).toEqual({});
  });

  it('preserves the resolution time and resolver when saving an already resolved report', async () => {
    const project = await createProject('Resolution history');
    const resolver = await createUser('resolver@example.com');
    const editor = await createUser('editor@example.com');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'Resolved report',
      metadata: baseMetadata,
    });
    const resolvedAt = '2026-01-01T12:00:00.000Z';
    getDb().run('UPDATE reports SET status = ?, resolved_at = ?, resolved_by = ? WHERE id = ?', [
      'resolved',
      resolvedAt,
      resolver.id,
      report.id,
    ]);

    const saved = await reportsRepo.update(report.id, {
      status: 'resolved',
      resolvedBy: editor.id,
      title: 'Updated title',
    });
    expect(saved).toMatchObject({ title: 'Updated title', resolvedAt, resolvedBy: resolver.id });

    const reopened = await reportsRepo.update(report.id, { status: 'in_progress' });
    expect(reopened?.resolvedAt).toBeUndefined();
    expect(reopened?.resolvedBy).toBeUndefined();

    const resolved = await reportsRepo.update(report.id, {
      status: 'resolved',
      resolvedBy: editor.id,
    });
    expect(resolved?.resolvedAt).toBeTruthy();
    expect(resolved?.resolvedAt).not.toBe(resolvedAt);
    expect(resolved?.resolvedBy).toBe(editor.id);
  });

  it('preserves the closure time when saving an already closed report', async () => {
    const project = await createProject('Closure history');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'Closed report',
      metadata: baseMetadata,
    });
    const closedAt = '2026-01-01T12:00:00.000Z';
    getDb().run('UPDATE reports SET status = ?, closed_at = ? WHERE id = ?', [
      'closed',
      closedAt,
      report.id,
    ]);

    const saved = await reportsRepo.update(report.id, { status: 'closed', priority: 'high' });
    expect(saved).toMatchObject({ priority: 'high', closedAt });

    const reopened = await reportsRepo.update(report.id, { status: 'open' });
    expect(reopened?.closedAt).toBeUndefined();
    const closed = await reportsRepo.update(report.id, { status: 'closed' });
    expect(closed?.closedAt).toBeTruthy();
    expect(closed?.closedAt).not.toBe(closedAt);
  });

  it('creates, updates, and deletes reports', async () => {
    const project = await createProject('Reports');

    const user = await createUser('resolver@example.com');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'Login crash',
      description: 'Crash on login',
      priority: 'medium',
      metadata: baseMetadata,
    });

    const updated = await reportsRepo.update(report.id, {
      status: 'resolved',
      resolvedBy: user.id,
    });
    expect(updated?.resolvedAt).toBeTruthy();

    const reopened = await reportsRepo.update(report.id, { status: 'open' });
    expect(reopened?.resolvedAt).toBeUndefined();

    const closed = await reportsRepo.update(report.id, { status: 'closed' });
    expect(closed?.closedAt).toBeTruthy();

    const deleted = await reportsRepo.delete(report.id);
    expect(deleted).toBe(true);

    const projectAfter = await projectsRepo.findById(project.id);
    expect(projectAfter?.reportsCount).toBe(0);
  });

  it('filters and searches reports', async () => {
    const project = await createProject('Search');
    const first = await reportsRepo.create({
      projectId: project.id,
      title: 'Crash on login',
      description: 'Login crash',
      priority: 'high',
      metadata: baseMetadata,
    });
    await reportsRepo.create({
      projectId: project.id,
      title: 'UI glitch',
      description: 'Minor UI issue',
      priority: 'low',
      metadata: baseMetadata,
    });

    await reportsRepo.update(first.id, { status: 'in_progress' });

    const result = await reportsRepo.find({
      projectId: project.id,
      status: ['in_progress'],
      priority: ['high'],
      search: 'Crash',
    });

    expect(result.total).toBe(1);
    expect(result.data[0].title).toBe('Crash on login');
  });

  it('counts by status and reads the first page in intake order, including ID ties', async () => {
    const db = getDb();
    const project = await createProject();
    const input = { projectId: project.id, title: 'Report', metadata: baseMetadata };
    for (let id = 49; id >= 10; id--) {
      reportsRepo.insert(String(id), input, '2024-01-01T00:00:00.000Z');
    }
    for (const [filter, index] of [
      [{ status: ['open'] }, 'idx_reports_intake'],
      [{ statusCategory: 'open' }, 'idx_reports_intake'],
      [{ projectId: project.id, status: ['open'] }, 'idx_reports_project_intake'],
      [{ projectId: project.id, statusCategory: 'open' }, 'idx_reports_project_intake'],
    ] satisfies [ReportFilter, string][]) {
      const queries = spyOn(db, 'query');
      try {
        const first = await reportsRepo.find({ ...filter, limit: 2 });
        expect(first.total).toBe(40);
        expect(first.data.map((report) => report.id)).toEqual(['10', '11']);
        const plans = queries.mock.calls.map(([sql]) =>
          db
            .prepare<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`)
            .all()
            .map(({ detail }) => detail)
            .join('\n')
        );
        expect(plans).toHaveLength(2);
        expect(plans[0]).toContain('COVERING INDEX');
        expect(plans[1]).toContain(index);
      } finally {
        queries.mockRestore();
      }
    }
  });

  it('counts and pages categories using each project workflow, including empty categories', async () => {
    const project = await createProject();
    const other = await createProject('Other');
    const workflow = {
      ...DEFAULT_WORKFLOW_SETTINGS,
      statuses: DEFAULT_WORKFLOW_SETTINGS.statuses.map((status) =>
        status.id === 'open' ? status : { ...status, category: 'resolved' as const }
      ),
    };
    const scope = {
      fallback: DEFAULT_WORKFLOW_SETTINGS,
      byProject: new Map([[other.id, workflow]]),
    };
    const input = { title: 'Report', metadata: baseMetadata, status: 'in_progress' };
    for (let id = 10; id < 50; id++) {
      reportsRepo.insert(String(id), { ...input, projectId: project.id }, '2024-01-01');
      reportsRepo.insert('other-' + id, { ...input, projectId: other.id }, '2024-02-01');
    }
    reportsRepo.insert('reclassified', { ...input, projectId: other.id, status: 'closed' });

    const open = await reportsRepo.find({ statusCategory: 'open', limit: 2 }, undefined, scope);
    expect(open.total).toBe(40);
    expect(open.data.map((report) => report.id)).toEqual(['10', '11']);
    const closed = await reportsRepo.find(
      { projectId: other.id, statusCategory: 'closed' },
      undefined,
      scope
    );
    expect(closed).toEqual({ total: 0, data: [], nextCursor: null });
  });

  it('looks beyond recent reports when the first page is full but lacks a lookahead row', async () => {
    const project = await createProject();
    const input = { projectId: project.id, title: 'Report', metadata: baseMetadata };
    for (let id = 10; id < 50; id++) {
      reportsRepo.insert(String(id), input, '2024-01-01T00:00:00.000Z');
      reportsRepo.insert(
        'closed-' + id,
        { ...input, status: 'closed' },
        '2024-02-01T00:00:00.000Z'
      );
    }
    reportsRepo.insert('a', input, '2024-03-01T00:00:00.000Z');
    reportsRepo.insert('b', input, '2024-03-01T00:00:00.000Z');

    const filter = { projectId: project.id, status: ['open'], limit: 2 };
    const first = await reportsRepo.find(filter);
    expect(first.total).toBe(42);
    expect(first.data.map((report) => report.id)).toEqual(['a', 'b']);
    expect(first.nextCursor).toBeTruthy();
    const second = await reportsRepo.find({ ...filter, after: first.nextCursor ?? undefined });
    expect(second.data.map((report) => report.id)).toEqual(['10', '11']);
    const ascending = await reportsRepo.find({ ...filter, sortOrder: 'asc' });
    expect(ascending.data.map((report) => report.id)).toEqual(['10', '11']);
  });

  it('pages filtered reports by intake time and ID across feedback promotion', async () => {
    const project = await createProject();
    const other = await createProject('Other');
    const input = { projectId: project.id, title: 'Report', metadata: baseMetadata };
    const earlier = '2024-01-01T00:00:00.000Z';
    const later = '2024-02-01T00:00:00.000Z';
    reportsRepo.insert('feedback', { ...input, originalDestination: 'feedback' }, earlier);
    reportsRepo.insert(
      'pending',
      { ...input, originalDestination: 'feedback', priority: 'high' },
      earlier
    );
    reportsRepo.insert('b', input, later);
    reportsRepo.insert('a', input, later);
    reportsRepo.insert('closed', { ...input, status: 'closed' }, earlier);
    reportsRepo.insert('other', { ...input, projectId: other.id }, earlier);

    const filter = { projectId: project.id, status: ['open'], limit: 2 };
    expect((await reportsRepo.find(filter)).total).toBe(2);
    expect((await reportsRepo.find({ priority: ['high'] })).total).toBe(0);
    expect((await reportsRepo.find({ statusCategory: 'open' })).total).toBe(3);
    expect(
      reportsRepo.promote('feedback', {
        promotedBy: 'staff',
        status: 'open',
        priority: 'medium',
        title: 'Promoted',
      })
    ).toBe(true);

    const first = await reportsRepo.find(filter);
    expect(first.total).toBe(3);
    expect((await reportsRepo.find({ statusCategory: 'open' })).total).toBe(4);
    expect(first.data.map((report) => report.id)).toEqual(['feedback', 'a']);
    const second = await reportsRepo.find({ ...filter, after: first.nextCursor ?? undefined });
    expect(second.total).toBe(3);
    expect(second.data.map((report) => report.id)).toEqual(['b']);
    expect(second.nextCursor).toBeNull();
    const all = await reportsRepo.find({ status: ['open', 'closed'] });
    expect(all.total).toBe(5);
    expect(all.data.map((report) => report.id)).toEqual(['feedback', 'a', 'b', 'closed', 'other']);
  });

  it('sorts by workflow status, priority rank, title, and assignee', async () => {
    const project = await createProject('Sorting');
    const zoe = await usersRepo.create({
      email: 'zoe@example.com',
      name: 'Zoe',
      passwordHash: 'hash',
      role: 'admin',
    });
    const adam = await usersRepo.create({
      email: 'adam@example.com',
      name: 'adam',
      passwordHash: 'hash',
      role: 'admin',
    });
    const reports = [
      { title: 'beta', priority: 'medium', status: 'closed', assignedTo: zoe.id },
      { title: 'Alpha', priority: 'highest', status: 'open', assignedTo: undefined },
      { title: 'gamma', priority: 'low', status: 'in_progress', assignedTo: adam.id },
      { title: 'Delta', priority: 'high', status: 'resolved', assignedTo: undefined },
    ] as const;
    for (const report of reports) {
      const created = await reportsRepo.create({
        projectId: project.id,
        title: report.title,
        priority: report.priority,
        metadata: baseMetadata,
        assignedTo: report.assignedTo,
      });
      await reportsRepo.update(created.id, { status: report.status });
    }

    const titles = async (sortBy: ReportSortKey, sortOrder: 'asc' | 'desc') =>
      (await reportsRepo.find({ projectId: project.id, sortBy, sortOrder })).data.map(
        (report) => report.title
      );

    expect(await titles('status', 'asc')).toEqual(['Alpha', 'gamma', 'Delta', 'beta']);
    expect(await titles('priority', 'desc')).toEqual(['Alpha', 'Delta', 'beta', 'gamma']);
    expect(await titles('title', 'asc')).toEqual(['Alpha', 'beta', 'Delta', 'gamma']);
    expect((await titles('assignee', 'asc')).slice(0, 2)).toEqual(['gamma', 'beta']);
    expect((await titles('assignee', 'desc')).slice(0, 2)).toEqual(['beta', 'gamma']);
  });

  it('filters unassigned reports', async () => {
    const project = await createProject('Unassigned');
    const user = await createUser('assignee@example.com');
    await reportsRepo.create({
      projectId: project.id,
      title: 'Assigned issue',
      priority: 'medium',
      metadata: baseMetadata,
      assignedTo: user.id,
    });
    const unassigned = await reportsRepo.create({
      projectId: project.id,
      title: 'Unassigned issue',
      priority: 'medium',
      metadata: baseMetadata,
    });

    const result = await reportsRepo.find({
      projectId: project.id,
      assignedTo: UNASSIGNED_FILTER,
    });

    expect(result.total).toBe(1);
    expect(result.data[0].id).toBe(unassigned.id);
  });

  it('handles github sync fields', async () => {
    const project = await createProject('GitHub');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'Issue',
      priority: 'low',
      metadata: baseMetadata,
    });

    await reportsRepo.updateGitHubSyncStatus(report.id, {
      status: 'synced',
      issueNumber: 123,
      issueUrl: 'https://github.com/org/repo/issues/123',
    });

    const synced = await reportsRepo.findSyncedByProject(project.id);
    expect(synced).toHaveLength(1);

    const byIssue = await reportsRepo.findByGitHubIssueNumber(project.id, 123);
    expect(byIssue?.id).toBe(report.id);

    await reportsRepo.markPendingSync(report.id);
    const pending = await reportsRepo.findByGitHubSyncStatus('pending', project.id);
    expect(pending).toHaveLength(1);

    await reportsRepo.clearGitHubSyncStatus(report.id);
    expect(await reportsRepo.countUnsyncedByProject(project.id)).toBe(1);
    expect(await reportsRepo.findUnsyncedIdsByProject(project.id)).toEqual([report.id]);
  });

  it('counts only unsynced reports in the project and keeps their existing queue order', async () => {
    const project = await createProject('GitHub');
    const other = await createProject('Other');
    const db = getDb();
    db.run(
      `INSERT INTO reports (id, project_id, title, metadata, created_at, github_sync_status)
       VALUES ('z', ?1, 'First', json_object('diagnostic', printf('%065536d', 1)), '2026-01-01', NULL),
              ('b', ?1, 'Second', '{}', '2026-01-02', NULL),
              ('a', ?1, 'Tied', '{}', '2026-01-02', NULL),
              ('pending', ?1, 'Pending', '{}', '2026-01-02', 'pending'),
              ('error', ?1, 'Error', '{}', '2026-01-02', 'error'),
              ('synced', ?1, 'Synced', '{}', '2026-01-02', 'synced'),
              ('other', ?2, 'Other', '{}', '2026-01-02', NULL)`,
      [project.id, other.id]
    );

    const previousIds = db
      .query<{ id: string }, [string]>(
        'SELECT * FROM actionable_reports WHERE project_id = ? AND github_sync_status IS NULL'
      )
      .all(project.id)
      .map((row) => row.id);
    expect(await reportsRepo.countUnsyncedByProject(project.id)).toBe(3);
    expect(await reportsRepo.findUnsyncedIdsByProject(project.id)).toEqual(previousIds);
  });

  it('finds the first missing, unpromoted or other-project report in request order', async () => {
    const project = await createProject('Reports');
    const other = await createProject('Feedback');
    const data = { projectId: project.id, title: 'Issue', metadata: baseMetadata };
    reportsRepo.insert('report', data);
    reportsRepo.insert('other', { ...data, projectId: other.id });
    reportsRepo.insert('feedback', { ...data, originalDestination: 'feedback' });

    const check = (ids: string[]) => reportsRepo.firstReportOutsideProject(ids, project.id);
    expect(check(['report', 'missing', 'other'])).toEqual({ projectId: null });
    expect(check(['report', 'other', 'missing'])).toEqual({ projectId: other.id });
    expect(check(['feedback', 'other'])).toEqual({ projectId: null });

    reportsRepo.promote('feedback', {
      promotedBy: 'user',
      status: 'open',
      priority: 'medium',
      title: 'Promoted',
    });
    expect(check(['report', 'feedback'])).toBeNull();
  });

  it('rolls back every pending status when a batch report disappears', async () => {
    const project = await createProject('GitHub batch');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'Batch issue',
      priority: 'low',
      metadata: baseMetadata,
    });
    const before = await reportsRepo.findById(report.id);
    expect(() => reportsRepo.markPendingSyncBatch([report.id, 'missing'])).toThrow();
    expect(await reportsRepo.findById(report.id)).toEqual(before);
    reportsRepo.markPendingSyncBatch([report.id]);
    expect((await reportsRepo.findById(report.id))?.githubSyncStatus).toBe('pending');
  });

  it('combines status and priority counts across groups and projects', async () => {
    const first = await createProject('First');
    const second = await createProject('Second');
    for (const [projectId, status, priority] of [
      [first.id, 'triage', 'urgent'],
      [first.id, 'triage', 'urgent'],
      [first.id, 'triage', 'low'],
      [first.id, 'open', 'urgent'],
      [second.id, 'triage', 'urgent'],
    ]) {
      await reportsRepo.create({
        projectId,
        title: 'Issue',
        status,
        priority,
        metadata: baseMetadata,
      });
    }

    expect(await reportsRepo.getStats(first.id)).toEqual({
      total: 4,
      byStatus: { open: 1, in_progress: 0, resolved: 0, closed: 0, triage: 3 },
      byPriority: { lowest: 0, low: 1, medium: 0, high: 0, highest: 0, urgent: 3 },
    });
    expect(await reportsRepo.getStats()).toEqual({
      total: 5,
      byStatus: { open: 1, in_progress: 0, resolved: 0, closed: 0, triage: 4 },
      byPriority: { lowest: 0, low: 1, medium: 0, high: 0, highest: 0, urgent: 4 },
    });
  });

  it('counts feedback with a priority only after promotion', async () => {
    const project = await createProject('Feedback');
    const feedback = await reportsRepo.create({
      projectId: project.id,
      title: 'Suggestion',
      originalDestination: 'feedback',
      priority: 'high',
      metadata: baseMetadata,
    });
    expect(await reportsRepo.getStats()).toEqual({
      total: 0,
      byStatus: { open: 0, in_progress: 0, resolved: 0, closed: 0 },
      byPriority: { lowest: 0, low: 0, medium: 0, high: 0, highest: 0 },
    });

    reportsRepo.promote(feedback.id, {
      promotedBy: 'staff',
      title: 'Investigate',
      status: 'in_progress',
      priority: 'medium',
    });
    expect(await reportsRepo.getStats(project.id)).toEqual({
      total: 1,
      byStatus: { open: 0, in_progress: 1, resolved: 0, closed: 0 },
      byPriority: { lowest: 0, low: 0, medium: 1, high: 0, highest: 0 },
    });
  });

  it('returns stats and bulk updates', async () => {
    const project = await createProject('Stats');
    const first = await reportsRepo.create({
      projectId: project.id,
      title: 'One',
      priority: 'low',
      metadata: baseMetadata,
    });
    const second = await reportsRepo.create({
      projectId: project.id,
      title: 'Two',
      priority: 'low',
      metadata: baseMetadata,
    });

    const updatedCount = await reportsRepo.bulkUpdate([first.id, second.id], { status: 'closed' });
    expect(updatedCount).toBe(2);

    const stats = await reportsRepo.getStats(project.id);
    expect(stats.total).toBe(2);
    expect(stats.byStatus.closed).toBe(2);

    const count = await reportsRepo.countByProject(project.id);
    expect(count).toBe(2);

    const db = getDb();
    const oldDate = new Date(Date.now() - 86400_000 * 10).toISOString();
    db.run('UPDATE reports SET created_at = ? WHERE id = ?', [oldDate, first.id]);
    const oldIds = await reportsRepo.findIdsOlderThan(5);
    expect(oldIds).toContain(first.id);
  });
});

describe('filesRepo', () => {
  it('tracks file storage totals', async () => {
    const project = await createProject('Files');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'File report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    const file = await filesRepo.create({
      reportId: report.id,
      type: 'screenshot',
      filename: 'screen.png',
      path: '/tmp/screen.png',
      mimeType: 'image/png',
      sizeBytes: 100,
      width: 10,
      height: 10,
    });

    await filesRepo.create({
      reportId: report.id,
      type: 'attachment',
      filename: 'doc.pdf',
      path: 's3://bucket/doc.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 200,
    });

    const byReport = await filesRepo.findByReportId(report.id);
    expect(byReport).toHaveLength(2);

    const size = await filesRepo.getSizeByReportId(report.id);
    expect(size).toBe(300);

    const totals = await filesRepo.getTotalSize();
    expect(totals).toBe(300);

    const storageCounts = await filesRepo.countByStorageType();
    expect(storageCounts.s3).toBe(1);
    expect(storageCounts.local).toBe(1);

    const updated = await filesRepo.updatePath(file.id, '/tmp/renamed.png');
    expect(updated).toBe(true);

    const deleted = await filesRepo.deleteByReportId(report.id);
    expect(deleted).toBe(2);
  });

  it('sums recent video bytes for one project', async () => {
    const project = await createProject('Quota');
    const otherProject = await createProject('Other');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'Quota report',
      priority: 'medium',
      metadata: baseMetadata,
    });
    const otherReport = await reportsRepo.create({
      projectId: otherProject.id,
      title: 'Other report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    await filesRepo.create({
      reportId: report.id,
      type: 'video',
      filename: 'recent.mp4',
      path: '/tmp/recent.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 300,
    });
    const oldVideo = await filesRepo.create({
      reportId: report.id,
      type: 'video',
      filename: 'old.mp4',
      path: '/tmp/old.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 500,
    });
    await filesRepo.create({
      reportId: report.id,
      type: 'screenshot',
      filename: 'screen.png',
      path: '/tmp/screen.png',
      mimeType: 'image/png',
      sizeBytes: 700,
    });
    await filesRepo.create({
      reportId: otherReport.id,
      type: 'video',
      filename: 'other.mp4',
      path: '/tmp/other.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 900,
    });
    getDb().run('UPDATE files SET created_at = ? WHERE id = ?', [
      new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
      oldVideo.id,
    ]);

    const total = await filesRepo.getVideoSizeByProjectSince(
      project.id,
      new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    );

    expect(total).toBe(300);
  });
});

describe('webhooksRepo', () => {
  it('creates and updates webhooks', async () => {
    const project = await createProject('Webhooks');

    const webhook = await webhooksRepo.create({
      projectId: project.id,
      name: 'Hook',
      url: 'https://example.com/webhook',
      events: ['report.created'],
    });

    const secondary = await webhooksRepo.create({
      projectId: project.id,
      name: 'Hook 2',
      url: 'https://example.com/webhook2',
      events: ['report.updated', 'report.created'],
      secret: 'secret',
    });

    const all = await webhooksRepo.findAll();
    expect(all).toHaveLength(2);

    const byProject = await webhooksRepo.findByProjectId(project.id);
    expect(byProject).toHaveLength(2);

    const byEvent = await webhooksRepo.findActiveByEvent(project.id, 'report.created');
    expect(byEvent.length).toBeGreaterThan(0);

    const updated = await webhooksRepo.update(secondary.id, {
      isActive: false,
      secret: '',
      events: ['report.created'],
    });
    expect(updated?.isActive).toBe(false);

    const active = await webhooksRepo.findActiveByProjectId(project.id);
    expect(active).toHaveLength(1);

    await webhooksRepo.recordTrigger(webhook.id, 200, true);
    const reloaded = await webhooksRepo.findById(webhook.id);
    expect(reloaded?.failureCount).toBe(0);

    await webhooksRepo.recordTrigger(webhook.id, 500, false);
    const failed = await webhooksRepo.findById(webhook.id);
    expect(failed?.failureCount).toBe(1);

    const removed = await webhooksRepo.delete(webhook.id);
    expect(removed).toBe(true);

    const removedByProject = await webhooksRepo.deleteByProjectId(project.id);
    expect(removedByProject).toBe(1);
  });
});

describe('notificationPreferencesRepo', () => {
  const allOn: NotificationDefaultSettings = {
    emailEnabled: true,
    notifyOnNewReport: true,
    notifyOnStatusChange: true,
    notifyOnPriorityChange: true,
    notifyOnAssignment: true,
    notifyOnDeletion: true,
    notifyOnNewFeedback: false,
    notifyOnReporterReply: true,
  };

  it('creates and updates preferences with defaults', async () => {
    const project = await createProject('Notifications');
    const user = await createUser('notify@example.com');

    await projectNotificationDefaultsRepo.upsert(project.id, { defaultEmailEnabled: false });

    const created = await notificationPreferencesRepo.upsert(
      user.id,
      project.id,
      { notifyOnAssignment: false },
      allOn
    );
    expect(created.emailEnabled).toBe(false);

    const updated = await notificationPreferencesRepo.upsert(
      user.id,
      project.id,
      { emailEnabled: true },
      allOn
    );
    expect(updated.emailEnabled).toBe(true);

    const byUser = await notificationPreferencesRepo.findByUser(user.id);
    expect(byUser).toHaveLength(1);

    const enabled = await notificationPreferencesRepo.findByProjectWithEmailEnabled(
      project.id,
      allOn
    );
    expect(enabled).toHaveLength(1);

    const deleted = await notificationPreferencesRepo.delete(user.id, project.id);
    expect(deleted).toBe(true);
  });

  it('creates defaults when missing', async () => {
    const project = await createProject('Defaults');
    const user = await createUser('defaults@example.com');

    const prefs = await notificationPreferencesRepo.getOrCreate(user.id, project.id, allOn);
    expect(prefs.notifyOnNewReport).toBe(true);

    const removed = await projectNotificationDefaultsRepo.delete(project.id);
    expect(removed).toBe(false);
  });

  it('falls back to global defaults for users without preferences', async () => {
    const project = await createProject('Global defaults');
    await createUser('global@example.com');

    const recipients = await notificationPreferencesRepo.findByProjectWithEmailEnabled(project.id, {
      ...allOn,
      notifyOnStatusChange: false,
    });
    expect(recipients).toHaveLength(1);
    expect(recipients[0].notifyOnStatusChange).toBe(false);
    expect(recipients[0].notifyOnNewReport).toBe(true);
  });

  it('prefers project defaults over global defaults', async () => {
    const project = await createProject('Project defaults');
    await createUser('project-defaults@example.com');

    await projectNotificationDefaultsRepo.upsert(project.id, {
      defaultNotifyOnStatusChange: false,
    });
    const disabled = await notificationPreferencesRepo.findByProjectWithEmailEnabled(
      project.id,
      allOn
    );
    expect(disabled[0].notifyOnStatusChange).toBe(false);

    await projectNotificationDefaultsRepo.upsert(project.id, {
      defaultNotifyOnStatusChange: true,
    });
    const enabled = await notificationPreferencesRepo.findByProjectWithEmailEnabled(project.id, {
      ...allOn,
      notifyOnStatusChange: false,
    });
    expect(enabled[0].notifyOnStatusChange).toBe(true);
  });

  it('prefers user preferences over defaults', async () => {
    const project = await createProject('User preferences');
    const user = await createUser('user-preferences@example.com');
    const globalOff = { ...allOn, notifyOnStatusChange: false };

    await notificationPreferencesRepo.upsert(
      user.id,
      project.id,
      { notifyOnStatusChange: true },
      globalOff
    );
    const recipients = await notificationPreferencesRepo.findByProjectWithEmailEnabled(
      project.id,
      globalOff
    );
    expect(recipients).toHaveLength(1);
    expect(recipients[0].notifyOnStatusChange).toBe(true);
  });

  it('excludes users whose effective emailEnabled is false', async () => {
    const project = await createProject('Email disabled');
    await createUser('email-disabled@example.com');

    const recipients = await notificationPreferencesRepo.findByProjectWithEmailEnabled(project.id, {
      ...allOn,
      emailEnabled: false,
    });
    expect(recipients).toEqual([]);
  });

  it('creates preference rows from global defaults when no project defaults exist', async () => {
    const project = await createProject('Global row defaults');
    const user = await createUser('global-row@example.com');

    const prefs = await notificationPreferencesRepo.getOrCreate(user.id, project.id, {
      ...allOn,
      notifyOnStatusChange: false,
    });
    expect(prefs.notifyOnStatusChange).toBe(false);
  });
});

describe('reportHistoryRepo', () => {
  it('records and lists report history entries', async () => {
    const project = await createProject('History');
    const user = await createUser('history@example.com');
    const report = await reportsRepo.create({
      projectId: project.id,
      title: 'Tracked issue',
      priority: 'medium',
      metadata: baseMetadata,
    });

    await reportHistoryRepo.create({
      reportId: report.id,
      userId: user.id,
      action: 'created',
    });
    await reportHistoryRepo.create({
      reportId: report.id,
      userId: user.id,
      action: 'status_changed',
      oldValue: 'open',
      newValue: 'in_progress',
    });

    const entries = await reportHistoryRepo.findByReportId(report.id);
    expect(entries).toHaveLength(2);
    expect(entries.some((entry) => entry.action === 'created')).toBe(true);
    expect(
      entries.some((entry) => entry.action === 'status_changed' && entry.newValue === 'in_progress')
    ).toBe(true);
    expect(entries.find((entry) => entry.action === 'created')?.userName).toBe('User');
  });
});
