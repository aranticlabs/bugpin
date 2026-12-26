import { createDefaultHooks } from '../src/types/ee-plugin';
import { registerEEHooks, resetEEHooks } from '../src/utils/ee-hooks';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import * as fs from 'node:fs';
import { integrationsService } from '../src/services/integrations.service';
import { githubSyncService } from '../src/services/integrations/github-sync.service';
import { githubService } from '../src/services/integrations/github.service';
import { reportsService } from '../src/services/reports.service';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '../src/config';
import {
  closeDatabase,
  getDb,
  initDatabase,
  initSchema,
  runMigrations,
} from '../src/database/database';
import { reportHistoryService } from '../src/services/report-history.service';
import { reportHistoryRepo } from '../src/database/repositories/report-history.repo';
import { portalReportsRepo } from '../src/database/repositories/portal-reports.repo';
import { portalSubmissionsService } from '../src/services/portal-submissions.service';
import { reportMessagesRepo } from '../src/database/repositories/report-messages.repo';
import { filesRepo } from '../src/database/repositories/files.repo';
import { reportMessagesService } from '../src/services/report-messages.service';
import { notificationsService } from '../src/services/notifications.service';
import { settingsCacheService } from '../src/services/settings-cache.service';
import * as storage from '../src/storage/files';
import { logger } from '../src/utils/logger';
import type { MediaFile } from '../src/services/reports.service';

const originalConfig = { ...config };
const originalLogger = { ...logger };
const originalNotify = notificationsService.notifyReporterMessage;
const originalNotifyActivity = notificationsService.notifyReporterActivity;
let directory: string;
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64'
);
const image = (data: Buffer = png): MediaFile => ({
  data,
  filename: 'picture.png',
  mimeType: 'image/png',
});

beforeEach(async () => {
  closeDatabase();
  settingsCacheService.invalidate();
  directory = mkdtempSync(join(tmpdir(), 'bugpin-message-write-'));
  Object.assign(config, {
    dataDir: directory,
    dbPath: join(directory, 'bugpin.db'),
    screenshotsDir: join(directory, 'screenshots'),
    attachmentsDir: join(directory, 'attachments'),
    brandingDir: join(directory, 'branding'),
    avatarsDir: join(directory, 'avatars'),
  });
  logger.info = () => undefined;
  logger.warn = () => undefined;
  logger.error = () => undefined;
  await initDatabase();
  await initSchema();
  await runMigrations();
  getDb().exec(`
    INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings) VALUES ('project', 'Project', 'hash', 'prefix', '{"reporterPortal":{"enabled":true}}');
    INSERT INTO users (id, email, password_hash, name, role) VALUES ('staff', 'staff@example.com', 'hash', 'Staff', 'editor');
    INSERT INTO reporters (id, email, display_name) VALUES ('reporter', 'reporter@example.com', 'Reporter');
    INSERT INTO reporters (id, email, display_name) VALUES ('other', 'other@example.com', 'Other');
    INSERT INTO reports (id, project_id, title, description, original_description, metadata, reporter_id, reporter_email)
      VALUES ('report', 'project', 'Original title', 'Description', 'Original description', '{}', 'reporter', 'reporter@example.com');
    INSERT INTO reports (id, project_id, title, metadata) VALUES ('second', 'project', 'Another report', '{}');
  `);
  notificationsService.notifyReporterMessage = async () => undefined;
  notificationsService.notifyReporterActivity = async () => undefined;
});

afterEach(() => {
  resetEEHooks();
  notificationsService.notifyReporterMessage = originalNotify;
  notificationsService.notifyReporterActivity = originalNotifyActivity;
  settingsCacheService.invalidate();
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
  Object.assign(config, originalConfig);
  Object.assign(logger, originalLogger);
});

function counts() {
  return getDb()
    .query(
      'SELECT (SELECT COUNT(*) FROM report_messages) AS messages, (SELECT COUNT(*) FROM files) AS files'
    )
    .get();
}

function stagedFiles(): string[] {
  return readdirSync(config.screenshotsDir, { recursive: true })
    .filter((entry) => String(entry).endsWith('.png'))
    .map(String);
}

function projectSettings(settings: object): void {
  getDb().run('UPDATE projects SET settings = ? WHERE id = ?', [
    JSON.stringify(settings),
    'project',
  ]);
}

async function uploadLimit(mb: number): Promise<void> {
  const settings = await settingsCacheService.getAll();
  const limits = { ...settings.reporterPortalLimits, uploadMbPerReporterPerDay: mb };
  getDb().run("INSERT OR REPLACE INTO settings (key, value) VALUES ('reporter_portal_limits', ?)", [
    JSON.stringify(limits),
  ]);
  settingsCacheService.invalidate();
}

describe('message writes', () => {
  it('keeps a committed invitation and claimability when delivery fails', async () => {
    const notify = spyOn(notificationsService, 'notifyReporterMessage').mockRejectedValue(
      new Error('Delivery unavailable')
    );
    expect(
      await reportMessagesService.sendInvitation(
        'report',
        'staff',
        'Invitee@Example.com',
        'Join us'
      )
    ).toMatchObject({
      success: true,
      value: {
        reporterId: null,
        claimableEmail: 'invitee@example.com',
        correspondentEmail: 'invitee@example.com',
      },
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(
      getDb().query("SELECT reporter_id, claimable_email FROM reports WHERE id = 'report'").get()
    ).toEqual({ reporter_id: null, claimable_email: 'invitee@example.com' });
    expect(counts()).toEqual({ messages: 1, files: 0 });
    notify.mockRestore();
  });

  it('rolls ownership and the invitation back together when ownership history cannot be saved', async () => {
    const before = getDb()
      .query("SELECT reporter_id, claimable_email FROM reports WHERE id = 'report'")
      .get();
    getDb().exec(
      "CREATE TRIGGER reject_invitation_history BEFORE INSERT ON report_history WHEN NEW.action = 'claimable_set' BEGIN SELECT RAISE(ABORT, 'History unavailable'); END"
    );
    expect(
      await reportMessagesService.sendInvitation(
        'report',
        'staff',
        'invitee@example.com',
        'Join the conversation'
      )
    ).toMatchObject({ success: false, code: 'MESSAGE_WRITE_FAILED' });
    expect(
      getDb().query("SELECT reporter_id, claimable_email FROM reports WHERE id = 'report'").get()
    ).toEqual(before);
    expect(counts()).toEqual({ messages: 0, files: 0 });
    expect(getDb().query('SELECT * FROM report_history').all()).toEqual([]);
  });

  it('rejects invalid invitation input before storing ownership or a message', async () => {
    for (const [email, body, code] of [
      ['invalid', 'Hello', 'INVALID_EMAIL'],
      ['invitee@example.com', '   ', 'VALIDATION_ERROR'],
      ['invitee@example.com', 'x'.repeat(5001), 'VALIDATION_ERROR'],
    ]) {
      expect(
        await reportMessagesService.sendInvitation('report', 'staff', email, body)
      ).toMatchObject({ success: false, code });
    }
    expect(counts()).toEqual({ messages: 0, files: 0 });
    expect(
      getDb().query("SELECT reporter_id, claimable_email FROM reports WHERE id = 'report'").get()
    ).toEqual({ reporter_id: 'reporter', claimable_email: null });
  });

  it('does not describe an inactive project conversation as visible in the portal', async () => {
    expect(await reportMessagesService.portalContext('report')).toMatchObject({
      success: true,
      value: { visible: true },
    });
    getDb().run("UPDATE projects SET is_active = 0 WHERE id = 'project'");
    expect(await reportMessagesService.portalContext('report')).toMatchObject({
      success: true,
      value: { visible: false },
    });
  });

  it('preserves an expected ownership failure while rolling the message and staged files back', async () => {
    getDb().run(
      "UPDATE reports SET reporter_id = NULL, reporter_email = 'invalid' WHERE id = 'report'"
    );
    expect(
      await reportMessagesService.send('report', 'staff', 'Reply', false, [image()], true)
    ).toMatchObject({ success: false, code: 'INVALID_EMAIL' });
    expect(counts()).toEqual({ messages: 0, files: 0 });
    expect(stagedFiles()).toEqual([]);
    expect(getDb().query("SELECT claimable_email FROM reports WHERE id = 'report'").get()).toEqual({
      claimable_email: null,
    });
    expect(getDb().query('SELECT * FROM report_history').all()).toEqual([]);
  });
  it('requires confirmation before staging files or changing claimability', async () => {
    getDb().run("UPDATE reports SET reporter_id = NULL WHERE id = 'report'");
    expect(
      await reportMessagesService.send('report', 'staff', 'Reply', false, [image()])
    ).toMatchObject({ success: false, code: 'CONFIRMATION_REQUIRED' });
    expect(counts()).toEqual({ messages: 0, files: 0 });
    expect(stagedFiles()).toEqual([]);
    expect(getDb().query("SELECT claimable_email FROM reports WHERE id = 'report'").get()).toEqual({
      claimable_email: null,
    });
    expect(getDb().query('SELECT * FROM report_history').all()).toEqual([]);
    const confirmed = await reportMessagesService.send(
      'report',
      'staff',
      '',
      true,
      [image()],
      true
    );
    expect(confirmed.success).toBe(true);
    expect(counts()).toEqual({ messages: 1, files: 1 });
    expect(getDb().query("SELECT claimable_email FROM reports WHERE id = 'report'").get()).toEqual({
      claimable_email: 'reporter@example.com',
    });
    expect(getDb().query('SELECT action, user_id FROM report_history').all()).toEqual([
      { action: 'claimable_set', user_id: 'staff' },
    ]);
  });

  it('rolls confirmed claimability, history and message back when a file insert fails', async () => {
    getDb().run("UPDATE reports SET reporter_id = NULL WHERE id = 'report'");
    const failure = spyOn(filesRepo, 'insert').mockImplementation(() => {
      throw new Error('Insert failed');
    });
    try {
      expect(
        await reportMessagesService.send('report', 'staff', 'Reply', false, [image()], true)
      ).toMatchObject({ success: false, code: 'MESSAGE_WRITE_FAILED' });
      expect(counts()).toEqual({ messages: 0, files: 0 });
      expect(stagedFiles()).toEqual([]);
      expect(
        getDb().query("SELECT claimable_email FROM reports WHERE id = 'report'").get()
      ).toEqual({ claimable_email: null });
      expect(getDb().query('SELECT * FROM report_history').all()).toEqual([]);
    } finally {
      failure.mockRestore();
    }
  });

  it('saves text and media with a server-derived author snapshot', async () => {
    const notify = spyOn(notificationsService, 'notifyReporterMessage');
    try {
      const result = await reportMessagesService.send('report', 'staff', ' A reply ', true, [
        image(),
      ]);
      expect(result.success).toBe(true);
      if (!result.success) throw new Error(result.error);
      expect(result.value).toMatchObject({
        message: 'A reply',
        authorKind: 'staff',
        authorName: 'Staff',
        userId: 'staff',
      });
      expect(result.value.files).toHaveLength(1);
      expect(result.value.files[0]).toMatchObject({
        reportId: 'report',
        messageId: result.value.id,
        uploadedByReporterId: null,
      });
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'report' }),
        'A reply',
        'staff',
        true,
        result.value.files,
        result.value.id
      );
    } finally {
      notify.mockRestore();
    }
  });

  it('accepts file-only messages and five files', async () => {
    const result = await reportMessagesService.send(
      'report',
      'staff',
      '',
      false,
      Array.from({ length: 5 }, () => image())
    );
    expect(result.success).toBe(true);
    expect(counts()).toEqual({ messages: 1, files: 5 });
  });

  it('rejects six files before writing anything', async () => {
    const result = await reportMessagesService.send(
      'report',
      'staff',
      'Reply',
      false,
      Array.from({ length: 6 }, () => image())
    );
    expect(result).toMatchObject({ success: false, code: 'INVALID_FILE' });
    expect(counts()).toEqual({ messages: 0, files: 0 });
    expect(stagedFiles()).toEqual([]);
  });

  for (const body of ['', ' '.repeat(10), 'x'.repeat(5001)]) {
    it(`rejects invalid text of length ${body.length}`, async () => {
      expect(await reportMessagesService.send('report', 'staff', body)).toMatchObject({
        success: false,
        code: 'VALIDATION_ERROR',
      });
      expect(counts()).toEqual({ messages: 0, files: 0 });
    });
  }

  for (const file of [
    image(Buffer.from('invalid')),
    { data: Buffer.from('RIFF0000WAVE'), mimeType: 'image/webp', filename: 'picture.webp' },
    {
      data: Buffer.from('00000020667479706176696600000000617669666d6966316d6961664d413141', 'hex'),
      mimeType: 'video/mp4',
      filename: 'video.mp4',
    },
    { ...image(), mimeType: 'image/svg+xml' },
    { ...image(), mimeType: 'application/pdf' },
  ]) {
    it(`rejects invalid ${file.mimeType} content atomically`, async () => {
      expect(
        await reportMessagesService.send('report', 'staff', 'Reply', false, [image(), file])
      ).toMatchObject({ success: false, code: 'INVALID_FILE' });
      expect(counts()).toEqual({ messages: 0, files: 0 });
      expect(stagedFiles()).toEqual([]);
    });
  }

  it('uses project size limits', async () => {
    projectSettings({ uploadLimits: { maxImageUploadSizeMb: 0.00001 } });
    expect(
      await reportMessagesService.send('report', 'staff', 'Reply', false, [image()])
    ).toMatchObject({ success: false, code: 'INVALID_FILE' });
    expect(stagedFiles()).toEqual([]);
  });

  it('returns a controlled failure when the staff author is absent', async () => {
    getDb().run("DELETE FROM users WHERE id = 'staff'");
    expect(
      reportMessagesRepo.insert('report', { kind: 'staff', userId: 'staff' }, 'Reply')
    ).toBeNull();
    expect(await reportMessagesService.send('report', 'staff', 'Reply')).toMatchObject({
      success: false,
      code: 'UNAUTHORIZED',
    });
    expect(counts()).toEqual({ messages: 0, files: 0 });
  });

  it('rejects an author that disappears while files are being stored', async () => {
    const save = storage.saveFile;
    const staged = spyOn(storage, 'saveFile').mockImplementation(async (data) => {
      const result = await save(data);
      getDb().run("DELETE FROM users WHERE id = 'staff'");
      return result;
    });
    try {
      expect(
        await reportMessagesService.send('report', 'staff', 'Reply', false, [image()])
      ).toMatchObject({ success: false, code: 'UNAUTHORIZED' });
      expect(counts()).toEqual({ messages: 0, files: 0 });
      expect(stagedFiles()).toEqual([]);
    } finally {
      staged.mockRestore();
    }
  });

  it('handles the author disappearing immediately before INSERT', async () => {
    const insert = reportMessagesRepo.insert;
    const race = spyOn(reportMessagesRepo, 'insert').mockImplementation(
      (reportId, author, body) => {
        getDb().run("DELETE FROM users WHERE id = 'staff'");
        return insert.call(reportMessagesRepo, reportId, author, body);
      }
    );
    try {
      expect(
        await reportMessagesService.send('report', 'staff', 'Reply', false, [image()])
      ).toMatchObject({ success: false, code: 'UNAUTHORIZED' });
      expect(counts()).toEqual({ messages: 0, files: 0 });
      expect(stagedFiles()).toEqual([]);
    } finally {
      race.mockRestore();
    }
  });

  it('rolls back a failed activity update and records the next reply on its own report', async () => {
    const db = getDb();
    db.exec(`
      UPDATE reports SET reporter_id = 'other' WHERE id = 'second';
      CREATE TRIGGER reject_activity BEFORE UPDATE OF last_reporter_activity_at ON reports
      WHEN NEW.id = 'report' BEGIN SELECT RAISE(ABORT, 'Activity unavailable'); END;
    `);
    expect(await reportMessagesService.sendReporter('report', 'reporter', 'First')).toMatchObject({
      success: false,
      code: 'MESSAGE_WRITE_FAILED',
    });
    expect(counts()).toEqual({ messages: 0, files: 0 });

    const reply = await reportMessagesService.sendReporter('second', 'other', 'Next');
    if (!reply.success) throw new Error(reply.error);
    expect(db.query('SELECT id, last_reporter_activity_at FROM reports ORDER BY id').all()).toEqual(
      [
        { id: 'report', last_reporter_activity_at: null },
        { id: 'second', last_reporter_activity_at: reply.value.createdAt },
      ]
    );
  });

  it('rolls back the message and all file records if an insert fails', async () => {
    const insert = filesRepo.insert;
    let calls = 0;
    const failed = spyOn(filesRepo, 'insert').mockImplementation((data) => {
      if (++calls === 2) throw new Error('Storage record failed');
      return insert.call(filesRepo, data);
    });
    try {
      expect(
        await reportMessagesService.send('report', 'staff', 'Reply', false, [image(), image()])
      ).toMatchObject({ success: false, code: 'MESSAGE_WRITE_FAILED' });
      expect(counts()).toEqual({ messages: 0, files: 0 });
      expect(stagedFiles()).toEqual([]);
    } finally {
      failed.mockRestore();
    }
  });

  it('discards already staged files if later storage fails', async () => {
    const save = storage.saveFile;
    let calls = 0;
    const failed = spyOn(storage, 'saveFile').mockImplementation(async (data) => {
      if (++calls === 2) throw new Error('Storage failed');
      return save(data);
    });
    try {
      expect(
        await reportMessagesService.send('report', 'staff', 'Reply', false, [image(), image()])
      ).toMatchObject({ success: false, code: 'MESSAGE_WRITE_FAILED' });
      expect(counts()).toEqual({ messages: 0, files: 0 });
      expect(stagedFiles()).toEqual([]);
    } finally {
      failed.mockRestore();
    }
  });

  it('keeps the saved message when email delivery fails', async () => {
    notificationsService.notifyReporterMessage = async () => {
      throw new Error('SMTP unavailable');
    };
    expect((await reportMessagesService.send('report', 'staff', 'Reply')).success).toBe(true);
    expect(counts()).toEqual({ messages: 1, files: 0 });
  });

  it('rejects a mismatched report/message file association', async () => {
    const message = reportMessagesRepo.insert(
      'report',
      { kind: 'staff', userId: 'staff' },
      'Reply'
    );
    if (!message) throw new Error('Missing message');
    const file = {
      reportId: 'second',
      messageId: message.id,
      type: 'screenshot' as const,
      filename: 'x.png',
      path: '/x.png',
      mimeType: 'image/png',
      sizeBytes: 1,
    };
    expect(() => filesRepo.insert(file)).toThrow('Message does not belong to this report');
    await expect(filesRepo.create(file)).rejects.toThrow('Message does not belong to this report');
    expect(counts()).toEqual({ messages: 1, files: 0 });
  });
});

describe('reporter policy and quotas', () => {
  it('allows resolved replies without changing report content or status', async () => {
    getDb().run("UPDATE reports SET status = 'resolved' WHERE id = 'report'");
    expect(
      (await reportMessagesService.sendReporter('report', 'reporter', 'More details', [image()]))
        .success
    ).toBe(true);
    expect(
      getDb()
        .query(
          "SELECT status, title, original_description, priority, assigned_to, last_reporter_activity_at FROM reports WHERE id = 'report'"
        )
        .get()
    ).toMatchObject({
      status: 'resolved',
      title: 'Original title',
      original_description: 'Original description',
      priority: 'medium',
      assigned_to: null,
      last_reporter_activity_at: expect.any(String),
    });
    const files = await filesRepo.findByReportId('report');
    expect(files[0].uploadedByReporterId).toBe('reporter');
    expect(await filesRepo.findOriginalByReportId('report')).toEqual([]);
  });

  for (const settings of [
    { reporterNotifications: { messagingEnabled: false } },
    { notifyReporter: false },
  ]) {
    it('enforces messaging off for staff and reporters while retaining readable history', async () => {
      await reportMessagesService.send('report', 'staff', 'Before');
      projectSettings({ reporterPortal: { enabled: true }, ...settings });
      expect(await reportMessagesService.send('report', 'staff', 'After')).toMatchObject({
        success: false,
        code: 'MESSAGING_DISABLED',
      });
      expect(await reportMessagesService.sendReporter('report', 'reporter', 'After')).toMatchObject(
        { success: false, code: 'MESSAGING_DISABLED' }
      );
      expect((await reportMessagesService.listForReporter('report', 'reporter')).success).toBe(
        true
      );
      expect(counts()).toEqual({ messages: 1, files: 0 });
    });
  }

  it('denies other reporters and disabled projects', async () => {
    expect(await reportMessagesService.sendReporter('report', 'other', 'Reply')).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    projectSettings({ reporterPortal: { enabled: false } });
    expect(await reportMessagesService.sendReporter('report', 'reporter', 'Reply')).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(counts()).toEqual({ messages: 0, files: 0 });
  });

  it('rechecks closed status after files are staged', async () => {
    const save = storage.saveFile;
    const closed = spyOn(storage, 'saveFile').mockImplementation(async (data) => {
      const file = await save(data);
      getDb().run("UPDATE reports SET status = 'closed' WHERE id = 'report'");
      return file;
    });
    try {
      expect(
        await reportMessagesService.sendReporter('report', 'reporter', 'Reply', [image()])
      ).toMatchObject({ success: false, code: 'REPORT_CLOSED' });
      expect(counts()).toEqual({ messages: 0, files: 0 });
      expect(stagedFiles()).toEqual([]);
      expect(
        (await reportMessagesService.send('report', 'staff', 'Staff can still reply')).success
      ).toBe(true);
    } finally {
      closed.mockRestore();
    }
  });

  it('enforces the daily cap atomically across concurrent uploads', async () => {
    await uploadLimit(1);
    const large = image(Buffer.concat([png, Buffer.alloc(600 * 1024)]));
    const results = await Promise.all([
      reportMessagesService.sendReporter('report', 'reporter', 'First', [large]),
      reportMessagesService.sendReporter('report', 'reporter', 'Second', [large]),
    ]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.find((result) => !result.success)).toMatchObject({
      code: 'UPLOAD_QUOTA_EXCEEDED',
    });
    expect(counts()).toEqual({ messages: 1, files: 1 });
    expect(stagedFiles()).toHaveLength(1);
  });

  it('counts original uploads by their uploader across projects and exempts staff', async () => {
    await uploadLimit(1);
    getDb().exec(
      "INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('elsewhere', 'Other project', 'other-hash', 'other-prefix'); UPDATE reports SET project_id = 'elsewhere' WHERE id = 'second';"
    );
    await filesRepo.create({
      reportId: 'second',
      uploadedByReporterId: 'reporter',
      type: 'screenshot',
      filename: 'original.png',
      path: '/original.png',
      mimeType: 'image/png',
      sizeBytes: 1024 * 1024,
    });
    expect(
      await reportMessagesService.sendReporter('report', 'reporter', 'Reply', [image()])
    ).toMatchObject({ success: false, code: 'UPLOAD_QUOTA_EXCEEDED' });
    expect(
      (await reportMessagesService.send('report', 'staff', 'Staff reply', false, [image()])).success
    ).toBe(true);
  });

  it('honors the project video budget with SQLite-formatted timestamps', async () => {
    projectSettings({
      reporterPortal: { enabled: true },
      uploadLimits: { maxVideoUploadMbPerDay: 1 },
    });
    await filesRepo.create({
      reportId: 'second',
      type: 'video',
      filename: 'old.mp4',
      path: '/old.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1024 * 1024,
    });
    getDb().exec("UPDATE files SET created_at = datetime('now')");
    const video = {
      data: Buffer.from('00000010667479706d70343200000000', 'hex'),
      mimeType: 'video/mp4',
      filename: 'video.mp4',
    };
    expect(
      await reportMessagesService.sendReporter('report', 'reporter', 'Reply', [video])
    ).toMatchObject({ success: false, code: 'VIDEO_QUOTA_EXCEEDED' });
    expect(
      await reportMessagesService.send('report', 'staff', 'Video reply', false, [video])
    ).toMatchObject({ success: true });
    expect(counts()).toEqual({ messages: 1, files: 2 });
  });
});

describe('message reads and moderation', () => {
  it('loads attachments with one batch lookup for the entire thread', async () => {
    for (let i = 0; i < 4; i++)
      await reportMessagesService.send('report', 'staff', `Reply ${i}`, false, [image()]);
    const single = spyOn(filesRepo, 'findByMessageId');
    const batch = spyOn(filesRepo, 'findByReportMessages');
    try {
      const result = await reportMessagesService.listByReport('report');
      expect(result.success).toBe(true);
      if (!result.success) throw new Error(result.error);
      expect(result.value).toHaveLength(4);
      expect(result.value.every((message) => message.files.length === 1)).toBe(true);
      expect(single).not.toHaveBeenCalled();
      expect(batch).toHaveBeenCalledTimes(1);
    } finally {
      single.mockRestore();
      batch.mockRestore();
    }
  });

  it('hides and unhides messages and attachments for reporters with audited idempotent actions', async () => {
    const sent = await reportMessagesService.send('report', 'staff', 'Reply', false, [image()]);
    if (!sent.success) throw new Error(sent.error);
    expect(
      (await reportMessagesService.setHidden('report', sent.value.id, 'staff', true)).success
    ).toBe(true);
    await reportMessagesService.setHidden('report', sent.value.id, 'staff', true);
    expect(await reportMessagesService.listForReporter('report', 'reporter')).toEqual({
      success: true,
      value: [],
    });
    const staff = await reportMessagesService.listByReport('report');
    if (!staff.success) throw new Error(staff.error);
    expect(staff.value[0].hiddenAt).not.toBeNull();
    expect(staff.value[0].files).toHaveLength(1);
    expect(
      (await reportMessagesService.setHidden('report', sent.value.id, 'staff', false)).success
    ).toBe(true);
    expect(await reportMessagesService.listForReporter('report', 'reporter')).toMatchObject({
      success: true,
      value: [{ body: 'Reply', files: [{ id: sent.value.files[0].id }] }],
    });
    expect(
      getDb().query('SELECT action, new_value FROM report_history ORDER BY rowid').all()
    ).toEqual([
      { action: 'message_hidden', new_value: sent.value.id },
      { action: 'message_unhidden', new_value: sent.value.id },
    ]);
    expect(
      await reportMessagesService.setHidden('second', sent.value.id, 'staff', true)
    ).toMatchObject({ success: false, code: 'NOT_FOUND' });
  });

  it('rolls back visibility changes if history cannot be recorded', async () => {
    const sent = await reportMessagesService.send('report', 'staff', 'Reply');
    if (!sent.success) throw new Error(sent.error);
    getDb().exec(
      "CREATE TRIGGER reject_history BEFORE INSERT ON report_history BEGIN SELECT RAISE(ABORT, 'History unavailable'); END;"
    );
    expect(
      await reportMessagesService.setHidden('report', sent.value.id, 'staff', true)
    ).toMatchObject({ success: false, code: 'MESSAGE_WRITE_FAILED' });
    expect(reportMessagesRepo.findById('report', sent.value.id)?.hiddenAt).toBeNull();
  });
});

it('removes partial local writes when storage fails', async () => {
  const write = fs.writeFileSync;
  const failed = spyOn(fs, 'writeFileSync').mockImplementation(
    (...args: Parameters<typeof fs.writeFileSync>) => {
      write(...args);
      throw new Error('Disk full');
    }
  );
  try {
    expect(
      await reportMessagesService.send('report', 'staff', 'Reply', false, [image()])
    ).toMatchObject({ success: false, code: 'MESSAGE_WRITE_FAILED' });
    expect(stagedFiles()).toEqual([]);
    expect(counts()).toEqual({ messages: 0, files: 0 });
  } finally {
    failed.mockRestore();
  }
});

it('keeps chat files out of staff originals and both forwarding paths while cleanup can still find them', async () => {
  const message = await reportMessagesService.send('report', 'staff', 'Reply', false, [image()]);
  if (!message.success) throw new Error(message.error);
  const original = await filesRepo.create({
    reportId: 'report',
    type: 'screenshot',
    filename: 'original.png',
    path: '/original.png',
    mimeType: 'image/png',
    sizeBytes: 10,
  });
  expect(await reportsService.getReportFiles('report')).toEqual({
    success: true,
    value: [original],
  });
  const detail = await reportsService.getByIdWithFiles('report');
  if (!detail.success) throw new Error(detail.error);
  expect(detail.value.files).toEqual([original]);
  expect(await filesRepo.findByReportId('report')).toHaveLength(2);
  getDb().run(
    "INSERT INTO integrations (id, project_id, type, name, config) VALUES ('integration', 'project', 'github', 'GitHub', ?)",
    [JSON.stringify({ owner: 'org', repo: 'repo', accessToken: 'test' })]
  );
  const create = spyOn(githubService, 'createIssue').mockResolvedValue({
    success: true,
    issueNumber: 1,
    issueUrl: 'https://github.com/org/repo/issues/1',
  });
  const update = spyOn(githubService, 'updateIssue').mockResolvedValue({
    success: true,
    issueNumber: 1,
    issueUrl: 'https://github.com/org/repo/issues/1',
  });
  try {
    expect((await integrationsService.forwardReport('report', 'integration')).success).toBe(true);
    expect((await githubSyncService.syncReport('report', 'integration')).success).toBe(true);
    getDb().run("UPDATE reports SET github_issue_number = 1 WHERE id = 'report'");
    expect((await githubSyncService.syncReport('report', 'integration')).success).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    for (const call of create.mock.calls) expect(call[0].files).toEqual([original]);
    expect(update.mock.calls[0][1].files).toEqual([original]);
  } finally {
    create.mockRestore();
    update.mockRestore();
  }
});

it('ignores uploader usage older than the rolling 24-hour window', async () => {
  await uploadLimit(1);
  await filesRepo.create({
    reportId: 'second',
    uploadedByReporterId: 'reporter',
    type: 'screenshot',
    filename: 'old.png',
    path: '/old.png',
    mimeType: 'image/png',
    sizeBytes: 2 * 1024 * 1024,
  });
  getDb().exec("UPDATE files SET created_at = datetime('now', '-25 hours')");
  expect(
    (await reportMessagesService.sendReporter('report', 'reporter', 'Reply', [image()])).success
  ).toBe(true);
});

it('orders mixed SQLite and ISO message timestamps chronologically', async () => {
  getDb()
    .exec(`INSERT INTO report_messages (id, report_id, author_kind, user_id, author_name, body, created_at) VALUES
    ('first', 'report', 'staff', 'staff', 'Staff', 'Earlier', '2026-01-01T08:00:00.000Z'),
    ('second', 'report', 'staff', 'staff', 'Staff', 'Later', '2026-01-01 12:00:00');`);
  expect((await reportMessagesRepo.findByReportId('report')).map((message) => message.id)).toEqual([
    'first',
    'second',
  ]);
});

it('inherits the global messaging switch and permits an explicit project override', async () => {
  getDb().run("INSERT OR REPLACE INTO settings (key, value) VALUES ('reporter_notifications', ?)", [
    JSON.stringify({ messagingEnabled: false }),
  ]);
  settingsCacheService.invalidate();
  expect(await reportMessagesService.send('report', 'staff', 'Reply')).toMatchObject({
    success: false,
    code: 'MESSAGING_DISABLED',
  });
  projectSettings({
    reporterPortal: { enabled: true },
    reporterNotifications: { messagingEnabled: true, emailEnabled: false },
  });
  expect((await reportMessagesService.send('report', 'staff', 'Reply')).success).toBe(true);
});

it('materializes and stages five multipart files sequentially', async () => {
  const bytes = Buffer.alloc(4 * 1024 * 1024);
  png.copy(bytes);
  const uploads = Array.from(
    { length: 5 },
    (_, index) => new File([bytes], `${index}.png`, { type: 'image/png' })
  );
  let read = 0;
  let saved = 0;
  for (const [index, file] of uploads.entries()) {
    const arrayBuffer = file.arrayBuffer.bind(file);
    file.arrayBuffer = async () => {
      expect(saved).toBe(index);
      read++;
      return arrayBuffer();
    };
  }
  const save = storage.saveFile;
  const sequential = spyOn(storage, 'saveFile').mockImplementation(async (data) => {
    expect(read).toBe(saved + 1);
    const result = await save(data);
    saved++;
    return result;
  });
  try {
    const result = await reportMessagesService.send('report', 'staff', 'Reply', false, uploads);
    expect(result.success).toBe(true);
    expect(read).toBe(5);
    expect(saved).toBe(5);
    expect(counts()).toEqual({ messages: 1, files: 5 });
  } finally {
    sequential.mockRestore();
  }
});

it('cleans up staged files if a later multipart file cannot be read', async () => {
  const first = new File([png], 'first.png', { type: 'image/png' });
  const second = new File([png], 'second.png', { type: 'image/png' });
  second.arrayBuffer = async () => {
    throw new Error('Read failed');
  };
  expect(
    await reportMessagesService.send('report', 'staff', 'Reply', false, [first, second])
  ).toMatchObject({ success: false, code: 'INVALID_FILE' });
  expect(counts()).toEqual({ messages: 0, files: 0 });
  expect(stagedFiles()).toEqual([]);
});

it('allows inactive-project staff replies and moderation while denying reporter access', async () => {
  getDb().run("UPDATE projects SET is_active = 0 WHERE id = 'project'");
  expect((await reportMessagesService.uploadBodyLimit('report')).success).toBe(true);
  const sent = await reportMessagesService.send('report', 'staff', 'Reply');
  if (!sent.success) throw new Error(sent.error);
  expect((await reportMessagesService.listByReport('report')).success).toBe(true);
  expect(
    (await reportMessagesService.setHidden('report', sent.value.id, 'staff', true)).success
  ).toBe(true);
  expect(
    (await reportMessagesService.setHidden('report', sent.value.id, 'staff', false)).success
  ).toBe(true);
  expect(await reportMessagesService.sendReporter('report', 'reporter', 'Reply')).toMatchObject({
    success: false,
    code: 'NOT_FOUND',
  });
  expect(await reportMessagesService.listForReporter('report', 'reporter')).toMatchObject({
    success: false,
    code: 'NOT_FOUND',
  });
});

it('emits metadata-only file webhooks after commit and emits no events for rolled-back writes', async () => {
  const hooks = createDefaultHooks();
  const messageCreated = spyOn(hooks, 'onReportMessageCreated').mockImplementation(async () => {
    expect(counts()).toEqual({ messages: 1, files: 1 });
    throw new Error('Delivery unavailable');
  });
  const ownerChanged = spyOn(hooks, 'onReportOwnerChanged');
  registerEEHooks(hooks);
  getDb().run("UPDATE reports SET reporter_id = NULL WHERE id = 'report'");
  const saved = await reportMessagesService.send('report', 'staff', '', false, [image()], true);
  expect(saved.success).toBe(true);
  if (!saved.success) return;
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(messageCreated).toHaveBeenCalledWith({
    reportId: 'report',
    projectId: 'project',
    messageId: saved.value.id,
    authorKind: 'staff',
    body: '',
    createdAt: saved.value.createdAt,
    files: saved.value.files.map(({ id, type, mimeType, sizeBytes }) => ({
      id,
      type,
      mimeType,
      sizeBytes,
    })),
  });
  expect(ownerChanged).toHaveBeenCalledTimes(1);
  messageCreated.mockClear();
  ownerChanged.mockClear();
  getDb().run(
    "UPDATE reports SET claimable_email = NULL, reporter_email = 'invalid' WHERE id = 'report'"
  );
  expect(
    (await reportMessagesService.send('report', 'staff', 'Reply', false, [image()], true)).success
  ).toBe(false);
  expect(messageCreated).not.toHaveBeenCalled();
  expect(ownerChanged).not.toHaveBeenCalled();
});

it('accepts text-only replies when earlier uploads exceed the daily quota', async () => {
  const usage = spyOn(filesRepo, 'getSizeByReporterSince').mockReturnValue(Number.MAX_SAFE_INTEGER);
  try {
    expect(
      (await reportMessagesService.sendReporter('report', 'reporter', 'Text only')).success
    ).toBe(true);
    expect(usage).not.toHaveBeenCalled();
  } finally {
    usage.mockRestore();
  }
});

it('returns effective messaging and upload settings with the staff conversation', async () => {
  projectSettings({
    reporterPortal: { enabled: true },
    notifyReporter: false,
    uploadLimits: { maxImageUploadSizeMb: 3, maxVideoUploadSizeMb: 4 },
  });
  expect(await reportMessagesService.portalContext('report')).toMatchObject({
    success: true,
    value: {
      portalEnabled: true,
      projectActive: true,
      messagingEnabled: false,
      maxImageMb: 3,
      maxVideoMb: 4,
    },
  });
});

it('rejects both authors during deletion and discards a file staged before deletion began', async () => {
  const staged = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const save = storage.saveFile;
  const upload = spyOn(storage, 'saveFile').mockImplementation(async (options) => {
    const file = await save(options);
    staged.resolve();
    await resume.promise;
    return file;
  });
  try {
    const pending = reportMessagesService.sendReporter('report', 'reporter', '', [image()]);
    await staged.promise;
    await storage.withReportDeletionFence('report', async () => {
      resume.resolve();
      expect(await pending).toMatchObject({ code: 'NOT_FOUND' });
      expect(
        await reportMessagesService.send('report', 'staff', '', undefined, [image()])
      ).toMatchObject({ code: 'NOT_FOUND' });
      expect(
        await reportMessagesService.sendReporter('report', 'reporter', '', [image()])
      ).toMatchObject({ code: 'NOT_FOUND' });
      expect(upload).toHaveBeenCalledTimes(1);
    });
    expect(counts()).toEqual({ messages: 0, files: 0 });
    expect(stagedFiles()).toEqual([]);
  } finally {
    resume.resolve();
    upload.mockRestore();
  }
});

it('rejects submission uploads before quota checks when no project allows new reports', async () => {
  projectSettings({ reporterPortal: { enabled: true, allowNewReports: false } });
  const usage = spyOn(filesRepo, 'getSizeByReporterSince');
  try {
    expect(await portalSubmissionsService.uploadBodyLimit('reporter')).toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(usage).not.toHaveBeenCalled();
  } finally {
    usage.mockRestore();
  }
});

it('records a portal submission as seen in its creation transaction', async () => {
  projectSettings({ reporterPortal: { enabled: true, allowNewReports: true } });
  const seen = spyOn(portalReportsRepo, 'markSeen').mockImplementation(() => {
    throw new Error('Unexpected write');
  });
  try {
    const result = await portalSubmissionsService.create('reporter', {
      projectId: 'project',
      title: 'New report',
    });
    if (!result.success) throw new Error(result.error);
    expect(
      getDb().query('SELECT owner_seen_at FROM reports WHERE id = ?').get(result.value.id)
    ).toEqual({ owner_seen_at: result.value.createdAt });
    expect(seen).not.toHaveBeenCalled();
  } finally {
    seen.mockRestore();
  }
});

it('displays the reporter name and email in ownership history, falling back to the email alone', async () => {
  getDb().run("UPDATE reporters SET display_name = '' WHERE id = 'other'");
  reportHistoryRepo.insert({
    reportId: 'report',
    action: 'owner_assigned',
    oldValue: 'other',
    newValue: 'reporter',
  });
  reportHistoryRepo.insert({ reportId: 'report', action: 'owner_removed', oldValue: 'reporter' });
  const history = await reportHistoryService.listByReport('report');
  if (!history.success) throw new Error(history.error);
  expect(history.value.find((entry) => entry.action === 'owner_assigned')).toMatchObject({
    oldDisplay: 'other@example.com',
    newDisplay: 'Reporter (reporter@example.com)',
  });
  expect(history.value.find((entry) => entry.action === 'owner_removed')?.oldDisplay).toBe(
    'Reporter (reporter@example.com)'
  );
});

it('allows feedback correspondence while withholding workflow webhooks until promotion', async () => {
  getDb()
    .run(`INSERT INTO reports (id, project_id, title, metadata, status, priority, original_destination, reporter_email)
    VALUES ('feedback', 'project', 'Feedback', '{}', NULL, NULL, 'feedback', 'reporter@example.com')`);
  const hooks = createDefaultHooks();
  const messages = spyOn(hooks, 'onReportMessageCreated');
  const owners = spyOn(hooks, 'onReportOwnerChanged');
  registerEEHooks(hooks);
  const result = await reportMessagesService.sendInvitation(
    'feedback',
    'staff',
    'reporter@example.com',
    'Tell us more'
  );
  expect(result.success).toBe(true);
  expect(counts()).toMatchObject({ messages: 1 });
  expect(messages).not.toHaveBeenCalled();
  expect(owners).not.toHaveBeenCalled();
});
