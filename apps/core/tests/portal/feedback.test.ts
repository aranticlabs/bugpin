import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { getDb } from '../../src/database/database';
import { prepareFeedbackDatabase } from './feedback-database';
import { reportsService } from '../../src/services/reports.service';
import { reportsRepo } from '../../src/database/repositories/reports.repo';
import { sessionsRepo } from '../../src/database/repositories/sessions.repo';
import { reportsRoutes } from '../../src/routes/api/reports';
import { feedbackReviewService } from '../../src/services/feedback-review.service';
import { reportMessagesService } from '../../src/services/report-messages.service';
import { reporterOwnershipService } from '../../src/services/reporter-ownership.service';
import { portalReportsService } from '../../src/services/portal-reports.service';
import { notificationsService } from '../../src/services/notifications.service';
import { githubSyncService } from '../../src/services/integrations/github-sync.service';
import { publishSubmission } from '../../src/services/submission-events.service';
import { createDefaultHooks } from '../../src/types/ee-plugin';
import { registerEEHooks, resetEEHooks } from '../../src/utils/ee-hooks';
import * as license from '../../src/utils/project-license';
import { Result } from '../../src/utils/result';
import { createPortalTestApp, openPortalDatabase, portalOrigin } from './helpers';

let close: () => void;
const owner = { kind: 'reporter', reporterId: 'owner' } as const;

beforeEach(async () => {
  close = await openPortalDatabase();
  await prepareFeedbackDatabase();
  const db = getDb();
  db.exec(`
    INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings) VALUES
      ('project','Project','hash','key','{"reporterPortal":{"enabled":true}}'),
      ('other','Other','hash2','key2','{"reporterPortal":{"enabled":true}}');
    INSERT INTO users (id, email, password_hash, name, role) VALUES
      ('editor','editor@example.com','hash','Editor','editor'),
      ('viewer','viewer@example.com','hash','Viewer','viewer');
    INSERT INTO reporters (id, email, display_name) VALUES
      ('owner','owner@example.com','Owner'), ('other','other@example.com','Other');
    INSERT INTO reports (id, project_id, title, metadata, reporter_id, original_description, original_destination, status, rating, reviewed_at) VALUES
      ('first','project','Summary','{}','owner','Original text','feedback',NULL,4,NULL),
      ('stars','project','One star','{}','owner',NULL,'feedback',NULL,1,'2026-01-01T00:00:00Z'),
      ('private','other','Private','{}','other','Private text','feedback',NULL,NULL,NULL),
      ('anonymous','project','Anonymous','{}',NULL,NULL,'feedback',NULL,NULL,NULL),
      ('regular','project','Regular','{}','owner',NULL,'reports','open',NULL,NULL);
  `);
  spyOn(notificationsService, 'notifyReporterActivity').mockResolvedValue(undefined);
  spyOn(notificationsService, 'notifyReporterMessage').mockResolvedValue(undefined);
});
afterEach(() => {
  resetEEHooks();
  mock.restore();
  close();
});

it('limits counts to accessible projects and validates the whole batch before review', async () => {
  spyOn(license, 'checkProjectLicense').mockImplementation((id) =>
    id === 'other' ? Result.fail('Locked', 'PROJECT_NOT_LICENSED') : Result.ok(undefined)
  );
  expect((await reportsService.getByIdWithFiles('private')).success).toBe(false);
  expect((await reportMessagesService.listByReport('private')).success).toBe(false);
  expect((await reportsService.getReportFiles('private')).success).toBe(false);
  const app = createPortalTestApp();
  app.route('/api/reports', reportsRoutes);
  const api = async (userId: string) => {
    const session = await sessionsRepo.create({ userId, expiresAt: '2099-01-01T00:00:00.000Z' });
    const headers = {
      Cookie: `session=${session.id}`,
      Origin: portalOrigin,
      'content-type': 'application/json',
    };
    return {
      count: (query = '') =>
        app.request(`${portalOrigin}/api/reports/feedback/count${query}`, { headers }),
      review: (ids: string[], reviewed = true) =>
        app.request(`${portalOrigin}/api/reports/feedback/review`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ids, reviewed }),
        }),
    };
  };
  const editor = await api('editor');
  const viewer = await api('viewer');
  expect(await (await viewer.count()).json()).toEqual({ success: true, count: 2 });
  expect((await viewer.count('?projectId=other')).status).toBe(403);
  expect((await viewer.review(['first'])).status).toBe(403);
  expect((await editor.review([])).status).toBe(400);
  expect((await editor.review(['first', 'private'])).status).toBe(404);
  expect((await editor.review(['first', 'regular'])).status).toBe(404);
  expect(await (await editor.review(['first', 'anonymous', 'first'])).json()).toEqual({
    success: true,
    changed: 2,
  });
  expect(await (await editor.review(['first'])).json()).toEqual({ success: true, changed: 0 });
  expect(await (await viewer.count()).json()).toEqual({ success: true, count: 0 });
  expect(
    getDb().query("SELECT reviewed_by, reviewed_at FROM reports WHERE id='first'").get()
  ).toEqual({ reviewed_by: 'editor', reviewed_at: expect.any(String) });
  expect((await editor.review(['first'], false)).status).toBe(200);
  expect(await (await viewer.count()).json()).toEqual({ success: true, count: 1 });
  expect(
    getDb()
      .query("SELECT user_id, action FROM report_history WHERE report_id='first' ORDER BY rowid")
      .all()
  ).toEqual([
    { user_id: 'editor', action: 'feedback_reviewed' },
    { user_id: 'editor', action: 'feedback_reopened' },
  ]);
});

it('allows ownership-scoped feedback and conversations without exposing review decisions', async () => {
  const page = Result.unwrap(portalReportsService.feedback('owner', { limit: 1 }));
  expect(page.nextCursor).toBeTruthy();
  const next = Result.unwrap(
    portalReportsService.feedback('owner', { limit: 1, cursor: page.nextCursor! })
  );
  const items = [...page.items, ...next.items];
  expect(items.map((item) => item.id).sort()).toEqual(['first', 'stars']);
  expect(items.find((item) => item.id === 'stars')).toMatchObject({
    rating: 1,
    promoted: false,
    message: null,
  });
  expect(JSON.stringify(items)).not.toContain('reviewed');
  expect(next.nextCursor).toBeNull();
  const list = Result.unwrap(await portalReportsService.list(owner, { limit: 25, sort: 'newest' }));
  expect('reports' in list && list.reports.map((item) => item.id)).toEqual(['regular']);
  const detail = Result.unwrap(await portalReportsService.detail('stars', owner));
  expect(detail).toMatchObject({ status: 'received', canReply: true });
  expect(Result.unwrap(feedbackReviewService.count('project'))).toBe(2);
  expect((await portalReportsService.detail('private', owner)).success).toBe(false);
  expect((await portalReportsService.detail('anonymous', owner)).success).toBe(false);
  expect(
    (await reportMessagesService.sendInvitation('anonymous', 'editor', 'staff@example.com', 'Join'))
      .success
  ).toBe(false);
  expect(reporterOwnershipService.set('anonymous', { reporterId: 'owner' }, 'editor').success).toBe(
    false
  );
  expect((await reportMessagesService.sendReporter('stars', 'other', 'Wrong owner')).success).toBe(
    false
  );
  expect((await reportMessagesService.send('stars', 'editor', 'Tell us more')).success).toBe(true);
  expect(Result.unwrap(feedbackReviewService.count('project'))).toBe(2);
  expect((await reportMessagesService.sendReporter('stars', 'owner', 'More context')).success).toBe(
    true
  );
  expect(Result.unwrap(feedbackReviewService.count('project'))).toBe(3);
  expect(
    Result.unwrap(await portalReportsService.detail('stars', owner))
      .messages.map((m) => m.body)
      .sort()
  ).toEqual(['More context', 'Tell us more']);
});

it('sends feedback events without invoking workflow integrations or report email', async () => {
  const feedback = mock(async () => {});
  const created = mock(async () => {});
  registerEEHooks({
    ...createDefaultHooks(),
    onFeedbackCreated: feedback,
    onReportCreated: created,
  });
  const email = spyOn(notificationsService, 'notifyNewFeedback').mockResolvedValue(undefined);
  const reportEmail = spyOn(notificationsService, 'notifyNewReport').mockResolvedValue(undefined);
  const sync = spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue(null);
  const stars = (await reportsRepo.findById('stars'))!;
  publishSubmission(stars, 'portal');
  expect(feedback).toHaveBeenCalledTimes(1);
  expect(email).toHaveBeenCalledTimes(1);
  expect(created).not.toHaveBeenCalled();
  expect(reportEmail).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
  expect(notificationsService.notifyReporterActivity).not.toHaveBeenCalled();
  feedbackReviewService.review(['stars'], false, 'editor');
  expect(email).toHaveBeenCalledTimes(1);
  expect(feedback).toHaveBeenCalledTimes(1);
});

it('combines channel, status and priority without matching other sources', async () => {
  const db = getDb();
  db.run(
    `UPDATE reports SET source='manual', metadata='{"manualContext":{"channel":"email"}}' WHERE id='regular'`
  );
  const query = { channel: 'email', status: ['open'], priority: ['medium'] };
  expect((await reportsRepo.find(query)).data.map((item) => item.id)).toEqual(['regular']);
  expect((await reportsRepo.find({ ...query, priority: ['low'] })).total).toBe(0);
  db.run("UPDATE reports SET source='widget' WHERE id='regular'");
  expect((await reportsRepo.find(query)).total).toBe(0);
});
