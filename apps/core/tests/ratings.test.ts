import { setSystemTime, afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { categoryForm, toCategoryCatalog } from '@shared/categories';
import { configureWidget } from './fixtures/widget-profile';
import { categoriesRepo } from '../src/database/repositories/categories.repo';
import { getDb } from '../src/database/database';
import { DEFAULT_WORKFLOW_SCOPE } from '../src/database/workflow-sql';
import { dashboardRepo } from '../src/database/repositories/dashboard.repo';
import { gamificationRepo } from '../src/database/repositories/gamification.repo';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { widgetRoutes } from '../src/routes/widget/submit';
import { githubSyncService } from '../src/services/integrations/github-sync.service';
import { notificationsService } from '../src/services/notifications.service';
import { reportsService } from '../src/services/reports.service';
import { resolveIntake } from '../src/services/submission-intake.service';
import { Result } from '../src/utils/result';
import { openPortalDatabase } from './portal/helpers';

let close: () => void;
let projectId: string;
let apiKey: string;
beforeEach(async () => {
  close = await openPortalDatabase();
  getDb().exec(
    "INSERT INTO users (id, name, email, password_hash, role) VALUES ('staff', 'Staff', 'staff@example.com', 'hash', 'editor')"
  );
  ({ id: projectId, apiKey } = await projectsRepo.create({
    name: 'Ratings',
    settings: { defaultAssigneeUserId: 'staff' },
  }));
  spyOn(notificationsService, 'notifyNewReport').mockResolvedValue();
  spyOn(notificationsService, 'notifyReporterSubmission').mockResolvedValue();
  spyOn(notificationsService, 'notifyAssignment').mockResolvedValue();
  spyOn(notificationsService, 'notifyReporterAssignment').mockResolvedValue();
  spyOn(githubSyncService, 'getAutoSyncIntegration').mockResolvedValue(null);
});
afterEach(() => {
  mock.restore();
  close();
});

it('requires valid stars and a written feedback message, respects disabled fields and public visibility', async () => {
  for (const rating of [undefined, 0, 1.2, 6, NaN]) {
    expect(
      await reportsService.createManual({ projectId, categoryId: 'rating', rating }, 'staff')
    ).toMatchObject({ success: false, code: 'INVALID_RATING' });
  }
  expect(
    await reportsService.createManual({ projectId, title: 'A bug', rating: 5 }, 'staff')
  ).toMatchObject({ success: false, code: 'INVALID_RATING' });
  expect(
    await resolveIntake(projectId, 'manual', { categoryId: 'feedback', rating: 2 })
  ).toMatchObject({ success: false, code: 'INVALID_DESCRIPTION' });
  expect(
    await resolveIntake(projectId, 'widget', { categoryId: 'rating', rating: 2 })
  ).toMatchObject({ success: false, code: 'INVALID_CATEGORY' });
  expect(
    await resolveIntake(projectId, 'manual', { categoryId: 'rating', rating: 2, title: 'a' })
  ).toMatchObject({ success: false, code: 'INVALID_TITLE' });
  const description = 'A clear message ' + 'with words '.repeat(8);
  const feedback = Result.unwrap(
    await resolveIntake(projectId, 'manual', { categoryId: 'feedback', description, rating: 3 })
  );
  expect(feedback.title).toBe('A clear message ' + 'with words '.repeat(5) + 'with…');
  expect(
    Result.unwrap(
      await resolveIntake(projectId, 'manual', {
        categoryId: 'rating',
        description: 'Great',
        rating: 2,
      })
    ).title
  ).toBe('2/5 — Great');
});

it('keeps a single immutable manual score across retries and permits a new intentional score', async () => {
  const input = {
    projectId,
    categoryId: 'rating',
    submissionId: 'manual_01',
    rating: 1,
    channel: 'email',
  };
  const create = () => reportsService.createManual(input, 'staff');
  const results = await Promise.all([create(), create()]);
  const first = Result.unwrap(results[0]);
  expect(Result.unwrap(results[1]).id).toBe(first.id);
  expect(results.filter((result) => result.replayed)).toHaveLength(1);
  expect(first).toMatchObject({
    rating: 1,
    title: 'Product rating — 1/5',
    status: null,
    priority: null,
    originalDestination: 'feedback',
    metadata: { manualContext: { channel: 'email' } },
  });
  expect(categoriesRepo.lockedPreset('rating')).toBe('rating');
  expect(first.reviewedAt).toBeDefined();
  expect(first.assignedTo).toBeUndefined();
  expect(first.intakeAt).toBeUndefined();
  expect(
    Result.unwrap(await reportsService.createManual({ ...input, rating: 4 }, 'staff')).rating
  ).toBe(1);
  const second = Result.unwrap(
    await reportsService.createManual(
      { ...input, submissionId: 'manual_02', rating: 4, description: 'New comment' },
      'staff'
    )
  );
  expect(second.id).not.toBe(first.id);
  expect(second.reviewedAt).toBeUndefined();
  const db = getDb();
  const scores = () => db.query('SELECT COUNT(rating) AS count FROM reports').get();
  expect(scores()).toEqual({ count: 2 });
  expect(
    db.query("SELECT COUNT(*) AS count FROM report_history WHERE action = 'created'").get()
  ).toEqual({ count: 2 });
  for (const update of [
    'rating = NULL',
    'rating = 5',
    "original_destination = 'reports'",
    "original_category_id = 'bug-report'",
    "status = 'open'",
  ]) {
    expect(() => db.run('UPDATE reports SET ' + update + ' WHERE id = ?', [first.id])).toThrow();
  }
  expect((await reportsService.update(first.id, { status: 'open' }, 'staff')).success).toBe(false);
  expect((await reportsService.moveOnBoard(first.id, { status: 'open' }, 'staff')).success).toBe(
    false
  );
  expect((await reportsService.delete(second.id)).success).toBe(true);
  expect(scores()).toEqual({ count: 1 });
  expect(notificationsService.notifyNewReport).not.toHaveBeenCalled();
  expect(githubSyncService.getAutoSyncIntegration).not.toHaveBeenCalled();
});

it('starts report intake and resolution timing at permanent promotion and retains the original submission', async () => {
  const categories = toCategoryCatalog();
  categories.categories.find((item) => item.id === 'feedback')!.fields.priority = 'optional';
  projectsRepo.mutateSettings(projectId, (settings) => ({ ...settings, categories }));
  const item = Result.unwrap(
    await reportsService.createManual(
      {
        projectId,
        categoryId: 'feedback',
        description: 'Needs attention',
        priority: 'high',
        rating: 5,
      },
      'staff'
    )
  );
  expect(item.priority).toBe('high');
  const db = getDb();
  const january = '2026-01-01T00:00:00.000Z';
  const february = '2026-02-01T00:00:00.000Z';
  const resolved = '2026-02-03T00:00:00.000Z';
  db.run('UPDATE reports SET created_at = ?, category_id = ? WHERE id = ?', [
    january,
    'question',
    item.id,
  ]);
  db.run(
    "INSERT INTO report_messages (id,report_id,author_kind,user_id,author_name,body,created_at) VALUES ('msg',?,'staff','staff','Editor','Thanks',?)",
    [item.id, january]
  );
  const timeline = () => dashboardRepo.listTimeline(projectId, january, DEFAULT_WORKFLOW_SCOPE);
  expect(timeline()).toEqual([]);
  expect((await reportsRepo.find({ search: 'attention' })).total).toBe(0);
  expect((await reportsRepo.getStats(projectId)).total).toBe(0);
  expect((await projectsRepo.findById(projectId))?.reportsCount).toBe(0);
  expect(await reportsRepo.countUnsyncedByProject(projectId)).toBe(0);
  expect(await reportsRepo.findUnsyncedIdsByProject(projectId)).toEqual([]);
  expect(gamificationRepo.listReporterMessageTimes(['staff'])).toEqual([]);
  const promote = () =>
    reportsRepo.promote(item.id, {
      promotedBy: 'staff',
      status: 'open',
      priority: 'high',
      assignedTo: 'staff',
      title: 'Investigate',
      description: 'Editor summary',
      categoryId: 'bug-report',
    });
  setSystemTime(new Date(february));
  try {
    expect(promote()).toBe(true);
    expect(promote()).toBe(false);
  } finally {
    setSystemTime();
  }
  expect((await projectsRepo.findById(projectId))?.reportsCount).toBe(1);
  expect(gamificationRepo.listReporterMessageTimes(['staff'])).toEqual([]);
  expect(gamificationRepo.listOpenAssigned('staff', resolved)[0].createdAt).toBe(february);
  expect((await reportsRepo.find({ createdBefore: '2026-01-31' })).total).toBe(0);
  expect((await reportsRepo.find({ categoryId: 'bug-report', createdAfter: february })).total).toBe(
    1
  );
  expect(await reportsRepo.countUnsyncedByProject(projectId)).toBe(1);
  expect(await reportsRepo.findUnsyncedIdsByProject(projectId)).toEqual([item.id]);
  expect(await reportsRepo.findById(item.id)).toMatchObject({
    createdAt: january,
    intakeAt: february,
    promotedBy: 'staff',
    originalTitle: 'Needs attention',
    originalDescription: 'Needs attention',
    originalCategoryId: 'feedback',
    originalDestination: 'feedback',
    rating: 5,
  });
  db.run("UPDATE reports SET status='resolved',resolved_at=?,resolved_by='staff' WHERE id=?", [
    resolved,
    item.id,
  ]);
  expect(timeline()).toEqual([{ createdAt: february, doneAt: resolved }]);
  expect(gamificationRepo.listUserResolutions(['staff'])[0]).toMatchObject({
    createdAt: february,
    resolvedAt: resolved,
  });
  for (const update of [
    'status=NULL',
    'priority=NULL',
    "priority=''",
    "status='  '",
    'promoted_at=NULL',
    'rating=1',
  ]) {
    expect(() => db.run('UPDATE reports SET ' + update + ' WHERE id = ?', [item.id])).toThrow();
  }
});

it('routes widget-only star ratings to Reports with one effect on retry and validates scores before writing', async () => {
  const categories = toCategoryCatalog();
  const custom = categoryForm('custom');
  categories.categories.push({
    ...categories.categories.find((c) => c.id === 'bug-report')!,
    ...custom,
    fields: { ...custom.fields, rating: 'required' },
    id: 'score',
    label: 'Service Review',
    preset: 'custom',
    portalVisible: false,
  });
  projectsRepo.mutateSettings(projectId, (settings) => ({ ...settings, categories }));
  configureWidget((config) => {
    config.reports.forms.categoryIds.push('score');
  });
  const app = new Hono().route('/widget', widgetRoutes);
  const submit = (rating: unknown, expectedDestination = 'reports') =>
    app.request('/widget/submit', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        categoryId: 'score',
        title: 'Checkout review',
        expectedDestination,
        rating,
        submissionId: 'offline_01',
        locale: 'de',
      }),
    });
  expect((await submit('4')).status).toBe(400);
  const stale = await submit(4, 'feedback');
  expect(stale.status).toBe(400);
  expect(await stale.json()).toMatchObject({ error: 'INVALID_DESTINATION' });
  const response = await submit(4);
  expect(response.status).toBe(201);
  expect((await submit(4)).status).toBe(200);
  const { data, total } = await reportsRepo.find({ projectId });
  expect(total).toBe(1);
  expect(categoriesRepo.lockedPreset('score')).toBe('custom');
  expect(data[0]).toMatchObject({
    rating: 4,
    originalDestination: 'reports',
    status: 'open',
    priority: 'medium',
    assignedTo: 'staff',
  });
  expect(notificationsService.notifyNewReport).toHaveBeenCalledTimes(1);
  expect(githubSyncService.getAutoSyncIntegration).toHaveBeenCalledTimes(1);
});

it('honors configured stars on ordinary reports and keeps unrated feedback distinct', async () => {
  const feedback = Result.unwrap(
    await reportsService.createManual(
      {
        projectId,
        categoryId: 'feedback',
        description: 'Great service',
      },
      'staff'
    )
  );
  expect(feedback.rating).toBeUndefined();
  expect(feedback.status).toBeNull();
  const categories = toCategoryCatalog();
  const bug = categories.categories.find((c) => c.id === 'bug-report')!;
  bug.fields.rating = 'required';
  projectsRepo.mutateSettings(projectId, (settings) => ({ ...settings, categories }));
  expect(
    await reportsService.createManual({ projectId, title: 'Broken button' }, 'staff')
  ).toMatchObject({ success: false, code: 'INVALID_RATING' });
  bug.fields.rating = 'optional';
  projectsRepo.mutateSettings(projectId, (settings) => ({ ...settings, categories }));
  const report = Result.unwrap(
    await reportsService.createManual({ projectId, title: 'Broken button', rating: 1 }, 'staff')
  );
  expect(report).toMatchObject({ rating: 1, status: 'open', originalDestination: 'reports' });
  expect((await reportsRepo.find({ projectId })).data.map((item) => item.id)).toEqual([report.id]);
  expect(
    getDb().query('SELECT COUNT(rating) AS count, AVG(rating) AS average FROM reports').get()
  ).toEqual({ count: 1, average: 1 });
  for (const rating of [0, 6, 2.5, 'unknown']) {
    expect(() =>
      getDb().run(
        "INSERT INTO reports (id, project_id, title, metadata, rating) VALUES ('invalid', ?, 'Invalid rating', '{}', ?)",
        [projectId, rating]
      )
    ).toThrow();
  }
});

it('uses the correspondence language for a generated manual rating title', async () => {
  configureWidget((config) => {
    config.language = { mode: 'manual', defaultLanguage: 'fr' };
  });
  projectsRepo.mutateSettings(projectId, (settings) => ({
    ...settings,
    correspondenceLanguage: 'de',
  }));
  const result = await reportsService.createManual(
    { projectId, categoryId: 'rating', rating: 5 },
    'staff'
  );
  expect(Result.unwrap(result)).toMatchObject({
    title: 'Produktbewertung — 5/5',
    reporterLocale: 'de',
    status: null,
  });
});
