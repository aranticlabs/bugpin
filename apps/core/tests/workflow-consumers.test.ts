import { describe, it, expect, beforeAll, beforeEach, afterAll, mock, spyOn } from 'bun:test';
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
import { DEFAULT_WORKFLOW_SCOPE } from '../src/database/workflow-sql';
import { gamificationRepo } from '../src/database/repositories/gamification.repo';
import { dashboardService } from '../src/services/dashboard.service';
import { buildProgress, xpForPriority } from '../src/services/gamification.service';
import { emailService } from '../src/services/email.service';
import { prioritiesService } from '../src/services/priorities.service';
import { reportsService } from '../src/services/reports.service';
import { workspaceViewsService } from '../src/services/workspace-views.service';
import { workflowService } from '../src/services/workflow.service';
import { getPriorityLabel, getStatusLabel } from '../src/i18n/labels';
import {
  DEFAULT_PRIORITY_SETTINGS,
  DEFAULT_WORKFLOW_SETTINGS,
  type PrioritySettings,
  type Report,
  type ReportMetadata,
  type User,
  type WorkflowSettings,
  type WorkflowStatus,
} from '../../../packages/shared/src/types';

const originalConfig = { ...config };
let tempDir = '';

const NOW = Date.now();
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

const customPriorities: PrioritySettings = {
  priorities: [
    { id: 'p0', label: 'P0', color: 'red', icon: 'flame' },
    { id: 'p1', label: 'P1', color: 'orange', icon: 'arrow-up' },
    { id: 'p2', label: 'P2', color: 'amber', icon: 'minus' },
    { id: 'p3', label: 'P3', color: 'slate', icon: 'arrow-down' },
  ],
  defaultPriorityId: 'p2',
};

function customWorkflow(statuses: WorkflowStatus[]): WorkflowSettings {
  return {
    ...DEFAULT_WORKFLOW_SETTINGS,
    statuses,
    initialStatusId: statuses[0]!.id,
    transitions: statuses.map((status) => ({
      id: `any_to_${status.id}`,
      from: 'any',
      to: status.id,
    })),
  };
}

// `review` is done in one project and still active in the other, so a union of IDs across
// projects would count it wrong in one of them.
const shippingWorkflow = customWorkflow([
  { id: 'triage', label: 'Triage', category: 'open', color: 'sky', icon: 'circle-dot' },
  { id: 'shipped', label: 'Shipped', category: 'resolved', color: 'green', icon: 'flag' },
  { id: 'review', label: 'Reviewed', category: 'resolved', color: 'emerald', icon: 'eye' },
  { id: 'dropped', label: 'Dropped', category: 'closed', color: 'slate', icon: 'archive' },
]);
const reviewWorkflow = customWorkflow([
  { id: 'todo', label: 'To do', category: 'open', color: 'sky', icon: 'circle-dot' },
  { id: 'review', label: 'In review', category: 'open', color: 'violet', icon: 'eye' },
  { id: 'done', label: 'Done', category: 'resolved', color: 'green', icon: 'circle-check' },
]);

let shippingProjectId = '';
let reviewProjectId = '';
let user: User;

interface ReportFixture {
  projectId: string;
  status: string;
  priority?: string;
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  assignedTo?: string;
}

async function createReport(fixture: ReportFixture): Promise<string> {
  const report = await reportsRepo.create({
    projectId: fixture.projectId,
    title: 'Report',
    priority: fixture.priority ?? 'p2',
    metadata,
  });
  getDb().run(
    `UPDATE reports SET status = ?, created_at = ?, updated_at = ?, resolved_at = ?,
       resolved_by = ?, assigned_to = ? WHERE id = ?`,
    [
      fixture.status,
      fixture.createdAt,
      fixture.resolvedAt ?? fixture.createdAt,
      fixture.resolvedAt ?? null,
      fixture.resolvedBy ?? null,
      fixture.assignedTo ?? null,
      report.id,
    ]
  );
  return report.id;
}

function addStatusChange(
  reportId: string,
  userId: string,
  from: string,
  to: string,
  at: string
): void {
  getDb().run(
    `INSERT INTO report_history (id, report_id, user_id, action, old_value, new_value, created_at)
     VALUES (?, ?, ?, 'status_changed', ?, ?, ?)`,
    [randomUUID(), reportId, userId, from, to, at]
  );
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-workflow-consumers-'));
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
  db.exec('DELETE FROM reports');
  db.exec('DELETE FROM users');
  db.exec('DELETE FROM projects');
  shippingProjectId = (
    await projectsRepo.create({
      name: 'Shipping',
      settings: { workflow: shippingWorkflow, priorities: customPriorities },
    })
  ).id;
  reviewProjectId = (
    await projectsRepo.create({
      name: 'Review',
      settings: { workflow: reviewWorkflow, priorities: customPriorities },
    })
  ).id;
  user = await usersRepo.create({
    email: 'dev@example.com',
    name: 'Dev',
    passwordHash: 'hash',
    role: 'editor',
  });
});

it('counts promoted feedback on pinned projects using their own workflows', async () => {
  for (const projectId of [shippingProjectId, reviewProjectId]) {
    await workspaceViewsService.pinProject(user.id, projectId);
    await createReport({ projectId, status: 'review', createdAt: ago(DAY) });
  }
  const feedback = await reportsRepo.create({
    projectId: reviewProjectId,
    title: 'Feedback',
    originalDestination: 'feedback',
    priority: 'p2',
    metadata,
  });
  const groups = reportsRepo.countByProjectAndStatus();
  expect(groups.filter((row) => row.projectId === reviewProjectId)).toEqual([
    { projectId: reviewProjectId, status: 'review', count: 1 },
  ]);
  expect(
    reportsRepo.promote(feedback.id, {
      promotedBy: user.id,
      status: 'review',
      priority: 'p2',
      title: feedback.title,
    })
  ).toBe(true);

  const pinned = await workspaceViewsService.listPinnedProjects(user.id);
  expect(pinned.success && pinned.value).toMatchObject([
    { id: shippingProjectId, openReportsCount: 0 },
    { id: reviewProjectId, openReportsCount: 2 },
  ]);
});

describe('dashboard with custom workflows', () => {
  it('counts custom resolved-category statuses as done, per project', async () => {
    await createReport({ projectId: shippingProjectId, status: 'triage', createdAt: ago(3 * DAY) });
    await createReport({
      projectId: shippingProjectId,
      status: 'shipped',
      createdAt: ago(3 * DAY),
      resolvedAt: ago(DAY),
    });
    await createReport({
      projectId: shippingProjectId,
      status: 'review',
      createdAt: ago(3 * DAY),
      resolvedAt: ago(DAY),
    });
    await createReport({ projectId: reviewProjectId, status: 'review', createdAt: ago(2 * DAY) });

    const overview = await dashboardService.getOverview({ range: 7 }, NOW);
    if (!overview.success) throw new Error(overview.error);

    expect(overview.value.kpis.backlog.value).toBe(2);
    expect(overview.value.kpis.resolved.value).toBe(2);
    expect(overview.value.intake.reduce((sum, day) => sum + day.resolved, 0)).toBe(2);
  });

  it('follows the selected project workflow for a project dashboard', async () => {
    await createReport({ projectId: reviewProjectId, status: 'review', createdAt: ago(DAY) });
    await createReport({
      projectId: reviewProjectId,
      status: 'done',
      createdAt: ago(2 * DAY),
      resolvedAt: ago(HOUR),
    });

    const overview = await dashboardService.getOverview(
      { projectId: reviewProjectId, range: 7 },
      NOW
    );
    if (!overview.success) throw new Error(overview.error);

    expect(overview.value.kpis.backlog.value).toBe(1);
    expect(overview.value.kpis.resolved.value).toBe(1);
    expect(Object.keys(overview.value.backlogByPriority)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(overview.value.backlogByPriority.p2).toBe(1);
  });

  it('flags unassigned reports with the top custom priorities and custom reopens', async () => {
    const urgent = await createReport({
      projectId: shippingProjectId,
      status: 'triage',
      priority: 'p1',
      createdAt: ago(DAY),
    });
    await createReport({
      projectId: shippingProjectId,
      status: 'triage',
      priority: 'p3',
      createdAt: ago(DAY),
    });
    const reopened = await createReport({
      projectId: reviewProjectId,
      status: 'todo',
      priority: 'p3',
      createdAt: ago(5 * DAY),
      assignedTo: user.id,
    });
    addStatusChange(reopened, user.id, 'done', 'todo', ago(DAY));
    const notReopened = await createReport({
      projectId: reviewProjectId,
      status: 'todo',
      priority: 'p3',
      createdAt: ago(5 * DAY),
      assignedTo: user.id,
    });
    addStatusChange(notReopened, user.id, 'review', 'todo', ago(DAY));

    const overview = await dashboardService.getOverview({ range: 7 }, NOW);
    if (!overview.success) throw new Error(overview.error);

    expect(
      overview.value.needsAttention.map((item) => ({ id: item.id, reason: item.reason }))
    ).toEqual([
      { id: urgent, reason: 'unassigned' },
      { id: reopened, reason: 'reopened' },
    ]);
    expect(overview.value.needsAttentionTotal).toBe(2);
    expect(overview.value.needsAttention[0]).not.toHaveProperty('priorityRank');
  });
});

describe('open reports across projects', () => {
  it('uses covering indexes for both default and mixed workflow counts', async () => {
    const db = getDb();
    for (const scope of [DEFAULT_WORKFLOW_SCOPE, await workflowService.getProjectScope()]) {
      const queries = spyOn(db, 'query');
      try {
        reportsRepo.getViewCounts(user.id, scope);
        expect(queries.mock.calls).toHaveLength(1);
        const [sql] = queries.mock.calls[0]!;
        const plan = db.prepare<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`).all();
        const reads = plan.filter(({ detail }) => /^(SEARCH|SCAN) reports/.test(detail));
        expect(reads.length).toBeGreaterThan(0);
        for (const { detail } of reads) expect(detail).toContain('USING COVERING INDEX');
      } finally {
        queries.mockRestore();
      }
    }
  });

  it('counts feedback only after promotion without loading report pages', async () => {
    const feedback = await reportsRepo.create({
      projectId: reviewProjectId,
      originalDestination: 'feedback',
      title: 'Feedback',
      metadata,
    });
    const find = spyOn(reportsRepo, 'find');
    try {
      const before = await workspaceViewsService.getViewCounts(user.id);
      expect(before.success && before.value).toEqual({ assignedToMe: 0, unassigned: 0, open: 0 });

      reportsRepo.promote(feedback.id, {
        promotedBy: user.id,
        status: 'review',
        priority: 'p2',
        assignedTo: user.id,
        title: feedback.title,
      });
      await createReport({
        projectId: shippingProjectId,
        status: 'review',
        assignedTo: user.id,
        createdAt: ago(DAY),
      });
      const fallback = await projectsRepo.create({ name: 'Default workflow' });
      await createReport({ projectId: fallback.id, status: 'in_progress', createdAt: ago(DAY) });

      const after = await workspaceViewsService.getViewCounts(user.id);
      expect(after.success && after.value).toEqual({ assignedToMe: 1, unassigned: 1, open: 2 });
      expect(find).not.toHaveBeenCalled();
    } finally {
      find.mockRestore();
    }
  });

  it('judges each report by its own project, in the list and the view counts', async () => {
    const createdAt = ago(DAY);
    const triage = await createReport({
      projectId: shippingProjectId,
      status: 'triage',
      createdAt,
    });
    await createReport({ projectId: shippingProjectId, status: 'review', createdAt });
    const inReview = await createReport({
      projectId: reviewProjectId,
      status: 'review',
      createdAt,
    });
    await createReport({ projectId: reviewProjectId, status: 'done', createdAt });

    const open = await reportsService.list({ statusCategory: 'open' });
    expect(open.success && open.value.data.map((report) => report.id).sort()).toEqual(
      [triage, inReview].sort()
    );
    const reviewColumn = await reportsService.list({ status: ['review'], statusCategory: 'open' });
    expect(reviewColumn.success && reviewColumn.value.data.map((report) => report.id)).toEqual([
      inReview,
    ]);
    const counts = await workspaceViewsService.getViewCounts(user.id);
    expect(counts.success && counts.value).toEqual({ assignedToMe: 0, unassigned: 2, open: 2 });
  });
});

describe('gamification with custom workflows', () => {
  it('credits entering a custom resolved-category status', async () => {
    const shipped = await createReport({
      projectId: shippingProjectId,
      status: 'shipped',
      priority: 'p0',
      createdAt: ago(3 * HOUR),
      resolvedAt: ago(HOUR),
      resolvedBy: user.id,
    });
    addStatusChange(shipped, user.id, 'triage', 'shipped', ago(HOUR));
    const reviewed = await createReport({
      projectId: reviewProjectId,
      status: 'review',
      createdAt: ago(3 * HOUR),
      assignedTo: user.id,
    });
    addStatusChange(reviewed, user.id, 'todo', 'review', ago(HOUR));

    const [wf, prio] = await Promise.all([
      workflowService.getEffectiveForProjects(),
      prioritiesService.getEffectiveForProjects(),
    ]);
    const wfScope = { fallback: wf.global, byProject: wf.byProject };
    const prioScope = { fallback: prio.global, byProject: prio.byProject };
    const resolutions = gamificationRepo.listUserResolutions([user.id], wfScope);

    expect(resolutions.map((row) => row.reportId)).toEqual([shipped]);
    const progress = buildProgress(resolutions, [], prioScope);
    expect(progress.xp).toBe(50);
    expect(progress.achievements.find((item) => item.id === 'firefly')?.current).toBe(1);
    expect(progress.achievements.find((item) => item.id === 'stag_beetle')?.current).toBe(1);

    const open = gamificationRepo.listOpenAssigned(user.id, new Date(NOW).toISOString(), wfScope);
    expect(open.map((row) => row.reportId)).toEqual([reviewed]);
  });

  it('spreads custom priorities over the default XP tiers', () => {
    expect(xpForPriority(customPriorities, 'p0')).toBe(50);
    expect(xpForPriority(customPriorities, 'p3')).toBe(5);
    expect(xpForPriority(DEFAULT_PRIORITY_SETTINGS, 'high')).toBe(30);
    expect(xpForPriority(DEFAULT_PRIORITY_SETTINGS, 'unknown')).toBe(20);
  });
});

describe('email labels with custom workflows', () => {
  it('uses the project workflow label for custom statuses and priorities', async () => {
    const reportId = await createReport({
      projectId: shippingProjectId,
      status: 'shipped',
      priority: 'p1',
      createdAt: ago(HOUR),
    });
    const report = (await reportsRepo.findById(reportId)) as Report;
    const sent: string[] = [];
    const originalSendEmail = emailService.sendEmail;
    emailService.sendEmail = mock(async (options: { html: string }) => {
      sent.push(options.html);
      return { success: true };
    });
    try {
      await emailService.sendStatusChangeNotification([{ email: 'team@example.com' }], {
        report,
        projectName: 'Shipping',
        reportUrl: 'https://example.com/report',
        oldStatus: 'triage',
        newStatus: 'shipped',
      });
      await emailService.sendPriorityChangeNotification([{ email: 'team@example.com' }], {
        report,
        projectName: 'Shipping',
        reportUrl: 'https://example.com/report',
        oldPriority: 'p2',
        newPriority: 'p1',
      });
    } finally {
      emailService.sendEmail = originalSendEmail;
    }

    expect(sent[0]).toContain('Shipped');
    expect(sent[0]).toContain('Triage');
    expect(sent[1]).toContain('P1');
    expect(sent.join('')).not.toContain('undefined');
  });

  it('keeps translations for unchanged built-in labels', () => {
    const renamed: WorkflowSettings = {
      ...DEFAULT_WORKFLOW_SETTINGS,
      statuses: DEFAULT_WORKFLOW_SETTINGS.statuses.map((status) =>
        status.id === 'closed' ? { ...status, label: 'Archived' } : status
      ),
    };
    expect(getStatusLabel('resolved', 'de', renamed)).toBe('Gelöst');
    expect(getStatusLabel('closed', 'de', renamed)).toBe('Archived');
    expect(getStatusLabel('shipped', 'de', shippingWorkflow)).toBe('Shipped');
    expect(getStatusLabel('gone', 'de', shippingWorkflow)).toBe('gone');
    expect(getPriorityLabel('high', 'fr', DEFAULT_PRIORITY_SETTINGS)).toBe('Haute');
    expect(getPriorityLabel('p0', 'fr', customPriorities)).toBe('P0');
  });
});

describe('effective settings for selected projects', () => {
  it('keeps project order and override precedence without parsing unrelated settings', async () => {
    const renamedPriorities = {
      ...customPriorities,
      priorities: customPriorities.priorities.map((item) => ({
        ...item,
        label: `Other ${item.label}`,
      })),
    };
    const tied = await projectsRepo.create(
      { name: 'Tied', settings: { workflow: reviewWorkflow, priorities: renamedPriorities } },
      'a'
    );
    const inactive = await projectsRepo.create({ name: 'Inactive' });
    await projectsRepo.update(inactive.id, { isActive: false });
    const deleted = await projectsRepo.create({ name: 'Deleted' });
    await projectsRepo.delete(deleted.id);
    // Shipping was inserted first, but sorts after the tied project by ID.
    getDb().run('UPDATE projects SET position = 10 WHERE id IN (?, ?)', [
      shippingProjectId,
      tied.id,
    ]);
    getDb().run("UPDATE projects SET settings = 'invalid' WHERE id = ?", [reviewProjectId]);

    const ids = [tied.id, 'missing', deleted.id, shippingProjectId, inactive.id, tied.id];
    const workflows = await workflowService.getEffectiveForProjects(ids);
    const priorities = await prioritiesService.getEffectiveForProjects(ids);
    for (const settings of [workflows, priorities]) {
      expect([...settings.byProject.keys()]).toEqual([inactive.id, shippingProjectId, tied.id]);
      expect(settings.byProject.get(inactive.id)).toBe(settings.global);
    }
    expect(workflows.merged.statuses.find((status) => status.id === 'review')?.label).toBe(
      'Reviewed'
    );
    expect(priorities.merged.priorities.find((priority) => priority.id === 'p0')?.label).toBe('P0');
  });

  it('distinguishes no requested projects from all non-deleted projects', async () => {
    await projectsRepo.delete(reviewProjectId);
    for (const service of [workflowService, prioritiesService]) {
      const empty = await service.getEffectiveForProjects([]);
      expect(empty.byProject.size).toBe(0);
      expect(empty.merged).toEqual(empty.global);
      const all = await service.getEffectiveForProjects();
      expect([...all.byProject.keys()]).toEqual([shippingProjectId]);
    }
  });

  it('accepts more project IDs than SQLite bind parameters', async () => {
    const ids = Array.from({ length: 40_000 }, (_, i) => `missing-${i}`);
    ids.push(reviewProjectId);
    for (const service of [workflowService, prioritiesService]) {
      const settings = await service.getEffectiveForProjects(ids);
      expect([...settings.byProject.keys()]).toEqual([reviewProjectId]);
    }
  });
});
