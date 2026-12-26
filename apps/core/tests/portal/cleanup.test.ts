import { afterEach, beforeEach, expect, it } from 'bun:test';
import { openPortalDatabase } from './helpers';
import { getDb } from '../../src/database/database';
import { reportersRepo } from '../../src/database/repositories/reporters.repo';
import { reporterSessionsRepo } from '../../src/database/repositories/reporter-sessions.repo';
import { reporterAuthTokensRepo } from '../../src/database/repositories/reporter-auth-tokens.repo';
import { projectsRepo } from '../../src/database/repositories/projects.repo';
import { reportsRepo } from '../../src/database/repositories/reports.repo';
import { settingsRepo } from '../../src/database/repositories/settings.repo';
import { reportersService } from '../../src/services/reporters.service';
import { reporterAuthService } from '../../src/services/reporter-auth.service';
import { cleanupService } from '../../src/services/cleanup.service';
import { hashToken } from '../../src/utils/secure-token';
import { Result } from '../../src/utils/result';

let close: () => void;
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

beforeEach(async () => {
  close = await openPortalDatabase();
  await settingsRepo.updateAll({ retentionDays: 30 });
});
afterEach(() => close());

function account(name: string, days: number, hasLogin = true) {
  const reporter = reportersRepo.resolve(`${name}@example.com`, name, ago(days));
  return hasLogin ? reportersRepo.recordLogin(reporter.id, ago(days)) : reporter;
}

it('cleans consumed/expired tokens after one day and revoked/expired sessions after seven days', async () => {
  const reporter = account('current', 1);
  const tokens = [
    'expired-old',
    'consumed-old',
    'expired-recent',
    'consumed-recent',
    'revoked-only',
  ].map((name) => ({
    name,
    ...Result.unwrap(reporterAuthService.mintLoginToken(`${name}@example.com`, 'request')),
  }));
  for (const token of tokens) {
    const column = token.name.startsWith('expired')
      ? 'expires_at'
      : token.name.startsWith('consumed')
        ? 'consumed_at'
        : 'revoked_at';
    getDb().run(`UPDATE reporter_auth_tokens SET ${column} = ? WHERE token_hash = ?`, [
      ago(token.name.endsWith('old') ? 25 / 24 : 23 / 24),
      hashToken(token.secret),
    ]);
  }
  for (const [name, column, age] of [
    ['expired-old', 'expires_at', 8],
    ['absolute-old', 'absolute_expires_at', 8],
    ['revoked-old', 'revoked_at', 8],
    ['expired-recent', 'expires_at', 6],
    ['revoked-recent', 'revoked_at', 6],
  ] as const) {
    reporterSessionsRepo.create({
      tokenHash: name,
      reporterId: reporter.id,
      now: ago(1),
      expiresAt: ago(-30),
      absoluteExpiresAt: ago(-90),
    });
    getDb().run(`UPDATE reporter_sessions SET ${column} = ? WHERE token_hash = ?`, [
      ago(age),
      name,
    ]);
  }
  const result = Result.unwrap(await reportersService.cleanup());
  expect(result).toEqual({ tokens: 2, sessions: 3, reporters: 0 });
  for (const token of tokens)
    expect(reporterAuthTokensRepo.findByHash(hashToken(token.secret)) === null).toBe(
      token.name.endsWith('old')
    );
  expect(
    getDb().query('SELECT token_hash FROM reporter_sessions ORDER BY token_hash').all()
  ).toEqual([{ token_hash: 'expired-recent' }, { token_hash: 'revoked-recent' }]);
});

it('removes only idle reporters with no owned or claimable reports and retains suppressions', async () => {
  const expired = account('expired', 31);
  const neverLoggedIn = account('never', 31, false);
  const recent = account('recent', 1);
  const owner = account('owner', 40);
  const claimable = account('claimable', 40);
  const project = await projectsRepo.create({ name: 'Disabled portal', settings: {} });
  const owned = await reportsRepo.create({
    projectId: project.id,
    title: 'Owned report',
    metadata: { timestamp: ago(0) },
  });
  getDb().run('UPDATE reports SET reporter_id = ? WHERE id = ?', [owner.id, owned.id]);
  await reportsRepo.create({
    projectId: project.id,
    title: 'Claimable report',
    metadata: { timestamp: ago(0) },
    claimableEmail: claimable.email,
  });
  getDb().run('INSERT INTO reporter_email_suppressions (email, source) VALUES (?, ?)', [
    expired.email,
    'unsubscribe',
  ]);
  const outstanding = Result.unwrap(
    reporterAuthService.mintLoginToken(expired.email, 'invitation')
  );
  const result = Result.unwrap(await reportersService.cleanup());
  expect(result.reporters).toBe(2);
  expect(reportersRepo.findById(expired.id)).toBeNull();
  expect(reportersRepo.findById(neverLoggedIn.id)).toBeNull();
  for (const kept of [recent, owner, claimable])
    expect(reportersRepo.findById(kept.id)).not.toBeNull();
  expect(
    reporterAuthTokensRepo.findByHash(hashToken(outstanding.secret))!.revokedAt
  ).not.toBeNull();
  expect(getDb().query('SELECT email FROM reporter_email_suppressions').all()).toEqual([
    { email: expired.email },
  ]);
  expect(
    Result.unwrap(
      reporterAuthService.exchange(
        Result.unwrap(reporterAuthService.mintLoginToken(expired.email, 'request')).secret
      )
    ).attachedReportCount
  ).toBe(0);
});

it('preserves idle suspended reporters until an admin unsuspends them', async () => {
  const reporter = account('suspended', 40);
  reportersRepo.setSuspension(reporter.id, ago(35), null, ago(35));
  const suspended = reportersRepo.findById(reporter.id)!;
  expect(Result.unwrap(await reportersService.cleanup()).reporters).toBe(0);
  expect(reportersRepo.findById(reporter.id)?.suspendedAt).toBe(suspended.suspendedAt);
  expect(reporterAuthService.mintLoginToken(reporter.email, 'request')).toMatchObject({
    success: false,
    code: 'REPORTER_SUSPENDED',
  });
  Result.unwrap(reportersService.unsuspend(reporter.id));
  const token = Result.unwrap(reporterAuthService.mintLoginToken(reporter.email, 'request'));
  expect(Result.unwrap(reporterAuthService.exchange(token.secret)).reporter.id).toBe(reporter.id);
});

it('keeps idle reporters when retention is zero while still cleaning old credentials', async () => {
  const reporter = account('idle', 100, false);
  await settingsRepo.updateAll({ retentionDays: 0 });
  const token = Result.unwrap(reporterAuthService.mintLoginToken(reporter.email, 'request'));
  getDb().run('UPDATE reporter_auth_tokens SET expires_at = ? WHERE token_hash = ?', [
    ago(2),
    hashToken(token.secret),
  ]);
  expect(Result.unwrap(await reportersService.cleanup())).toEqual({
    tokens: 1,
    sessions: 0,
    reporters: 0,
  });
  expect(reportersRepo.findById(reporter.id)).not.toBeNull();
});

it('anonymizes only messages from the deleted reporter and keeps the conversation intact', async () => {
  const reporter = account('idle', 40);
  const recent = account('recent', 1);
  const project = await projectsRepo.create({ name: 'Project' });
  const report = await reportsRepo.create({
    projectId: project.id,
    title: 'Unowned report',
    metadata: { timestamp: ago(0) },
  });
  getDb().run(
    `INSERT INTO report_messages (id, report_id, reporter_id, author_kind, author_name, body, hidden_at) VALUES
      ('detached', ?1, NULL, 'reporter', 'Former reporter', 'Old reply', NULL),
      ('hidden', ?1, ?2, 'reporter', 'Original', 'Hidden reply', '2026-01-01'),
      ('original', ?1, ?2, 'reporter', 'Original', 'Kept text', NULL),
      ('recent', ?1, ?3, 'reporter', 'Recent', 'Other reply', NULL),
      ('staff', ?1, NULL, 'staff', 'Staff', 'Staff reply', NULL)`,
    [report.id, reporter.id, recent.id]
  );
  expect(Result.unwrap(await reportersService.cleanup()).reporters).toBe(1);
  expect(
    getDb().query('SELECT reporter_id, author_name, body FROM report_messages ORDER BY id').all()
  ).toEqual([
    { reporter_id: null, author_name: 'Former reporter', body: 'Old reply' },
    { reporter_id: null, author_name: 'Deleted reporter', body: 'Hidden reply' },
    { reporter_id: null, author_name: 'Deleted reporter', body: 'Kept text' },
    { reporter_id: recent.id, author_name: 'Recent', body: 'Other reply' },
    { reporter_id: null, author_name: 'Staff', body: 'Staff reply' },
  ]);
  expect(getDb().query("SELECT hidden_at FROM report_messages WHERE id = 'hidden'").get()).toEqual({
    hidden_at: '2026-01-01',
  });
  expect(getDb().query('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('continues report retention by creation date even with recent activity and a conversation', async () => {
  const reporter = account('owner', 1);
  const project = await projectsRepo.create({ name: 'Project' });
  const report = await reportsRepo.create({
    projectId: project.id,
    title: 'Old report',
    metadata: { timestamp: ago(0) },
  });
  getDb().run('UPDATE reports SET created_at = ?, updated_at = ?, reporter_id = ? WHERE id = ?', [
    ago(31),
    ago(0),
    reporter.id,
    report.id,
  ]);
  getDb().run(
    "INSERT INTO report_messages (id, report_id, author_kind, author_name, body) VALUES ('recent', ?, 'staff', 'Staff', 'Recent conversation')",
    [report.id]
  );
  expect(await cleanupService.cleanupOldReports()).toEqual({ deleted: 1, errors: 0 });
  expect(await reportsRepo.findById(report.id)).toBeNull();
  expect(getDb().query('SELECT 1 FROM report_messages').get()).toBeNull();
  expect(reportersRepo.findById(reporter.id)).not.toBeNull();
});
