import { describe, it, expect, beforeAll, beforeEach, afterAll, spyOn } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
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
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { dashboardRepo } from '../src/database/repositories/dashboard.repo';
import { feedbackDashboardService } from '../src/services/feedback-dashboard.service';
import { toCategoryCatalog } from '@shared/categories';
import * as license from '../src/utils/project-license';
import { reportsService } from '../src/services/reports.service';
import { dashboardService, median } from '../src/services/dashboard.service';
import type {
  ReporterMessageRow,
  UserResolutionRow,
} from '../src/database/repositories/gamification.repo';
import { userPreferencesService } from '../src/services/user-preferences.service';
import { Result } from '../src/utils/result';
import {
  buildProgress,
  gamificationService,
  levelFor,
  resolvedEarly,
  xpFor,
} from '../src/services/gamification.service';
import {
  ACHIEVEMENT_IDS,
  ACHIEVEMENT_TARGETS,
  WEB_WEAVER_BUGS_PER_PROJECT,
  type AchievementId,
  type ReportHistoryAction,
  type ReportMetadata,
  type ReportPriority,
  type ReportSource,
  type ReportStatus,
  type User,
  type UserRole,
} from '../../../packages/shared/src/types';
import { widgetProfilesRepo } from '../src/database/repositories/widget-profiles.repo';
import { widgetProfilesService } from '../src/services/widget-profiles.service';
import { defaultWidgetProfileConfig } from '@shared/widget-profiles';

const originalConfig = { ...config };
let tempDir = '';

const NOW = Date.parse('2026-11-06T12:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const metadata: ReportMetadata = {
  url: 'https://example.com',
  browser: { name: 'Chrome', version: '1', userAgent: 'UA' },
  device: { type: 'desktop', os: 'macOS' },
  viewport: { width: 100, height: 100, devicePixelRatio: 1 },
  timestamp: new Date(NOW).toISOString(),
};

let projectId = '';

async function createUser(name: string, role: UserRole): Promise<User> {
  return usersRepo.create({
    email: `${name.toLowerCase()}@example.com`,
    name,
    passwordHash: 'hash',
    role,
  });
}

interface ReportFixture {
  title?: string;
  priority?: ReportPriority;
  status?: ReportStatus;
  createdAt: string;
  updatedAt?: string;
  resolvedAt?: string;
  resolvedBy?: string;
  assignedTo?: string;
}

async function createReport(fixture: ReportFixture): Promise<string> {
  const report = await reportsRepo.create({
    projectId,
    title: fixture.title ?? 'Report',
    priority: fixture.priority ?? 'medium',
    metadata,
  });
  getDb().run(
    `UPDATE reports SET status = ?, created_at = ?, updated_at = ?, resolved_at = ?,
       resolved_by = ?, assigned_to = ? WHERE id = ?`,
    [
      fixture.status ?? 'open',
      fixture.createdAt,
      fixture.updatedAt ?? fixture.resolvedAt ?? fixture.createdAt,
      fixture.resolvedAt ?? null,
      fixture.resolvedBy ?? null,
      fixture.assignedTo ?? null,
      report.id,
    ]
  );
  return report.id;
}

function addHistory(
  reportId: string,
  userId: string | null,
  action: ReportHistoryAction,
  oldValue: string | null,
  newValue: string | null,
  createdAt: string
): void {
  getDb().run(
    `INSERT INTO report_history (id, report_id, user_id, action, old_value, new_value, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [randomUUID(), reportId, userId, action, oldValue, newValue, createdAt]
  );
}

/** A report assigned to the user and resolved by them, with matching history */
async function resolveAfter(
  user: User,
  priority: ReportPriority,
  assignedAgo: number,
  hoursToResolve: number
): Promise<string> {
  const assignedAt = ago(assignedAgo);
  const resolvedAt = new Date(Date.parse(assignedAt) + hoursToResolve * HOUR).toISOString();
  const id = await createReport({
    priority,
    status: 'resolved',
    createdAt: ago(assignedAgo + HOUR),
    resolvedAt,
    resolvedBy: user.id,
    assignedTo: user.id,
  });
  addHistory(id, user.id, 'assignee_changed', null, user.id, assignedAt);
  addHistory(id, user.id, 'status_changed', 'open', 'resolved', resolvedAt);
  return id;
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-dashboard-'));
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
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  Object.assign(config, originalConfig);
});

beforeEach(async () => {
  const db = getDb();
  db.exec('DELETE FROM report_history');
  db.exec('DELETE FROM report_messages');
  db.exec('DELETE FROM reports');
  db.exec('DELETE FROM users');
  db.exec('DELETE FROM projects');
  db.exec("DELETE FROM settings WHERE key LIKE 'gamification_%'");
  projectId = (await projectsRepo.create({ name: 'Shop' })).id;
});

describe('median', () => {
  it('handles empty, odd and even lists', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('levelFor', () => {
  it('maps XP to levels and stops at the top level', () => {
    expect(levelFor(0)).toEqual({ level: 1, levelStartXp: 0, nextLevelXp: 100 });
    expect(levelFor(260)).toEqual({ level: 3, levelStartXp: 250, nextLevelXp: 500 });
    expect(levelFor(9_999)).toEqual({ level: 9, levelStartXp: 6000, nextLevelXp: 10000 });
    expect(levelFor(99_999)).toEqual({ level: 10, levelStartXp: 10000, nextLevelXp: null });
  });
});

describe('buildProgress', () => {
  function resolution(
    overrides: Partial<UserResolutionRow> & Pick<UserResolutionRow, 'reportId'>
  ): UserResolutionRow {
    return {
      userId: 'u1',
      projectId: 'p1',
      priority: 'medium',
      createdAt: '2026-10-31T10:00:00.000Z',
      resolvedAt: '2026-11-01T10:00:00.000Z',
      assignedAt: null,
      firstAssignedAt: null,
      ...overrides,
    };
  }

  function message(reportId: string, at = '2026-11-01T10:00:00.000Z'): ReporterMessageRow {
    return { userId: 'u1', reportId, at };
  }

  it('adds XP by priority and dates each unlocked achievement', () => {
    const progress = buildProgress([
      resolution({
        reportId: 'a',
        priority: 'highest',
        firstAssignedAt: '2026-11-01T08:00:00.000Z',
      }),
      resolution({
        reportId: 'b',
        projectId: 'p2',
        priority: 'low',
        resolvedAt: '2026-11-02T10:00:00.000Z',
      }),
    ]);
    const byId = Object.fromEntries(progress.achievements.map((item) => [item.id, item]));

    expect(progress.xp).toBe(60);
    expect(byId.hatchling.unlockedAt).toBe('2026-11-01T10:00:00.000Z');
    expect(byId.firefly).toMatchObject({ current: 1, target: 5, unlockedAt: undefined });
    expect(byId.butterfly).toMatchObject({ current: 2, target: 300, unlockedAt: undefined });
    expect(byId.stag_beetle).toMatchObject({ current: 1, target: 50, unlockedAt: undefined });
    expect(byId.web_weaver).toMatchObject({ current: 0, target: 3, unlockedAt: undefined });
    expect(progress.achievements.map((item) => item.id)).toEqual([
      'hatchling',
      'butterfly',
      'firefly',
      'dragonfly',
      'stag_beetle',
      'honeybee',
      'web_weaver',
      'cricket',
    ]);
  });

  it('doubles the XP of reports resolved within 60 minutes and adds 5 XP per reporter message', () => {
    const early = resolution({
      reportId: 'early',
      priority: 'high',
      firstAssignedAt: '2026-11-01T09:10:00.000Z',
    });
    const late = resolution({
      reportId: 'late',
      priority: 'high',
      firstAssignedAt: '2026-11-01T08:59:00.000Z',
    });
    const neverAssigned = resolution({
      reportId: 'arrived',
      priority: 'low',
      createdAt: '2026-11-01T09:30:00.000Z',
    });

    expect(resolvedEarly(early)).toBe(true);
    expect(resolvedEarly(late)).toBe(false);
    expect(resolvedEarly(neverAssigned)).toBe(true);
    expect(xpFor([early, late, neverAssigned], 0)).toBe(60 + 30 + 20);
    expect(xpFor([], 3)).toBe(15);
    expect(buildProgress([late], [message('m1'), message('m2')]).xp).toBe(40);
  });

  it('counts high and highest priority resolutions towards Stag beetle', () => {
    const progress = buildProgress([
      resolution({ reportId: 'a', priority: 'highest' }),
      resolution({ reportId: 'b', priority: 'high' }),
      resolution({ reportId: 'c', priority: 'medium' }),
      resolution({ reportId: 'd', priority: 'low' }),
      resolution({ reportId: 'e', priority: 'lowest' }),
    ]);
    expect(progress.achievements.find((item) => item.id === 'stag_beetle')).toMatchObject({
      current: 2,
      target: 50,
      unlockedAt: undefined,
    });
  });

  it('tracks consecutive UTC months across year boundaries for Honeybee and resets after a gap', () => {
    const unlocked = buildProgress([
      resolution({ reportId: 'm1a', resolvedAt: '2026-10-05T10:00:00.000Z' }),
      resolution({ reportId: 'm1b', resolvedAt: '2026-10-20T10:00:00.000Z' }),
      resolution({ reportId: 'm2', resolvedAt: '2026-11-12T10:00:00.000Z' }),
      resolution({ reportId: 'm3', resolvedAt: '2026-12-31T23:00:00.000Z' }),
      resolution({ reportId: 'm4', resolvedAt: '2027-01-02T10:00:00.000Z' }),
      resolution({ reportId: 'm5', resolvedAt: '2027-02-14T10:00:00.000Z' }),
      resolution({ reportId: 'm6', resolvedAt: '2027-03-08T10:00:00.000Z' }),
    ]);
    expect(unlocked.achievements.find((item) => item.id === 'honeybee')).toMatchObject({
      current: 6,
      target: 6,
      unlockedAt: '2027-03-08T10:00:00.000Z',
    });

    const gapped = buildProgress([
      resolution({ reportId: 'm1', resolvedAt: '2026-01-10T10:00:00.000Z' }),
      resolution({ reportId: 'm2', resolvedAt: '2026-02-10T10:00:00.000Z' }),
      resolution({ reportId: 'm4', resolvedAt: '2026-04-10T10:00:00.000Z' }),
      resolution({ reportId: 'm5', resolvedAt: '2026-05-10T10:00:00.000Z' }),
      resolution({ reportId: 'm6', resolvedAt: '2026-06-10T10:00:00.000Z' }),
      resolution({ reportId: 'm7', resolvedAt: '2026-07-10T10:00:00.000Z' }),
    ]);
    expect(gapped.achievements.find((item) => item.id === 'honeybee')).toMatchObject({
      current: 4,
      target: 6,
      unlockedAt: undefined,
    });
  });

  it('requires 10 resolved bugs per project to count a project towards Web weaver', () => {
    const rows: UserResolutionRow[] = [
      ...Array.from({ length: WEB_WEAVER_BUGS_PER_PROJECT }, (_, i) =>
        resolution({ reportId: `p1-${i}`, projectId: 'p1' })
      ),
      ...Array.from({ length: WEB_WEAVER_BUGS_PER_PROJECT - 1 }, (_, i) =>
        resolution({ reportId: `p2-${i}`, projectId: 'p2' })
      ),
    ];
    expect(buildProgress(rows).achievements.find((item) => item.id === 'web_weaver')).toMatchObject(
      {
        current: 1,
        target: 3,
        unlockedAt: undefined,
      }
    );
  });

  it('counts each messaged report once towards Cricket while keeping full message XP', () => {
    const progress = buildProgress(
      [],
      [
        message('r1', '2026-11-01T10:00:00.000Z'),
        message('r1', '2026-11-01T11:00:00.000Z'),
        message('r1', '2026-11-01T12:00:00.000Z'),
        message('r2', '2026-11-02T10:00:00.000Z'),
      ]
    );
    expect(progress.xp).toBe(20);
    expect(progress.achievements.find((item) => item.id === 'cricket')).toMatchObject({
      current: 2,
      target: 25,
      unlockedAt: undefined,
    });
  });
});

describe('dashboardRepo.listActivity', () => {
  function addOlderHistory(reportId: string) {
    getDb().transaction(() => {
      for (let i = 0; i < 300; i++) {
        addHistory(reportId, null, 'created', null, null, ago(DAY + i));
      }
    })();
  }

  it('filters recent events before limiting and includes activity from promotion onward', async () => {
    const feedback = {
      projectId,
      metadata,
      originalDestination: 'feedback',
      source: 'manual',
    } as const;
    const pending = await reportsRepo.create({ ...feedback, title: 'Pending' });
    const promoted = await reportsRepo.create({ ...feedback, title: 'Promoted' });
    getDb().run(
      "UPDATE reports SET promoted_at = ?, promoted_by = 'editor', status = 'open', priority = 'medium' WHERE id = ?",
      [ago(3 * HOUR), promoted.id]
    );
    const other = await createReport({ createdAt: ago(2 * DAY) });
    addOlderHistory(other);
    addHistory(other, null, 'created', null, null, ago(0));
    addHistory(pending.id, null, 'created', null, null, ago(HOUR));
    addHistory(promoted.id, null, 'created', null, null, ago(4 * HOUR));
    addHistory(promoted.id, null, 'feedback_promoted', null, null, ago(3 * HOUR));
    addHistory(promoted.id, null, 'status_changed', 'open', 'resolved', ago(2 * HOUR));
    const scope = {
      projectIds: [projectId],
      source: 'manual' as const,
      categoryId: 'uncategorized',
    };
    const rows = dashboardRepo.listActivity(scope, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reportId: promoted.id,
      reportCreatedAt: ago(3 * HOUR),
      action: 'status_changed',
      oldValue: 'open',
      newValue: 'resolved',
    });
    expect(dashboardRepo.listActivity(scope, 30).map((row) => row.action)).toEqual([
      'status_changed',
      'feedback_promoted',
    ]);
  });

  it('finds older matches outside the recent history and handles empty scopes', async () => {
    const quiet = await projectsRepo.create({ name: 'Quiet' });
    const report = await reportsRepo.create({ projectId: quiet.id, title: 'Old', metadata });
    addHistory(report.id, null, 'created', null, null, ago(3 * DAY));
    addOlderHistory(await createReport({ createdAt: ago(2 * DAY) }));
    addHistory(report.id, null, 'status_changed', 'open', 'resolved', ago(HOUR));
    expect(dashboardRepo.listActivity(quiet.id, 30).map((row) => row.action)).toEqual([
      'status_changed',
      'created',
    ]);
    expect(dashboardRepo.listActivity(projectId, 0)).toEqual([]);
    expect(dashboardRepo.listActivity(projectId, -1)).toHaveLength(300);
    expect(dashboardRepo.listActivity([], 30)).toEqual([]);
    expect(dashboardRepo.listActivity({ projectIds: [], source: 'widget' }, 30)).toEqual([]);
    expect(dashboardRepo.listActivity('missing', 30)).toEqual([]);
  });

  it('preserves scoped tie order within a page and across its limit', async () => {
    const first = await createReport({ createdAt: ago(3 * DAY) });
    const second = await createReport({ createdAt: ago(2 * DAY) });
    addHistory(first, null, 'created', null, null, ago(HOUR));
    addHistory(second, null, 'created', null, null, ago(HOUR));
    addHistory(first, null, 'status_changed', 'open', 'resolved', ago(2 * HOUR));
    const one = dashboardRepo.listActivity(projectId, 1);
    const two = dashboardRepo.listActivity(projectId, 2);
    addOlderHistory(first);
    expect(dashboardRepo.listActivity(projectId, 1)).toEqual(one);
    expect(dashboardRepo.listActivity(projectId, 2)).toEqual(two);
  });

  it('keeps complete multi-field edits in scoped order without rerunning the full query', async () => {
    const report = await createReport({ createdAt: ago(2 * DAY) });
    addHistory(report, null, 'status_changed', 'open', 'resolved', ago(HOUR));
    addHistory(report, null, 'priority_changed', 'medium', 'high', ago(HOUR));
    addHistory(report, null, 'assignee_changed', null, 'editor', ago(HOUR));
    const expected = dashboardRepo.listActivity([projectId], 3);
    addOlderHistory(report);

    const query = spyOn(getDb(), 'query');
    try {
      expect(dashboardRepo.listActivity([projectId], 3)).toEqual(expected);
      expect(query.mock.calls.filter(([sql]) => sql.startsWith('SELECT '))).toHaveLength(1);
    } finally {
      query.mockRestore();
    }
  });

  it('falls back when the extra row hides another report in the same timestamp group', async () => {
    const first = await createReport({ createdAt: ago(3 * DAY) });
    const second = await createReport({ createdAt: ago(2 * DAY) });
    addHistory(first, null, 'status_changed', 'open', 'resolved', ago(HOUR));
    addHistory(first, null, 'priority_changed', 'medium', 'high', ago(HOUR));
    addHistory(second, null, 'created', null, null, ago(HOUR));
    const expected = dashboardRepo.listActivity(projectId, 1);
    addOlderHistory(first);
    expect(dashboardRepo.listActivity(projectId, 1)).toEqual(expected);
  });

  it('preserves the scoped order when an alternative index sorts same-report ties by action', async () => {
    const report = await createReport({ createdAt: ago(2 * DAY) });
    addHistory(report, null, 'status_changed', 'open', 'resolved', ago(HOUR));
    addHistory(report, null, 'priority_changed', 'medium', 'high', ago(HOUR));
    const db = getDb();
    db.exec('SAVEPOINT alternate_plan');
    try {
      db.exec(`CREATE INDEX by_action_for_test ON report_history(
        report_id, action, created_at, id, user_id, old_value, new_value
      )`);
      const expected = dashboardRepo.listActivity(projectId, 2);
      expect(expected.map((row) => row.action)).toEqual(['priority_changed', 'status_changed']);
      addOlderHistory(report);
      expect(dashboardRepo.listActivity(projectId, 2)).toEqual(expected);
    } finally {
      db.exec('ROLLBACK TO alternate_plan; RELEASE alternate_plan');
    }
  });
});

describe('dashboardService.getOverview', () => {
  it('keeps feedback in January and measures intake and resolution from February promotion', async () => {
    const settings = toCategoryCatalog();
    const survey = settings.categories.find((item) => item.preset === 'rating');
    if (!survey) throw new Error('Missing rating preset');
    settings.categories.push({
      ...survey,
      id: 'survey',
      label: 'Latest survey name',
      archived: true,
    });
    projectsRepo.mutateSettings(projectId, (current) => ({ ...current, categories: settings }));
    const january = { projectId, range: 'custom', start: '2026-01-01', end: '2026-01-31' } as const;
    const february = {
      projectId,
      range: 'custom',
      start: '2026-02-01',
      end: '2026-02-28',
    } as const;
    const item = await reportsRepo.create({
      projectId,
      title: 'Original title',
      description: 'Original text',
      source: 'manual',
      rating: 5,
      categoryId: 'survey',
      originalCategoryId: 'survey',
      originalCategoryPreset: 'rating',
      originalCategoryLabel: 'Original label',
      originalDestination: 'feedback',
      metadata,
      submissionId: 'intentional1',
    });
    getDb().run("UPDATE reports SET created_at='2026-01-01T10:00:00.000Z' WHERE id=?", [item.id]);
    expect(Result.unwrap(await dashboardService.getOverview(january, NOW)).kpis.created.value).toBe(
      0
    );
    expect(Result.unwrap(await feedbackDashboardService.overview(january, NOW)).outstanding).toBe(
      1
    );
    getDb().run(
      "UPDATE reports SET promoted_at='2026-02-01T10:00:00.000Z',promoted_by='editor',title='Edited title',description='Edited',category_id='bug-report',status='resolved',priority='medium',resolved_at='2026-02-03T10:00:00.000Z' WHERE id=?",
      [item.id]
    );
    const history = Result.unwrap(await feedbackDashboardService.overview(january, NOW));
    expect(history.outstanding).toBe(0);
    expect(history.current).toMatchObject({ ratings: 1, average: 5, written: 1 });
    expect(history.categories).toEqual([
      { id: 'survey', projectId, label: 'Latest survey name', count: 1 },
    ]);
    expect(history.praise[0]).toMatchObject({
      id: item.id,
      message: 'Original text',
      review: 'promoted',
      categoryId: 'bug-report',
    });
    expect(
      Result.unwrap(await feedbackDashboardService.overview(february, NOW)).current.ratings
    ).toBe(0);
    expect(Result.unwrap(await dashboardService.getOverview(january, NOW)).kpis.created.value).toBe(
      0
    );
    const reports = Result.unwrap(await dashboardService.getOverview(february, NOW));
    expect(reports.kpis.created.value).toBe(1);
    expect(reports.kpis.resolved.value).toBe(1);
    expect(reports.kpis.resolveHours.value).toBe(48);
    const list = { projectId, page: 1, status: 'all' as const };
    expect(
      Result.unwrap(await feedbackDashboardService.submissions({ ...list, status: 'new' })).total
    ).toBe(0);
    expect(Result.unwrap(await feedbackDashboardService.submissions(list)).total).toBe(0);
    getDb().run("UPDATE reports SET category_id='feature-request' WHERE id=?", [item.id]);
    expect(
      Result.unwrap(await feedbackDashboardService.overview(january, NOW)).current.requests
    ).toBe(0);
  });

  it('uses local calendar boundaries for historical intake, backlog and resolution', async () => {
    await createReport({
      createdAt: '2026-03-28T22:59:59Z',
      resolvedAt: '2026-03-29T21:59:59Z',
      status: 'resolved',
    });
    await createReport({ createdAt: '2026-03-28T23:00:00Z' });
    await createReport({ createdAt: '2026-03-29T22:00:00Z' });
    const overview = Result.unwrap(
      await dashboardService.getOverview(
        {
          projectId,
          range: 'custom',
          start: '2026-03-29',
          end: '2026-03-29',
          timeZone: 'Europe/Berlin',
        },
        NOW
      )
    );
    expect(overview.intake).toEqual([{ date: '2026-03-29', created: 1, resolved: 1 }]);
    expect(overview.kpis.created.previous).toBe(1);
    expect(overview.kpis.resolveHours).toEqual({ value: 23, previous: null, series: [23] });
    expect(overview.kpis.backlog).toEqual({ value: 1, previous: 1, series: [1] });
    const all = Result.unwrap(await dashboardService.getOverview({ projectId, range: 'all' }, NOW));
    expect(all.kpis.created.value).toBe(3);
    expect(all.kpis.created.previous).toBeNull();
    expect(all.period.interval).toBe('month');
  });

  it('counts KPIs, intake, backlog and reports that need attention', async () => {
    const editor = await createUser('Priya', 'editor');
    await createReport({ title: 'Checkout fails', priority: 'highest', createdAt: ago(2 * DAY) });
    await createReport({ title: 'Old typo', priority: 'low', createdAt: ago(40 * DAY) });
    await createReport({
      title: 'Fixed yesterday',
      status: 'resolved',
      createdAt: ago(20 * DAY),
      resolvedAt: ago(DAY),
      resolvedBy: editor.id,
    });
    const reopened = await createReport({
      title: 'Came back',
      priority: 'medium',
      createdAt: ago(10 * DAY),
      updatedAt: ago(HOUR),
      assignedTo: editor.id,
    });
    addHistory(reopened, editor.id, 'status_changed', 'resolved', 'open', ago(HOUR));

    const result = await dashboardService.getOverview(
      { projectId, range: 30, timeZone: 'UTC' },
      NOW
    );
    if (!result.success) throw new Error(result.error);
    const overview = result.value;

    expect(overview.kpis.backlog.value).toBe(3);
    expect(overview.kpis.backlog.previous).toBe(1);
    expect(overview.kpis.created.value).toBe(3);
    expect(overview.kpis.resolved.value).toBe(1);
    expect(overview.kpis.resolveHours.value).toBe(19 * 24);
    expect(overview.kpis.backlog.series).toHaveLength(30);
    expect(overview.intake).toHaveLength(30);
    expect(overview.intake.at(-1)?.date).toBe('2026-11-06');
    expect(overview.intake.find((day) => day.date === '2026-11-05')?.resolved).toBe(1);
    expect(overview.backlogByPriority).toEqual({
      highest: 1,
      high: 0,
      medium: 1,
      low: 1,
      lowest: 0,
    });
    expect(overview.needsAttentionTotal).toBe(3);
    expect(overview.needsAttention.map((item) => [item.title, item.reason])).toEqual([
      ['Checkout fails', 'unassigned'],
      ['Came back', 'reopened'],
      ['Old typo', 'stale'],
    ]);
    expect(overview.activity[0]).toMatchObject({ reportTitle: 'Came back', userName: 'Priya' });
  });

  it('keeps the backlog total consistent when a report closes after the priority count', async () => {
    const { dashboardRepo } = await import('../src/database/repositories/dashboard.repo');
    const id = await createReport({ priority: 'blocker', createdAt: ago(DAY) });
    await createReport({ priority: 'blocker', createdAt: ago(DAY) });
    await createReport({ priority: 'low', createdAt: ago(DAY) });
    const count = dashboardRepo.countOpenByPriority;
    const grouped = spyOn(dashboardRepo, 'countOpenByPriority').mockImplementationOnce(
      (...args) => {
        const rows = count(...args);
        getDb().run("UPDATE reports SET status = 'closed', closed_at = ? WHERE id = ?", [
          ago(HOUR),
          id,
        ]);
        return rows;
      }
    );
    try {
      const read = async () =>
        Result.unwrap(await dashboardService.getOverview({ projectId, range: 7 }, NOW));
      const overview = await read();
      expect(overview.backlogByPriority).toMatchObject({ blocker: 2, low: 1 });
      expect(overview.kpis.backlog.value).toBe(3);
      expect((await read()).kpis.backlog.value).toBe(2);
    } finally {
      grouped.mockRestore();
    }
  });

  it('counts every report needing attention, beyond the ten it lists', async () => {
    for (let index = 0; index < 13; index++) {
      await createReport({ title: `Urgent ${index}`, priority: 'high', createdAt: ago(DAY) });
    }
    const result = await dashboardService.getOverview({ projectId, range: 30 }, NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.needsAttention).toHaveLength(10);
    expect(result.value.needsAttentionTotal).toBe(13);
  });

  it('narrows every report figure to the selected category and source', async () => {
    const editor = await createUser('Mina', 'editor');
    const bug = await createReport({
      title: 'Widget bug',
      priority: 'highest',
      createdAt: ago(DAY),
    });
    const idea = await createReport({ title: 'Manual idea', priority: 'low', createdAt: ago(DAY) });
    const loose = await createReport({ title: 'No category', createdAt: ago(DAY) });
    getDb().run("UPDATE reports SET category_id = 'bug-report', source = 'widget' WHERE id = ?", [
      bug,
    ]);
    getDb().run(
      "UPDATE reports SET category_id = 'feature-request', source = 'manual' WHERE id = ?",
      [idea]
    );
    getDb().run('UPDATE reports SET category_id = NULL, source = ? WHERE id = ?', [
      'widget',
      loose,
    ]);
    addHistory(idea, editor.id, 'status_changed', 'resolved', 'open', ago(HOUR));
    const overview = async (filters: { categoryId?: string; source?: ReportSource }) =>
      Result.unwrap(await dashboardService.getOverview({ projectId, range: 30, ...filters }, NOW));

    const bugs = await overview({ categoryId: 'bug-report' });
    expect(bugs.kpis.created.value).toBe(1);
    expect(bugs.kpis.backlog.value).toBe(1);
    expect(bugs.backlogByPriority.highest).toBe(1);
    expect(bugs.needsAttention.map((item) => item.title)).toEqual(['Widget bug']);
    expect(bugs.activity).toEqual([]);

    const manual = await overview({ source: 'manual' });
    expect(manual.kpis.created.value).toBe(1);
    expect(manual.activity.map((item) => item.reportTitle)).toEqual(['Manual idea']);

    expect((await overview({ categoryId: 'uncategorized' })).kpis.created.value).toBe(1);
    expect(
      (await overview({ categoryId: 'bug-report', source: 'manual' })).kpis.created.value
    ).toBe(0);
    expect((await overview({})).kpis.created.value).toBe(3);
  });

  it('only counts the selected project', async () => {
    const other = await projectsRepo.create({ name: 'Blog' });
    await createReport({ createdAt: ago(DAY) });
    const result = await dashboardService.getOverview({ projectId: other.id, range: 7 }, NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.kpis.backlog.value).toBe(0);
    expect(result.value.kpis.created.value).toBe(0);
  });
});

describe('dashboardRepo.listReopened', () => {
  it('keeps the same latest reopenings and tied limit as unrelated history grows', async () => {
    const { dashboardRepo } = await import('../src/database/repositories/dashboard.repo');
    const { DEFAULT_PRIORITY_SCOPE, DEFAULT_WORKFLOW_SCOPE } =
      await import('../src/database/workflow-sql');
    const workflow = DEFAULT_WORKFLOW_SCOPE.fallback;
    const custom = {
      ...workflow,
      statuses: workflow.statuses.map((status) =>
        status.id === 'resolved' ? { ...status, id: 'fixed' } : status
      ),
    };
    const workflows = { fallback: workflow, byProject: new Map([[projectId, custom]]) };
    const since = ago(DAY);
    const urgent = await createReport({ createdAt: ago(2 * DAY), priority: 'highest' });
    addHistory(urgent, null, 'status_changed', 'fixed', 'open', since);
    addHistory(urgent, null, 'status_changed', 'closed', 'open', ago(HOUR));
    const tied: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await createReport({ createdAt: ago(2 * DAY) });
      addHistory(id, null, 'status_changed', 'fixed', 'open', since);
      tied.push(id);
    }
    for (let i = 0; i < 8; i++) await createReport({ createdAt: ago(2 * DAY) });

    const list = () =>
      dashboardRepo.listReopened([projectId], since, 3, workflows, DEFAULT_PRIORITY_SCOPE);
    const sparse = list();
    expect(sparse.map((row) => [row.id, row.since])).toEqual([
      [urgent, ago(HOUR)],
      ...tied
        .sort()
        .slice(0, 2)
        .map((id) => [id, since]),
    ]);

    for (const id of tied) addHistory(id, null, 'status_changed', 'resolved', 'open', ago(HOUR));
    expect(list()).toEqual(sparse);
  });

  it('uses project size for custom open statuses beyond the initial history probe', async () => {
    const { dashboardRepo } = await import('../src/database/repositories/dashboard.repo');
    const { DEFAULT_PRIORITY_SCOPE, DEFAULT_WORKFLOW_SCOPE } =
      await import('../src/database/workflow-sql');
    const id = await createReport({ createdAt: ago(2 * DAY) });
    addHistory(id, null, 'status_changed', 'resolved', 'open', ago(DAY));
    getDb().run(
      `WITH RECURSIVE events(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM events WHERE n < 1024)
       INSERT INTO report_history (id, report_id, action, old_value, new_value, created_at)
       SELECT 'priority-' || n, ?, 'priority_changed', 'high', 'medium', ? FROM events`,
      [id, ago(HOUR)]
    );
    getDb().run(
      `WITH RECURSIVE items(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM items WHERE n < 2200)
       INSERT INTO reports (id, project_id, title, status, metadata)
       SELECT 'old-' || n, ?, 'Old', 'resolved', '{}' FROM items`,
      [projectId]
    );

    const workflow = DEFAULT_WORKFLOW_SCOPE.fallback;
    const custom = {
      ...workflow,
      statuses: workflow.statuses.filter((status) => status.id !== 'in_progress'),
    };
    const list = (settings: typeof workflow) =>
      dashboardRepo.listReopened(
        [projectId],
        ago(DAY),
        1,
        { fallback: workflow, byProject: new Map([[projectId, settings]]) },
        DEFAULT_PRIORITY_SCOPE
      );
    const queries = spyOn(getDb(), 'query');
    try {
      const rows = list(custom);
      expect(rows).toMatchObject([{ id, since: ago(DAY) }]);
      expect(queries.mock.calls.at(-1)?.[0]).toContain('CROSS JOIN actionable_reports');
      expect(queries.mock.calls.slice(0, -1).some(([sql]) => sql.includes('CASE'))).toBe(false);

      // The inherited workflow can seek directly to the single open report.
      expect(list(workflow)).toEqual(rows);
      expect(queries.mock.calls.at(-1)?.[0]).not.toContain('CROSS JOIN actionable_reports');
    } finally {
      queries.mockRestore();
    }
  });
});

describe('dashboardService.getPersonal', () => {
  it('measures time to resolve from assignment and compares with the team', async () => {
    const me = await createUser('Alex', 'admin');
    const teammate = await createUser('Sam', 'editor');
    const third = await createUser('Kim', 'editor');
    await resolveAfter(me, 'highest', 3 * DAY, 2);
    await resolveAfter(me, 'medium', 5 * DAY, 10);
    await resolveAfter(teammate, 'medium', 4 * DAY, 30);
    await resolveAfter(third, 'medium', 4 * DAY, 20);
    await createReport({ createdAt: ago(9 * DAY), assignedTo: me.id });

    const result = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!result.success) throw new Error(result.error);
    const personal = result.value;

    expect(personal.assignedOpen).toBe(1);
    expect(personal.resolvedThisMonth).toBe(2);
    expect(personal.resolveTime.medianHours).toBe(6);
    expect(personal.resolveTime.teamMedianHours).toBe(15);
    expect(personal.resolveTime.bestHours).toBe(2);
    expect(personal.resolveTime.resolvedLast30Days).toBe(2);
    expect(personal.resolveTime.weekly).toHaveLength(12);
    expect(personal.resolveTime.byPriority.find((row) => row.priority === 'medium')).toEqual({
      priority: 'medium',
      mine: 10,
      team: 20,
    });
    expect(personal.gamification).toBeNull();
    expect(personal.resolveXp).toEqual({});
  });

  it('returns progress only when the workspace and the user both have it on', async () => {
    const me = await createUser('Alex', 'admin');
    const viewer = await createUser('Mia', 'viewer');
    await resolveAfter(me, 'highest', 3 * DAY, 2);

    const reportId = await createReport({ createdAt: ago(DAY) });
    getDb().run(
      "INSERT INTO report_messages (id, report_id, user_id, body, author_kind, author_name) VALUES (?, ?, ?, ?, 'staff', 'Alex')",
      [randomUUID(), reportId, me.id, 'Thanks, fixed in the next release']
    );

    await gamificationService.update({ enabled: true });
    const on = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!on.success) throw new Error(on.error);
    expect(on.value.gamification?.xp).toBe(55);
    expect(on.value.gamification?.achievements.find((item) => item.id === 'firefly')?.current).toBe(
      1
    );

    const asViewer = await dashboardService.getPersonal(viewer, 'UTC', NOW);
    if (!asViewer.success) throw new Error(asViewer.error);
    expect(asViewer.value.gamification).toBeNull();

    await gamificationService.update({ users: { [me.id]: false } });
    const optedOut = await usersRepo.findById(me.id);
    if (!optedOut) throw new Error('missing user');
    const off = await dashboardService.getPersonal(optedOut, 'UTC', NOW);
    if (!off.success) throw new Error(off.error);
    expect(off.value.gamification).toBeNull();
  });
});

describe('feedbackDashboardService', () => {
  it('checks each inherited profile once and keeps the first accessible match for each form', async () => {
    const feedback = widgetProfilesRepo.create({
      name: 'Dashboard survey',
      config: defaultWidgetProfileConfig(['feedback']),
    });
    // New projects are inserted first. The last project should never be needed.
    widgetProfilesRepo.assign(projectId, feedback.id);
    const first = await projectsRepo.create({ name: 'First feedback' });
    widgetProfilesRepo.assign(first.id, feedback.id);
    const categories = toCategoryCatalog();
    const bug = categories.categories.find((item) => item.id === 'bug-report');
    if (!bug) throw new Error('Missing bug report preset');
    bug.fields.rating = 'optional';
    const ratings = await projectsRepo.create({ name: 'Ratings', settings: { categories } });
    const incompatible = await projectsRepo.create({
      name: 'No feedback forms',
      settings: { categories: { defaultCategoryId: bug.id, categories: [bug] } },
    });
    widgetProfilesRepo.assign(incompatible.id, feedback.id);
    await projectsRepo.create({ name: 'Duplicate' });
    const reports = await projectsRepo.create({ name: 'Reports' });
    const locked = await projectsRepo.create({ name: 'Locked' });
    widgetProfilesRepo.assign(locked.id, feedback.id);

    const access = spyOn(license, 'checkProjectLicense').mockImplementation((id) =>
      id === locked.id ? Result.fail('Read-only', 'PROJECT_NOT_LICENSED') : Result.ok(undefined)
    );
    const resolve = spyOn(widgetProfilesService, 'resolveForProject');
    try {
      const page = Result.unwrap(
        await feedbackDashboardService.submissions({ status: 'new', page: 1 })
      );
      expect(page.collection).toEqual({
        hasProjects: true,
        ratingsProjectId: ratings.id,
        feedbackProjectId: first.id,
      });
      expect(resolve.mock.calls.map(([project]) => project.id)).toEqual([
        reports.id,
        incompatible.id,
        ratings.id,
        first.id,
      ]);
      widgetProfilesRepo.assign(reports.id, feedback.id);
      const next = Result.unwrap(await feedbackDashboardService.overview({ range: 7 }, NOW));
      expect(next.collection).toEqual({
        hasProjects: true,
        ratingsProjectId: reports.id,
        feedbackProjectId: reports.id,
      });
    } finally {
      resolve.mockRestore();
      access.mockRestore();
    }
  });

  it('uses the loaded settings for historical labels without reading projects again', async () => {
    const rating = toCategoryCatalog().categories.find((item) => item.id === 'rating');
    if (!rating) throw new Error('Missing rating preset');
    const archive = { ...rating, id: 'legacy', label: 'Archived survey', archived: true };
    projectsRepo.mutateSettings(projectId, () => ({ archivedCategories: [archive] }));
    const other = await projectsRepo.create({
      name: 'Custom',
      settings: {
        categories: { defaultCategoryId: rating.id, categories: [{ ...rating, label: 'Local' }] },
      },
    });
    for (const [id, category] of [
      [projectId, archive],
      [other.id, rating],
    ] as const) {
      await reportsRepo.create({
        projectId: id,
        title: 'Survey',
        originalCategoryId: category.id,
        originalCategoryPreset: 'rating',
        originalCategoryLabel: 'Old name',
        originalDestination: 'feedback',
        metadata,
      });
    }
    const lookup = spyOn(projectsRepo, 'findById');
    try {
      const all = Result.unwrap(await feedbackDashboardService.overview({ range: 7 }, NOW));
      expect(lookup).not.toHaveBeenCalled();
      expect(all.categoryOptions).toEqual([
        { id: archive.id, label: archive.label, projectId },
        { id: rating.id, label: rating.label, projectId: undefined },
      ]);
      const local = Result.unwrap(
        await feedbackDashboardService.overview({ range: 7, projectId: other.id }, NOW)
      );
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(local.categoryOptions).toEqual([
        { id: rating.id, label: 'Local', projectId: other.id },
      ]);
    } finally {
      lookup.mockRestore();
    }
  });
});

describe('history from before gamification', () => {
  it('counts all past work as soon as gamification is turned on', async () => {
    const me = await createUser('Alex', 'admin');
    await resolveAfter(me, 'high', 40 * DAY, 3);
    await createReport({
      priority: 'medium',
      status: 'resolved',
      createdAt: ago(400 * DAY),
      resolvedAt: ago(300 * DAY),
      resolvedBy: me.id,
    });
    const messaged = await createReport({ createdAt: ago(200 * DAY) });
    getDb().run(
      "INSERT INTO report_messages (id, report_id, user_id, body, created_at, author_kind, author_name) VALUES (?, ?, ?, ?, ?, 'staff', 'Alex')",
      [randomUUID(), messaged, me.id, 'Old message', ago(200 * DAY)]
    );

    const before = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!before.success) throw new Error(before.error);
    expect(before.value.gamification).toBeNull();

    await gamificationService.update({ enabled: true });
    const after = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!after.success) throw new Error(after.error);
    const game = after.value.gamification;

    // 30 for the high report, 20 for the report resolved before history existed, 5 for the message
    expect(game?.xp).toBe(55);
    expect(game?.achievements.find((item) => item.id === 'hatchling')?.unlockedAt).toBe(
      ago(300 * DAY)
    );
    expect(game?.achievements.find((item) => item.id === 'cricket')?.current).toBe(1);
  });
});

describe('gamificationService.getTeam', () => {
  it('ranks people by XP in the chosen period and hides anyone who does not take part', async () => {
    const alex = await createUser('Alex', 'admin');
    const sam = await createUser('Sam', 'editor');
    const jordan = await createUser('Jordan', 'editor');
    await createUser('Mia', 'viewer');
    await resolveAfter(alex, 'highest', 200 * DAY, 3);
    await resolveAfter(alex, 'highest', 190 * DAY, 3);
    await resolveAfter(alex, 'highest', 20 * DAY, 3);
    await resolveAfter(alex, 'highest', 15 * DAY, 3);
    await resolveAfter(sam, 'highest', 60 * DAY, 3);
    await resolveAfter(sam, 'highest', 61 * DAY, 3);
    await resolveAfter(sam, 'highest', 62 * DAY, 3);
    await resolveAfter(sam, 'medium', 2 * DAY, 3);
    await resolveAfter(jordan, 'high', 2 * DAY, 3);
    await gamificationService.update({ enabled: true });
    const jordanUser = await usersRepo.findById(jordan.id);
    if (!jordanUser) throw new Error('missing user');
    await gamificationService.setOptOut(jordanUser, true);

    const rank = async (period: '30d' | '90d' | 'all') => {
      const result = await gamificationService.getTeam(alex, period, NOW);
      if (!result.success) throw new Error(result.error);
      expect(result.value.ranking).toBe(true);
      expect(result.value.period).toBe(period);
      return result.value.members.map((member) => [member.name, member.periodXp, member.xp]);
    };
    expect(await rank('30d')).toEqual([
      ['Alex', 100, 200],
      ['Sam', 20, 170],
    ]);
    expect(await rank('90d')).toEqual([
      ['Sam', 170, 170],
      ['Alex', 100, 200],
    ]);
    expect(await rank('all')).toEqual([
      ['Alex', 200, 200],
      ['Sam', 170, 170],
    ]);

    await gamificationService.update({ showRanking: false });
    const listed = await gamificationService.getTeam(sam, '90d', NOW);
    if (!listed.success) throw new Error(listed.error);
    expect(listed.value.ranking).toBe(false);
    expect(listed.value.members.map((member) => member.name)).toEqual(['Alex', 'Sam']);
  });

  it('refuses people who do not take part themselves', async () => {
    const viewer = await createUser('Mia', 'viewer');
    await gamificationService.update({ enabled: true });
    const result = await gamificationService.getTeam(viewer, '30d', NOW);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.code).toBe('FORBIDDEN');
  });
});

describe('gamificationService', () => {
  it('stores the workspace switch and per-user switches', async () => {
    const alex = await createUser('Alex', 'admin');
    const jordan = await createUser('Jordan', 'editor');

    const initial = await gamificationService.getSettings();
    if (!initial.success) throw new Error(initial.error);
    expect(initial.value.enabled).toBe(false);
    expect(initial.value.users.every((user) => user.enabled)).toBe(true);

    const updated = await gamificationService.update({
      enabled: true,
      users: { [jordan.id]: false },
    });
    if (!updated.success) throw new Error(updated.error);
    expect(updated.value.enabled).toBe(true);
    expect(updated.value.users.map((user) => [user.name, user.enabled])).toEqual([
      ['Alex', true],
      ['Jordan', false],
    ]);
    expect(alex.gamificationEnabled).toBe(true);
  });

  it('starts with users allowed to opt out and new users turned on', async () => {
    const result = await gamificationService.getSettings();
    if (!result.success) throw new Error(result.error);
    expect(result.value).toMatchObject({ newUsersDefault: true, allowOptOut: true });
  });

  it('lets users opt out only while the workspace allows it', async () => {
    await createUser('Alex', 'admin');
    await gamificationService.update({ enabled: true });
    const alex = await usersRepo.findByEmail('alex@example.com');
    if (!alex) throw new Error('missing user');

    const optedOut = await gamificationService.setOptOut(alex, true);
    expect(optedOut.success && optedOut.value).toEqual({
      available: true,
      canOptOut: true,
      optedOut: true,
      active: false,
    });
    const reloaded = await usersRepo.findById(alex.id);
    if (!reloaded) throw new Error('missing user');
    expect(await gamificationService.isActiveFor(reloaded)).toEqual(Result.ok(false));
    const settings = await gamificationService.getSettings();
    if (!settings.success) throw new Error(settings.error);
    expect(settings.value.users.find((user) => user.id === alex.id)?.optedOut).toBe(true);
    const preferences = await userPreferencesService.get(alex.id);
    expect(preferences.success && preferences.value.gamificationOptedOut).toBe(true);

    await gamificationService.update({ allowOptOut: false });
    expect(await gamificationService.isActiveFor(reloaded)).toEqual(Result.ok(true));
    const refused = await gamificationService.setOptOut(reloaded, false);
    expect(refused.success).toBe(false);
    if (!refused.success) expect(refused.code).toBe('FORBIDDEN');
  });

  it('never lets viewers or turned-off users change their own switch', async () => {
    const viewer = await createUser('Mia', 'viewer');
    await gamificationService.update({ enabled: true });
    const result = await gamificationService.setOptOut(viewer, true);
    expect(result.success).toBe(false);
  });

  it('applies the new-user default only when it is off', async () => {
    const first = await createUser('Alex', 'admin');
    await gamificationService.applyNewUserDefault(first.id);
    expect((await usersRepo.findById(first.id))?.gamificationEnabled).toBe(true);

    await gamificationService.update({ newUsersDefault: false });
    const second = await createUser('Jordan', 'editor');
    await gamificationService.applyNewUserDefault(second.id);
    expect((await usersRepo.findById(second.id))?.gamificationEnabled).toBe(false);
  });

  it('rejects unknown users', async () => {
    const result = await gamificationService.update({ users: { nobody: true } });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.code).toBe('NOT_FOUND');
  });
});

describe('levelFor boundaries', () => {
  it('reaches a level at exactly its XP and not one point before', () => {
    expect(levelFor(99).level).toBe(1);
    expect(levelFor(100).level).toBe(2);
    expect(levelFor(249).level).toBe(2);
    expect(levelFor(250).level).toBe(3);
    expect(levelFor(9_999).level).toBe(9);
    expect(levelFor(10_000)).toEqual({ level: 10, levelStartXp: 10000, nextLevelXp: null });
  });
});

describe('early resolve clock', () => {
  const base = {
    createdAt: '2026-10-01T00:00:00.000Z',
    resolvedAt: '2026-11-01T10:00:00.000Z',
  };

  it('counts from the first assignment, so handing a report back and forth does not restart it', () => {
    expect(resolvedEarly({ ...base, firstAssignedAt: '2026-11-01T09:00:00.000Z' })).toBe(true);
    expect(resolvedEarly({ ...base, firstAssignedAt: '2026-11-01T08:59:59.000Z' })).toBe(false);
    expect(resolvedEarly({ ...base, firstAssignedAt: '2026-10-20T10:00:00.000Z' })).toBe(false);
  });

  it('counts from arrival when the report was never assigned', () => {
    expect(resolvedEarly({ ...base, firstAssignedAt: null })).toBe(false);
    expect(
      resolvedEarly({
        createdAt: '2026-11-01T09:30:00.000Z',
        resolvedAt: '2026-11-01T10:00:00.000Z',
        firstAssignedAt: null,
      })
    ).toBe(true);
  });

  it('gives no double XP for self-assigning an old report that someone else got first', async () => {
    const me = await createUser('Alex', 'admin');
    const other = await createUser('Sam', 'editor');
    const id = await createReport({
      priority: 'highest',
      status: 'resolved',
      createdAt: ago(30 * DAY),
      resolvedAt: ago(DAY - 10 * 60_000),
      resolvedBy: me.id,
      assignedTo: me.id,
    });
    addHistory(id, other.id, 'assignee_changed', null, other.id, ago(20 * DAY));
    addHistory(id, me.id, 'assignee_changed', other.id, me.id, ago(DAY));
    addHistory(id, me.id, 'status_changed', 'open', 'resolved', ago(DAY - 10 * 60_000));
    await gamificationService.update({ enabled: true });

    const result = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.gamification?.xp).toBe(50);
    expect(
      result.value.gamification?.achievements.find((item) => item.id === 'firefly')?.unlockedAt
    ).toBeUndefined();
  });
});

describe('achievement rules', () => {
  let sequence = 0;

  function row(overrides: Partial<UserResolutionRow> = {}): UserResolutionRow {
    sequence++;
    const resolvedAt = new Date(Date.parse('2026-11-02T00:00:00.000Z') + sequence * HOUR);
    return {
      userId: 'u1',
      reportId: `r${sequence}`,
      projectId: 'p1',
      priority: 'medium',
      createdAt: new Date(resolvedAt.getTime() - 10 * HOUR).toISOString(),
      resolvedAt: resolvedAt.toISOString(),
      assignedAt: null,
      firstAssignedAt: null,
      ...overrides,
    };
  }

  // Builds the least data that meets an achievement, given how many qualifying events there are
  const scenarios: Record<
    AchievementId,
    (count: number) => { rows: UserResolutionRow[]; messages: ReporterMessageRow[] }
  > = {
    hatchling: (count) => ({ rows: Array.from({ length: count }, () => row()), messages: [] }),
    butterfly: (count) => ({ rows: Array.from({ length: count }, () => row()), messages: [] }),
    firefly: (count) => ({
      rows: Array.from({ length: count }, () => {
        const fast = row({ priority: 'highest' });
        return {
          ...fast,
          firstAssignedAt: new Date(Date.parse(fast.resolvedAt) - 4 * HOUR).toISOString(),
        };
      }),
      messages: [],
    }),
    dragonfly: (count) => ({
      rows: Array.from({ length: count }, () => {
        const fast = row();
        return {
          ...fast,
          firstAssignedAt: new Date(Date.parse(fast.resolvedAt) - HOUR).toISOString(),
        };
      }),
      messages: [],
    }),
    stag_beetle: (count) => ({
      rows: Array.from({ length: count }, (_, index) =>
        row({ priority: index % 2 === 0 ? 'highest' : 'high' })
      ),
      messages: [],
    }),
    honeybee: (count) => ({
      rows: Array.from({ length: count }, (_, index) =>
        row({ resolvedAt: new Date(Date.UTC(2026, index, 10, 10)).toISOString() })
      ),
      messages: [],
    }),
    web_weaver: (count) => ({
      rows: Array.from({ length: count }, (_, projectIndex) =>
        Array.from({ length: WEB_WEAVER_BUGS_PER_PROJECT }, () =>
          row({ projectId: `p${projectIndex}` })
        )
      ).flat(),
      messages: [],
    }),
    cricket: (count) => ({
      rows: [],
      messages: Array.from({ length: count }, (_, index) => ({
        userId: 'u1',
        reportId: `m${index}`,
        at: new Date(Date.UTC(2026, 10, 2, index)).toISOString(),
      })),
    }),
  };

  for (const id of ACHIEVEMENT_IDS) {
    it(`unlocks ${id} at its target and not one short of it`, () => {
      const target = ACHIEVEMENT_TARGETS[id];
      const progressFor = (count: number) => {
        sequence = 0;
        const { rows, messages } = scenarios[id](count);
        return buildProgress(rows, messages).achievements.find((item) => item.id === id);
      };
      expect(progressFor(target)?.unlockedAt).toBeDefined();
      expect(progressFor(target - 1)).toMatchObject({ current: target - 1, unlockedAt: undefined });
    });
  }

  it('does not count a fast resolution of a non-highest report towards Firefly', () => {
    const fast = row({ priority: 'high' });
    const progress = buildProgress([{ ...fast, firstAssignedAt: fast.resolvedAt }]);
    expect(progress.achievements.find((item) => item.id === 'firefly')?.current).toBe(0);
  });

  it('counts resolutions within the 60-minute limit towards Dragonfly and skips slower ones', () => {
    const onTime = row();
    const late = row();
    const progress = buildProgress([
      { ...onTime, firstAssignedAt: new Date(Date.parse(onTime.resolvedAt) - HOUR).toISOString() },
      {
        ...late,
        firstAssignedAt: new Date(Date.parse(late.resolvedAt) - HOUR - 1000).toISOString(),
      },
    ]);
    expect(progress.achievements.find((item) => item.id === 'dragonfly')?.current).toBe(1);
  });
});

describe('resolving a report that is already resolved', () => {
  it('keeps who resolved it and when', async () => {
    const first = await createUser('Alex', 'admin');
    const second = await createUser('Sam', 'editor');
    const id = await createReport({ createdAt: ago(3 * DAY) });

    await reportsRepo.update(id, { status: 'resolved', resolvedBy: first.id });
    const resolved = await reportsRepo.findById(id);
    await reportsRepo.update(id, { status: 'resolved', resolvedBy: second.id });
    const again = await reportsRepo.findById(id);

    expect(again?.resolvedBy).toBe(first.id);
    expect(again?.resolvedAt).toBe(resolved?.resolvedAt);
  });

  it('keeps when a closed report was closed', async () => {
    const id = await createReport({ createdAt: ago(3 * DAY) });
    await reportsRepo.update(id, { status: 'closed' });
    const closed = await reportsRepo.findById(id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await reportsRepo.update(id, { status: 'closed' });
    expect((await reportsRepo.findById(id))?.closedAt).toBe(closed?.closedAt);
  });

  it('still records a new resolver after the report was reopened', async () => {
    const first = await createUser('Alex', 'admin');
    const second = await createUser('Sam', 'editor');
    const id = await createReport({ createdAt: ago(3 * DAY) });
    await reportsRepo.update(id, { status: 'resolved', resolvedBy: first.id });
    await reportsRepo.update(id, { status: 'open' });
    await reportsRepo.update(id, { status: 'resolved', resolvedBy: second.id });
    expect((await reportsRepo.findById(id))?.resolvedBy).toBe(second.id);
  });
});

describe('personal resolve time', () => {
  it('counts reports resolved without being assigned, timed from their arrival', async () => {
    const me = await createUser('Alex', 'admin');
    const id = await createReport({
      status: 'resolved',
      createdAt: ago(2 * DAY + 5 * HOUR),
      resolvedAt: ago(2 * DAY),
      resolvedBy: me.id,
    });
    addHistory(id, me.id, 'status_changed', 'open', 'resolved', ago(2 * DAY));

    const result = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.resolveTime.resolvedLast30Days).toBe(1);
    expect(result.value.resolveTime.medianHours).toBe(5);
  });

  it('hides team figures when fewer than three people resolved reports', async () => {
    const me = await createUser('Alex', 'admin');
    const teammate = await createUser('Sam', 'editor');
    await resolveAfter(me, 'medium', 3 * DAY, 4);
    await resolveAfter(teammate, 'medium', 3 * DAY, 30);

    const result = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.resolveTime.medianHours).toBe(4);
    expect(result.value.resolveTime.teamMedianHours).toBeNull();
    expect(result.value.resolveTime.weekly.every((week) => week.team === null)).toBe(true);
    expect(result.value.resolveTime.byPriority.every((row) => row.team === null)).toBe(true);
  });

  it('leaves people who opted out or were turned off out of the team figures', async () => {
    const me = await createUser('Alex', 'admin');
    const sam = await createUser('Sam', 'editor');
    const kim = await createUser('Kim', 'editor');
    const lee = await createUser('Lee', 'editor');
    await resolveAfter(me, 'medium', 3 * DAY, 2);
    await resolveAfter(sam, 'medium', 3 * DAY, 4);
    await resolveAfter(kim, 'medium', 3 * DAY, 6);
    await resolveAfter(lee, 'medium', 5 * DAY, 50);
    await gamificationService.update({ enabled: true });

    const all = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!all.success) throw new Error(all.error);
    expect(all.value.resolveTime.teamMedianHours).toBe(5);

    await gamificationService.setOptOut(lee, true);
    const withoutLee = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!withoutLee.success) throw new Error(withoutLee.error);
    expect(withoutLee.value.resolveTime.teamMedianHours).toBe(4);

    await gamificationService.update({ users: { [kim.id]: false } });
    const tooFew = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!tooFew.success) throw new Error(tooFew.error);
    expect(tooFew.value.resolveTime.teamMedianHours).toBeNull();
  });
});

describe('XP for resolving open reports', () => {
  it('shows base XP, double XP inside the early window, and none for a report resolved before', async () => {
    const me = await createUser('Alex', 'admin');
    await gamificationService.update({ enabled: true });
    const waiting = await createReport({
      priority: 'high',
      createdAt: ago(3 * DAY),
      assignedTo: me.id,
    });
    addHistory(waiting, me.id, 'assignee_changed', null, me.id, ago(2 * DAY));
    const fresh = await createReport({
      priority: 'high',
      createdAt: ago(30 * 60_000),
      assignedTo: me.id,
    });
    const again = await createReport({
      priority: 'high',
      createdAt: ago(10 * DAY),
      assignedTo: me.id,
    });
    addHistory(again, me.id, 'status_changed', 'open', 'resolved', ago(5 * DAY));
    addHistory(again, me.id, 'status_changed', 'resolved', 'open', ago(4 * DAY));

    const result = await dashboardService.getPersonal(me, 'UTC', NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.resolveXp).toEqual({ [waiting]: 30, [fresh]: 60, [again]: 0 });
  });
});

describe('overview edge cases', () => {
  it('lists the most urgent reports first even when older, lower ones fill the limit', async () => {
    for (let index = 0; index < 10; index++) {
      await createReport({
        title: `Stale ${index}`,
        priority: 'lowest',
        createdAt: ago(60 * DAY),
        updatedAt: ago((40 + index) * DAY),
      });
    }
    await createReport({
      title: 'Stale and urgent',
      priority: 'highest',
      createdAt: ago(60 * DAY),
      updatedAt: ago(20 * DAY),
      assignedTo: (await createUser('Alex', 'admin')).id,
    });

    const result = await dashboardService.getOverview({ projectId, range: 30 }, NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.needsAttentionTotal).toBe(11);
    expect(result.value.needsAttention).toHaveLength(10);
    expect(result.value.needsAttention[0]?.title).toBe('Stale and urgent');
  });

  it('keeps locked reports readable outside the dashboard but excludes them from dashboard totals and lists', async () => {
    await createReport({ createdAt: ago(DAY) });
    const locked = await projectsRepo.create({ name: 'Locked' });
    const item = await reportsRepo.create({
      projectId: locked.id,
      metadata,
      title: 'Locked report',
      priority: 'highest',
    });
    addHistory(item.id, null, 'created', null, null, ago(DAY));
    const access = spyOn(license, 'checkProjectLicense').mockImplementation((id) =>
      id === locked.id ? Result.fail('Read-only', 'PROJECT_NOT_LICENSED') : Result.ok(undefined)
    );
    try {
      const overview = Result.unwrap(
        await dashboardService.getOverview({ range: 'all' }, Date.now() + DAY)
      );
      expect(overview.kpis.created.value).toBe(1);
      expect(overview.kpis.backlog.value).toBe(1);
      expect(overview.needsAttention.some((entry) => entry.id === item.id)).toBe(false);
      expect(overview.activity.some((entry) => entry.reportId === item.id)).toBe(false);
      expect(
        await dashboardService.getOverview({ range: 7, projectId: locked.id }, NOW)
      ).toMatchObject({ success: false, code: 'NOT_FOUND' });
      expect(Result.unwrap(await reportsService.list({ dashboard: true })).total).toBe(1);
      expect(Result.unwrap(await reportsService.list({})).total).toBe(2);
    } finally {
      access.mockRestore();
    }
  });

  it('leaves out reports of deleted projects', async () => {
    await createReport({ createdAt: ago(DAY) });
    await projectsRepo.delete(projectId);

    const result = await dashboardService.getOverview({ range: 7 }, NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.kpis.backlog.value).toBe(0);
    expect(result.value.kpis.created.value).toBe(0);
    expect(result.value.activity).toEqual([]);
  });

  it('sends assignees without their email address', async () => {
    const editor = await createUser('Priya', 'editor');
    await createReport({
      createdAt: ago(30 * DAY),
      updatedAt: ago(30 * DAY),
      assignedTo: editor.id,
    });
    const result = await dashboardService.getOverview({ projectId, range: 30 }, NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.needsAttention[0]?.assignee).toEqual({
      id: editor.id,
      name: 'Priya',
      avatarUrl: undefined,
    });
  });

  it('tells widget activity apart from activity of deleted users', async () => {
    const editor = await createUser('Priya', 'editor');
    const widget = await createReport({ title: 'From widget', createdAt: ago(2 * DAY) });
    addHistory(widget, null, 'created', null, null, ago(2 * DAY));
    addHistory(widget, null, 'assignee_changed', null, editor.id, ago(2 * DAY - 1000));
    addHistory(widget, null, 'status_changed', 'open', 'resolved', ago(DAY));
    addHistory(widget, editor.id, 'priority_changed', 'medium', 'high', ago(HOUR));

    const result = await dashboardService.getOverview({ projectId, range: 7 }, NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.activity.map((item) => [item.action, item.actor])).toEqual([
      ['priority_changed', 'user'],
      ['status_changed', 'deleted_user'],
      ['assignee_changed', 'widget'],
      ['created', 'widget'],
    ]);
  });

  it('uses System for portal creation while keeping deleted staff attribution', async () => {
    const id = await createReport({ title: 'Portal feedback', createdAt: ago(2 * DAY) });
    getDb().run("UPDATE reports SET source = 'portal' WHERE id = ?", [id]);
    addHistory(id, null, 'created', null, null, ago(2 * DAY));
    addHistory(id, null, 'assignee_changed', null, 'assignee', ago(2 * DAY - 1000));
    addHistory(id, null, 'assignee_changed', null, 'assignee', ago(DAY + 1000));
    addHistory(id, null, 'status_changed', 'open', 'resolved', ago(DAY));
    const result = Result.unwrap(await dashboardService.getOverview({ projectId, range: 7 }, NOW));
    expect(result.activity.map(({ action, actor }) => ({ action, actor }))).toEqual([
      { action: 'status_changed', actor: 'deleted_user' },
      { action: 'assignee_changed', actor: 'deleted_user' },
      { action: 'assignee_changed', actor: 'system' },
      { action: 'created', actor: 'system' },
    ]);
  });

  it.each(['widget', 'manual', 'portal'] as const)(
    'uses a neutral actor for ownership without staff on a %s report',
    async (source) => {
      const editor = await createUser('Priya', 'editor');
      const reportId = await createReport({ title: 'Owned report', createdAt: ago(2 * DAY) });
      getDb().run('UPDATE reports SET source = ? WHERE id = ?', [source, reportId]);
      addHistory(reportId, null, 'owner_assigned', null, 'reporter', ago(HOUR));
      addHistory(reportId, editor.id, 'owner_assigned', null, 'reporter', ago(2 * HOUR));
      const result = await dashboardService.getOverview({ projectId, range: 7 }, NOW);
      if (!result.success) throw new Error(result.error);
      expect(
        result.value.activity.map(({ action, actor, userId }) => ({ action, actor, userId }))
      ).toEqual([
        { action: 'owner_assigned', actor: 'system', userId: undefined },
        { action: 'owner_assigned', actor: 'user', userId: editor.id },
      ]);
    }
  );
});

describe('dashboardRepo.listTimeline', () => {
  it('uses both named time indexes for busy windows and falls back for dense or narrow scopes', async () => {
    const { dashboardRepo } = await import('../src/database/repositories/dashboard.repo');
    const { DEFAULT_WORKFLOW_SCOPE } = await import('../src/database/workflow-sql');
    const db = getDb();
    const old = ago(60 * DAY);
    const since = ago(30 * DAY);
    db.run(
      `WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM seq WHERE n < 8500)
       INSERT INTO reports (id, project_id, title, metadata, created_at, status, resolved_at, closed_at)
       SELECT 'busy-' || n, ?1, 'History', '{}', ?2,
              CASE WHEN n <= 2500 THEN 'closed' ELSE 'resolved' END,
              CASE WHEN n > 5000 THEN ?2 WHEN n > 2500 THEN ?3 END,
              CASE WHEN n <= 2500 THEN ?3 END FROM seq`,
      [projectId, old, since]
    );
    const query = spyOn(db, 'query');
    try {
      const timeline = (start: string, source?: ReportSource) => {
        query.mockClear();
        const rows = dashboardRepo.listTimeline(
          { projectIds: [projectId], source },
          start,
          DEFAULT_WORKFLOW_SCOPE
        );
        const sql = query.mock.calls.at(-1)![0];
        return { rows, sql };
      };
      const busy = timeline(since);
      expect(busy.rows).toHaveLength(5000);
      expect(busy.sql).toContain('INDEXED BY idx_reports_resolved_at');
      expect(busy.sql).toContain('INDEXED BY idx_reports_closed_at');

      const filtered = timeline(since, 'manual');
      expect(filtered.rows).toHaveLength(0);
      expect(filtered.sql).not.toContain('INDEXED BY');
      const dense = timeline(old);
      expect(dense.rows).toHaveLength(8500);
      expect(dense.sql).not.toContain('INDEXED BY');
    } finally {
      query.mockRestore();
    }
  });

  it('keeps resolution precedence and distinct reports in sparse and dense windows', async () => {
    const { dashboardRepo } = await import('../src/database/repositories/dashboard.repo');
    const { DEFAULT_WORKFLOW_SCOPE } = await import('../src/database/workflow-sql');
    const db = getDb();
    const old = ago(60 * DAY);
    const since = ago(30 * DAY);
    const recent = ago(DAY);
    db.run(
      `INSERT INTO reports (id, project_id, title, metadata, created_at, status, resolved_at, closed_at)
       VALUES ('resolved', ?1, 'Resolved', '{}', ?2, 'resolved', ?3, NULL),
              ('closed', ?1, 'Closed', '{}', ?2, 'closed', NULL, ?3),
              ('both', ?1, 'Both', '{}', ?2, 'closed', ?2, ?4),
              ('reopened', ?1, 'Reopened', '{}', ?2, 'open', ?4, NULL),
              ('overlap', ?1, 'Overlap', '{}', ?3, 'closed', ?3, ?4)`,
      [projectId, old, since, recent]
    );
    const timeline = () => dashboardRepo.listTimeline([projectId], since, DEFAULT_WORKFLOW_SCOPE);
    const expected = [
      { createdAt: old, doneAt: since },
      { createdAt: old, doneAt: since },
      { createdAt: since, doneAt: since },
    ];
    const sorted = () => timeline().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    expect(sorted()).toEqual(expected);

    db.run(
      `WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM seq WHERE n < 300)
       INSERT INTO reports (id, project_id, title, metadata, created_at, status, resolved_at)
       SELECT 'history-' || n, ?, 'History', '{}', ?, 'resolved', ? FROM seq`,
      [projectId, old, old]
    );
    expect(sorted()).toEqual(expected);
    const custom = structuredClone(DEFAULT_WORKFLOW_SCOPE.fallback);
    custom.statuses = custom.statuses.filter((status) => status.id !== 'closed');
    const workflows = { ...DEFAULT_WORKFLOW_SCOPE, byProject: new Map([[projectId, custom]]) };
    const customRows = dashboardRepo.listTimeline(projectId, since, workflows);
    expect(customRows).toHaveLength(2);
    expect(customRows).toContainEqual({ createdAt: old, doneAt: since });
    expect(customRows).toContainEqual({ createdAt: since, doneAt: null });

    db.run("UPDATE reports SET resolved_at = ? WHERE id LIKE 'history-%'", [recent]);
    const dense = timeline();
    expect(dense.filter((row) => row.doneAt === recent)).toHaveLength(300);
    expect(dense).toHaveLength(303);
  });
});

describe('time zones', () => {
  it('puts a report on the calendar day of the requested time zone', async () => {
    await createReport({ createdAt: '2026-11-05T23:30:00.000Z' });
    const dayOf = async (timeZone: string) => {
      const result = await dashboardService.getOverview({ projectId, range: 7, timeZone }, NOW);
      if (!result.success) throw new Error(result.error);
      return result.value.intake.filter((day) => day.created > 0).map((day) => day.date);
    };
    expect(await dayOf('UTC')).toEqual(['2026-11-05']);
    expect(await dayOf('Asia/Tokyo')).toEqual(['2026-11-06']);
    expect(await dayOf('America/Los_Angeles')).toEqual(['2026-11-05']);
  });

  it('keeps day boundaries right across a daylight saving change', async () => {
    // New York leaves daylight saving time on 2026-11-01
    await createReport({ createdAt: '2026-11-01T04:30:00.000Z' });
    await createReport({ createdAt: '2026-11-02T04:30:00.000Z' });
    const result = await dashboardService.getOverview(
      { projectId, range: 7, timeZone: 'America/New_York' },
      NOW
    );
    if (!result.success) throw new Error(result.error);
    expect(result.value.intake.find((day) => day.date === '2026-11-01')?.created).toBe(2);
  });

  it('falls back to UTC for an unknown time zone', async () => {
    await createReport({ createdAt: '2026-11-05T23:30:00.000Z' });
    const result = await dashboardService.getOverview(
      { projectId, range: 7, timeZone: 'Not/AZone' },
      NOW
    );
    if (!result.success) throw new Error(result.error);
    expect(result.value.intake.find((day) => day.date === '2026-11-05')?.created).toBe(1);
  });

  it('reports no change instead of a broken trend for a new workspace', async () => {
    await createReport({ createdAt: ago(DAY) });
    const result = await dashboardService.getOverview({ projectId, range: 7 }, NOW);
    if (!result.success) throw new Error(result.error);
    expect(result.value.kpis.created).toMatchObject({ value: 1, previous: 0 });
    expect(result.value.kpis.resolveHours).toMatchObject({ value: null, previous: null });
  });
});
