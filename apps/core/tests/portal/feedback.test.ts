import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { categoriesRepo } from '../../src/database/repositories/categories.repo';
import { withReportDeletionFence } from '../../src/storage/files';
import { prioritiesService } from '../../src/services/priorities.service';
import { getDb } from '../../src/database/database';
import { feedbackDashboardRepo } from '../../src/database/repositories/feedback-dashboard.repo';
import { feedbackReviewRepo } from '../../src/database/repositories/feedback-review.repo';
import { reportsService } from '../../src/services/reports.service';
import { reportsRepo } from '../../src/database/repositories/reports.repo';
import { sessionsRepo } from '../../src/database/repositories/sessions.repo';
import { dashboardRoutes } from '../../src/routes/api/dashboard';
import { feedbackDashboardService } from '../../src/services/feedback-dashboard.service';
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

async function expectReviewQueue(expected: string[], projectId?: string) {
  const overview = Result.unwrap(
    await feedbackDashboardService.overview({ projectId, range: 7, source: 'manual' })
  );
  const queue = Result.unwrap(
    await feedbackDashboardService.submissions({
      projectId,
      page: 1,
      status: 'new',
    })
  );
  expect(overview.outstanding).toBe(Result.unwrap(feedbackReviewService.count(projectId)));
  expect(overview.outstanding).toBe(queue.total);
  expect(queue.entries.map((entry) => entry.id).sort()).toEqual(expected);
}

it('uses indexed workflow status lookups for the feedback queue, facets and counts', () => {
  const db = getDb();
  db.exec(`
    UPDATE reports SET status='open', promoted_at='2026-02-01', promoted_by='editor' WHERE id='first';
    UPDATE reports SET category_id='rating', source='manual' WHERE id='private';
  `);
  const projects = ['project', 'other'];
  const queries = spyOn(db, 'query');
  const page = feedbackDashboardRepo.list(projects, { status: 'new' }, 1);
  expect(page.total).toBe(2);
  expect(page.entries.map(({ id }) => id)).toEqual(['private', 'anonymous']);
  expect(page.facets.status).toEqual({ all: 3, new: 2, reviewed: 1 });
  expect(page.facets.categories).toEqual([
    { id: 'rating', projectId: 'other', count: 1 },
    { id: 'uncategorized', projectId: 'project', count: 1 },
  ]);
  expect(page.facets.sources).toEqual([
    { source: 'manual', count: 1 },
    { source: 'widget', count: 1 },
  ]);
  expect(feedbackDashboardRepo.outstanding(projects)).toBe(2);
  expect(feedbackReviewRepo.outstanding()).toEqual([
    { projectId: 'other', count: 1 },
    { projectId: 'project', count: 1 },
  ]);
  expect(feedbackReviewRepo.outstanding('project')).toEqual([{ projectId: 'project', count: 1 }]);

  for (const [sql] of queries.mock.calls) {
    const plan = db.prepare<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`).all();
    expect(plan.map(({ detail }) => detail).join('\n')).toMatch(/SEARCH r .*status=\?/);
  }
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
  app.route('/api/dashboard', dashboardRoutes);
  const api = async (userId: string) => {
    const session = await sessionsRepo.create({ userId, expiresAt: '2099-01-01T00:00:00.000Z' });
    const headers = {
      Cookie: `session=${session.id}`,
      Origin: portalOrigin,
      'content-type': 'application/json',
    };
    return {
      get: (path: string) => app.request(`${portalOrigin}/api/${path}`, { headers }),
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
  await expectReviewQueue(['anonymous', 'first']);
  for (const endpoint of ['feedback', 'submissions']) {
    expect((await viewer.get(`dashboard/${endpoint}?projectId=other`)).status).toBe(404);
    expect((await viewer.get(`dashboard/${endpoint}?projectId=missing`)).status).toBe(404);
  }
  expect((await viewer.get('reports?dashboard=true&projectId=other')).status).toBe(404);
  expect((await viewer.get('reports?dashboard=true&projectId=missing')).status).toBe(404);
  expect(await (await viewer.get('dashboard/feedback?source=manual')).json()).toMatchObject({
    overview: {
      outstanding: 2,
      current: { ratings: 0 },
      categoryOptions: [{ id: 'uncategorized', label: 'Uncategorized' }],
    },
  });
  expect(await (await viewer.get('dashboard/submissions?status=new')).json()).toMatchObject({
    submissions: { total: 2 },
  });
  expect((await viewer.get('reports/first')).status).toBe(200);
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
  await expectReviewQueue([]);
  expect(
    getDb().query("SELECT reviewed_by, reviewed_at FROM reports WHERE id='first'").get()
  ).toEqual({ reviewed_by: 'editor', reviewed_at: expect.any(String) });
  expect((await editor.review(['first'], false)).status).toBe(200);
  expect(await (await viewer.count()).json()).toEqual({ success: true, count: 1 });
  await expectReviewQueue(['first'], 'project');
  expect(
    getDb()
      .query("SELECT user_id, action FROM report_history WHERE report_id='first' ORDER BY rowid")
      .all()
  ).toEqual([
    { user_id: 'editor', action: 'feedback_reviewed' },
    { user_id: 'editor', action: 'feedback_reopened' },
  ]);
});

async function operatorProjectIds() {
  const projects = Result.unwrap(await portalReportsService.projects({ kind: 'operator' }));
  return projects.map((project) => project.id);
}

it('lists projects once for owned feedback and includes claimable-only projects for operators', async () => {
  getDb().exec(`
    INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings) VALUES
      ('claimable','Project','hash3','key3','{"reporterPortal":{"enabled":true}}'),
      ('anonymous','Anonymous','hash4','key4','{"reporterPortal":{"enabled":true}}');
    UPDATE reports SET project_id = 'anonymous' WHERE id = 'anonymous';
    UPDATE reports SET project_id = 'claimable', reporter_id = NULL, claimable_email = 'owner@example.com'
      WHERE id = 'regular';
  `);

  const owned = Result.unwrap(await portalReportsService.projects(owner));
  expect(owned.map((project) => project.id)).toEqual(['project']);
  expect(await operatorProjectIds()).toEqual(['other', 'claimable', 'project']);
  getDb().run('UPDATE reports SET reporter_id = NULL');
  expect(await operatorProjectIds()).toEqual(['claimable']);
  getDb().run('UPDATE reports SET claimable_email = NULL');
  expect(await operatorProjectIds()).toEqual([]);
});

it('keeps owned and claimable projects on both sides of the claimable probe limit', async () => {
  const db = getDb();
  db.exec(`
    UPDATE reports SET reporter_id = NULL WHERE id = 'private';
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 1024)
    INSERT INTO reports (id, project_id, title, metadata, claimable_email)
      SELECT 'claim-' || i, 'project', 'Pending', '{}', 'pending@example.com' FROM n;
  `);
  const query = spyOn(db, 'query');
  const usesProjectIndex = () =>
    query.mock.calls.some(([sql]) => sql.includes('INDEXED BY idx_reports_project_status'));
  expect(await operatorProjectIds()).toEqual(['project']);
  expect(usesProjectIndex()).toBe(false);
  db.run("UPDATE reports SET claimable_email = 'other@example.com' WHERE id = 'private'");
  expect(await operatorProjectIds()).toEqual(['other', 'project']);
  expect(usesProjectIndex()).toBe(true);
  db.run("UPDATE projects SET is_active = 0 WHERE id = 'project'");
  expect(await operatorProjectIds()).toEqual(['other']);
});

it('finds later claims and owned reports without the standalone project index', async () => {
  const db = getDb();
  db.exec(`
    DROP INDEX IF EXISTS idx_reports_project;
    UPDATE reports SET reporter_id = NULL;
    INSERT INTO projects (id, name, api_key_hash, api_key_prefix, settings) VALUES
      ('empty','Empty','hash3','key3','{"reporterPortal":{"enabled":true}}');
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 256)
    INSERT INTO reports (id, project_id, title, metadata, original_destination, status)
      SELECT p.id || i, p.id, 'Anonymous', '{}', 'feedback', NULL
      FROM projects p CROSS JOIN n WHERE p.id IN ('project', 'other');
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 1025)
    INSERT INTO reports (id, project_id, title, metadata, claimable_email, original_destination, status)
      SELECT 'claim-' || i, 'project', 'Pending', '{}', 'pending@example.com', 'feedback', NULL FROM n;
    INSERT INTO reports (id, project_id, title, metadata, reporter_id)
      VALUES ('owned', 'other', 'Owned', '{}', 'owner');
  `);
  expect(await operatorProjectIds()).toEqual(['other', 'project']);
  db.run("UPDATE reports SET reporter_id = NULL WHERE id = 'owned'");
  expect(await operatorProjectIds()).toEqual(['project']);
  db.run("UPDATE projects SET is_active = 0 WHERE id = 'project'");
  expect(await operatorProjectIds()).toEqual([]);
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
  await expectReviewQueue(['anonymous', 'first', 'stars'], 'project');
  await expectReviewQueue(['anonymous', 'first', 'private', 'stars']);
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
  db.run("UPDATE reports SET category_id='feedback' WHERE id='regular'");
  const app = createPortalTestApp();
  app.route('/api/reports', reportsRoutes);
  const session = await sessionsRepo.create({
    userId: 'viewer',
    expiresAt: '2099-01-01T00:00:00Z',
  });
  const list = (categoryId: string) =>
    app.request(
      `${portalOrigin}/api/reports?dashboard=true&channel=email&categoryId=${categoryId}&status=open&priority=medium`,
      {
        headers: { Cookie: `session=${session.id}`, Origin: portalOrigin },
      }
    );
  expect(await (await list('feedback')).json()).toMatchObject({
    total: 1,
    data: [{ id: 'regular' }],
  });
  expect(await (await list('rating')).json()).toMatchObject({ total: 0, data: [] });
  db.run("UPDATE reports SET source='widget' WHERE id='regular'");
  expect((await reportsRepo.find(query)).total).toBe(0);
});

it('does not publish a promotion when feedback is deleting or disappears during validation', async () => {
  const created = mock(async () => {});
  registerEEHooks({ ...createDefaultHooks(), onReportCreated: created });
  const promote = () => reportsService.promote('first', { title: 'Check checkout' }, 'editor');
  expect(await withReportDeletionFence('first', promote)).toMatchObject({
    success: false,
    code: 'NOT_FOUND',
  });
  expect(reportsRepo.findByIdSync('first')?.status).toBeNull();
  const resolve = prioritiesService.getForProjectSettings.bind(prioritiesService);
  spyOn(prioritiesService, 'getForProjectSettings').mockImplementationOnce((settings) => {
    getDb().run("DELETE FROM reports WHERE id='first'");
    return resolve(settings);
  });
  expect(await promote()).toMatchObject({ success: false, code: 'NOT_FOUND' });
  expect(created).not.toHaveBeenCalled();
});

it('promotes only once and keeps the original text, score, thread and history even when clearing the description', async () => {
  const created = mock(async () => {});
  registerEEHooks({ ...createDefaultHooks(), onReportCreated: created });
  const email = spyOn(notificationsService, 'notifyNewReport').mockResolvedValue();
  const sync = spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue(null);
  spyOn(notificationsService, 'notifyReporterSubmission').mockResolvedValue();
  spyOn(notificationsService, 'notifyAssignment').mockResolvedValue();
  spyOn(notificationsService, 'notifyReporterAssignment').mockResolvedValue();
  getDb().run("UPDATE reports SET description='Original text' WHERE id='first'");
  expect((await reportMessagesService.send('first', 'editor', 'Follow-up')).success).toBe(true);
  const app = createPortalTestApp();
  app.route('/api/reports', reportsRoutes);
  const send = async (
    userId: string,
    action: 'category' | 'promote',
    body: Record<string, unknown>
  ) => {
    const session = await sessionsRepo.create({ userId, expiresAt: '2099-01-01T00:00:00Z' });
    return app.request(`${portalOrigin}/api/reports/first/${action}`, {
      method: action === 'promote' ? 'POST' : 'PATCH',
      headers: {
        Cookie: `session=${session.id}`,
        Origin: portalOrigin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  };
  const input = {
    title: 'Investigate checkout',
    description: '   ',
    assignedTo: 'editor',
    categoryId: 'rating',
  };
  expect((await send('viewer', 'promote', input)).status).toBe(403);
  expect((await send('viewer', 'category', { categoryId: 'feedback' })).status).toBe(403);
  expect((await send('editor', 'promote', { ...input, title: '   ' })).status).toBe(400);
  expect((await send('editor', 'promote', { ...input, status: 'closed' })).status).toBe(400);
  expect((await send('editor', 'promote', { ...input, categoryId: 'missing' })).status).toBe(400);
  expect((await send('editor', 'category', { categoryId: 'bug-report' })).status).toBe(200);
  expect(await reportsRepo.findById('first')).toMatchObject({
    status: null,
    categoryId: 'bug-report',
    rating: 4,
    description: 'Original text',
  });
  expect(created).not.toHaveBeenCalled();
  const promoted = await Promise.all([
    send('editor', 'promote', input),
    send('editor', 'promote', input),
  ]);
  expect(promoted.map((response) => response.status).sort()).toEqual([200, 409]);
  expect(await reportsRepo.findById('first')).toMatchObject({
    id: 'first',
    title: input.title,
    description: '',
    originalDescription: 'Original text',
    rating: 4,
    status: 'open',
    assignedTo: 'editor',
    priority: 'medium',
    categoryId: 'rating',
    promotedBy: 'editor',
    promotedAt: expect.any(String),
  });
  expect((await send('editor', 'category', { categoryId: 'feedback' })).status).toBe(200);
  expect((await send('editor', 'category', { categoryId: 'feedback', rating: 1 })).status).toBe(
    400
  );
  expect(await reportsRepo.findById('first')).toMatchObject({
    categoryId: 'feedback',
    status: 'open',
    priority: 'medium',
    rating: 4,
  });
  expect((await send('editor', 'promote', input)).status).toBe(409);
  expect(created).toHaveBeenCalledTimes(1);
  expect(email).toHaveBeenCalledTimes(1);
  expect(sync).toHaveBeenCalledTimes(1);
  await expectReviewQueue(['anonymous'], 'project');
  const detail = Result.unwrap(await portalReportsService.detail('first', owner));
  expect(detail.description).toBe('Original text');
  expect(detail.category).toBeUndefined();
  expect(detail.messages[0].body).toBe('Follow-up');
  expect(
    Result.unwrap(portalReportsService.feedback('owner', { limit: 25 })).items.find(
      (item) => item.id === 'first'
    )
  ).toMatchObject({ promoted: true, message: 'Original text' });
  expect(
    getDb()
      .query(
        "SELECT action FROM report_history WHERE report_id='first' AND action='feedback_promoted'"
      )
      .all()
  ).toHaveLength(1);
  expect(Result.unwrap(feedbackReviewService.count('project'))).toBe(1);
});

it('preserves a corrected manual submission through promotion and resolution', async () => {
  const feedback = spyOn(notificationsService, 'notifyNewFeedback').mockResolvedValue();
  const created = spyOn(notificationsService, 'notifyNewReport').mockResolvedValue();
  const sync = spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue(null);
  const report = Result.unwrap(
    await reportsService.createManual(
      {
        projectId: 'project',
        channel: 'email',
        categoryId: 'feedback',
        description: 'Please investigate',
        rating: 3,
      },
      'editor'
    )
  );
  expect((await reportsService.reclassify(report.id, 'feature-request', 'editor')).success).toBe(
    true
  );
  expect(categoriesRepo.lockedPreset('feature-request')).toBe('feature-request');
  expect(await reportsRepo.findById(report.id)).toMatchObject({
    categoryId: 'feature-request',
    originalCategoryId: 'feedback',
    originalDestination: 'feedback',
    rating: 3,
    metadata: { manualContext: { channel: 'email' } },
    status: null,
  });
  expect(feedback).toHaveBeenCalledTimes(1);
  expect(created).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
  expect((await reportsService.update(report.id, { status: 'resolved' }, 'editor')).success).toBe(
    false
  );
  const promoted = Result.unwrap(
    await reportsService.promote(report.id, { title: 'Investigate checkout' }, 'editor')
  );
  expect(promoted).toMatchObject({ id: report.id, status: 'open', categoryId: 'feature-request' });
  expect(created).toHaveBeenCalledTimes(1);
  expect(sync).toHaveBeenCalledTimes(1);
  Result.unwrap(await reportsService.update(report.id, { status: 'in_progress' }, 'editor'));
  const resolved = Result.unwrap(
    await reportsService.update(report.id, { status: 'resolved' }, 'editor')
  );
  expect(resolved).toMatchObject({
    id: report.id,
    status: 'resolved',
    resolvedAt: expect.any(String),
    source: 'manual',
    metadata: { manualContext: { channel: 'email' } },
    originalCategoryId: 'feedback',
    originalDestination: 'feedback',
    originalDescription: 'Please investigate',
    rating: 3,
  });
});

it('retains the submitted priority, existing feedback category and default assignment on promotion', async () => {
  const db = getDb();
  db.run(
    "UPDATE projects SET settings = json_set(settings, '$.defaultAssigneeUserId', 'editor') WHERE id = 'project'"
  );
  db.run("UPDATE reports SET priority='high',category_id='feedback' WHERE id='first'");
  spyOn(notificationsService, 'notifyNewReport').mockResolvedValue();
  spyOn(notificationsService, 'notifyReporterSubmission').mockResolvedValue();
  spyOn(notificationsService, 'notifyAssignment').mockResolvedValue();
  spyOn(notificationsService, 'notifyReporterAssignment').mockResolvedValue();
  spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue(null);
  expect(
    Result.unwrap(await reportsService.promote('first', { title: 'Existing feedback' }, 'editor'))
  ).toMatchObject({
    assignedTo: 'editor',
    categoryId: 'feedback',
    priority: 'high',
    rating: 4,
    status: 'open',
  });
});
