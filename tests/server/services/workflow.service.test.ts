import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { config } from '../../../src/server/config';
import {
  closeDatabase,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../../src/server/database/database';
import { settingsService } from '../../../src/server/services/settings.service';
import { settingsCacheService } from '../../../src/server/services/settings-cache.service';
import { projectsService } from '../../../src/server/services/projects.service';
import { reportsService } from '../../../src/server/services/reports.service';
import { workflowService } from '../../../src/server/services/workflow.service';
import { usersService } from '../../../src/server/services/users.service';
import { usersRepo } from '../../../src/server/database/repositories/users.repo';
import { DEFAULT_WORKFLOW_SETTINGS, type WorkflowSettings } from '../../../src/shared/workflow';

const originalConfig = { ...config };

function cloneWorkflow(): WorkflowSettings {
  return {
    statuses: DEFAULT_WORKFLOW_SETTINGS.statuses.map((s) => ({ ...s })),
    priorities: DEFAULT_WORKFLOW_SETTINGS.priorities.map((p) => ({ ...p })),
    channels: DEFAULT_WORKFLOW_SETTINGS.channels.map((c) => ({ ...c })),
    initialStatusId: DEFAULT_WORKFLOW_SETTINGS.initialStatusId,
    defaultPriorityId: DEFAULT_WORKFLOW_SETTINGS.defaultPriorityId,
    transitions: DEFAULT_WORKFLOW_SETTINGS.transitions.map((t) => ({ ...t })),
  };
}

describe('Workflow Settings & Custom Report Fields', () => {
  let directory: string;
  let userId: string;
  let projectId: string;

  beforeEach(async () => {
    closeDatabase();
    settingsCacheService.invalidate();
    directory = fs.mkdtempSync(path.join(tmpdir(), 'bugpin-workflow-'));
    Object.assign(config, {
      dataDir: directory,
      dbPath: path.join(directory, 'bugpin.db'),
      screenshotsDir: path.join(directory, 'screenshots'),
      attachmentsDir: path.join(directory, 'attachments'),
      brandingDir: path.join(directory, 'branding'),
      avatarsDir: path.join(directory, 'avatars'),
    });
    await initDatabase();
    await initSchema();
    await runMigrations();

    const user = await usersRepo.create({
      email: 'admin@example.com',
      name: 'Admin User',
      role: 'admin',
      passwordHash: 'hash',
    });
    userId = user.id;
    const projectResult = await projectsService.create({ name: 'Workflow Project' });
    if (!projectResult.success) throw new Error(projectResult.error);
    projectId = projectResult.value.id;
  });

  afterEach(async () => {
    closeDatabase();
    settingsCacheService.invalidate();
    fs.rmSync(directory, { recursive: true, force: true });
    Object.assign(config, originalConfig);
  });

  it('saves custom statuses, priorities, channels, and board visibility and allows reports to use them', async () => {
    const custom = cloneWorkflow();
    custom.statuses.splice(1, 0, {
      id: 'qa_review',
      label: 'QA Review',
      category: 'open',
      color: 'violet',
      icon: 'eye',
    });
    custom.transitions.push({
      id: 'any_to_qa_review',
      from: 'any',
      to: 'qa_review',
      label: 'Any',
    });
    custom.priorities.unshift({
      id: 'blocker',
      label: 'Blocker',
      color: 'rose',
      icon: 'flame',
    });
    custom.channels.push({
      id: 'slack',
      label: 'Slack',
      color: 'violet',
    });
    custom.statuses = custom.statuses.map((status) =>
      status.id === 'closed' ? { ...status, hiddenFromBoard: true } : status
    );

    const saved = await settingsService.update({ workflow: custom });
    expect(saved.success).toBe(true);
    if (!saved.success) return;
    expect(saved.value.workflow.statuses.some((s) => s.id === 'qa_review')).toBe(true);
    expect(saved.value.workflow.priorities[0]?.id).toBe('blocker');
    expect(saved.value.workflow.channels.some((c) => c.id === 'slack')).toBe(true);
    expect(saved.value.workflow.statuses.find((s) => s.id === 'closed')?.hiddenFromBoard).toBe(
      true
    );

    const created = await reportsService.createManual(
      {
        projectId,
        title: 'Custom priority and channel report',
        priority: 'blocker',
        channel: 'slack',
      },
      userId
    );
    expect(created.success).toBe(true);
    if (!created.success) return;
    expect(created.value.priority).toBe('blocker');
    expect(created.value.metadata.manualContext?.channel).toBe('slack');

    const updated = await reportsService.update(created.value.id, { status: 'qa_review' }, userId);
    expect(updated.success).toBe(true);
    if (!updated.success) return;
    expect(updated.value.status).toBe('qa_review');
  });

  it('prevents deleting a status or priority currently used by existing reports, but allows archiving', async () => {
    const created = await reportsService.createManual(
      {
        projectId,
        title: 'In-use status check',
        priority: 'high',
      },
      userId
    );
    expect(created.success).toBe(true);

    // Attempt to delete 'open' status (used by the newly created report)
    const deleteStatus = cloneWorkflow();
    deleteStatus.statuses = deleteStatus.statuses.filter((s) => s.id !== 'open');
    deleteStatus.initialStatusId = 'in_progress';
    deleteStatus.transitions = deleteStatus.transitions.filter(
      (t) => t.from !== 'open' && t.to !== 'open'
    );
    const deleteResult = await settingsService.update({ workflow: deleteStatus });
    expect(deleteResult.success).toBe(false);
    if (!deleteResult.success) {
      expect(deleteResult.code).toBe('WORKFLOW_ITEM_IN_USE');
    }

    // Attempt to delete 'high' priority (used by the newly created report)
    const deletePriority = cloneWorkflow();
    deletePriority.priorities = deletePriority.priorities.filter((p) => p.id !== 'high');
    const priorityResult = await settingsService.update({ workflow: deletePriority });
    expect(priorityResult.success).toBe(false);
    if (!priorityResult.success) {
      expect(priorityResult.code).toBe('WORKFLOW_ITEM_IN_USE');
    }

    // Archiving 'high' priority is allowed
    const archivePriority = cloneWorkflow();
    archivePriority.priorities = archivePriority.priorities.map((p) =>
      p.id === 'high' ? { ...p, archived: true } : p
    );
    const archiveResult = await settingsService.update({ workflow: archivePriority });
    expect(archiveResult.success).toBe(true);
  });

  it('rejects a workflow that shows no status on the board', async () => {
    const bad = cloneWorkflow();
    bad.statuses = bad.statuses.map((status) => ({ ...status, hiddenFromBoard: true }));
    const result = await settingsService.update({ workflow: bad });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('INVALID_WORKFLOW');
    }
  });

  it('rejects a status that takes the ID transitions use for any status', async () => {
    const bad = cloneWorkflow();
    bad.statuses.push({
      id: 'any',
      label: 'Any',
      category: 'closed',
      color: 'slate',
      icon: 'flag',
    });
    bad.transitions.push({ id: 'any_status_to_closed', from: 'any', to: 'closed' });
    const result = await settingsService.update({ workflow: bad });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.code).toBe('INVALID_WORKFLOW');
  });

  it('keeps the diagram sides of connections when a workflow is saved', async () => {
    const routed = cloneWorkflow();
    routed.transitions = [
      {
        id: 'open_to_resolved',
        from: 'open',
        to: 'resolved',
        sourceSide: 'bottom',
        targetSide: 'top',
      },
    ];
    routed.startEdge = { statusId: 'open', sourceSide: 'bottom', targetSide: 'left' };
    const saved = await settingsService.update({ workflow: routed });
    expect(saved.success).toBe(true);
    if (!saved.success) return;
    expect(saved.value.workflow.transitions).toEqual(routed.transitions);
    expect(saved.value.workflow.startEdge).toEqual(routed.startEdge);

    // Saving without start edge sides goes back to automatic routing.
    const { startEdge: _startEdge, ...automatic } = routed;
    const cleared = await settingsService.update({ workflow: automatic });
    expect(cleared.success).toBe(true);
    if (!cleared.success) return;
    expect(cleared.value.workflow.startEdge).toBeUndefined();
    expect(cleared.value.workflow.transitions).toEqual(routed.transitions);

    // Sides chosen for another initial status do not carry over to the current one.
    const stale = { ...routed, startEdge: { ...routed.startEdge, statusId: 'resolved' } };
    const resaved = await settingsService.update({ workflow: stale });
    expect(resaved.success).toBe(true);
    if (!resaved.success) return;
    expect(resaved.value.workflow.startEdge).toBeUndefined();
  });

  it('enforces workflow transitions on update, board moves, bulk updates, and uses initialStatusId on create', async () => {
    const strict = cloneWorkflow();
    strict.statuses.unshift({
      id: 'triage',
      label: 'Triage',
      category: 'open',
      color: 'amber',
      icon: 'flag',
    });
    strict.initialStatusId = 'triage';
    strict.transitions = [
      { id: 'triage_to_open', from: 'triage', to: 'open', label: 'Accept' },
      { id: 'open_to_in_progress', from: 'open', to: 'in_progress', label: 'Start Work' },
      { id: 'in_progress_to_resolved', from: 'in_progress', to: 'resolved', label: 'Resolve' },
    ];

    const saved = await settingsService.update({ workflow: strict });
    expect(saved.success).toBe(true);

    // Newly created report starts in initialStatusId ('triage')
    const created = await reportsService.createManual(
      { projectId, title: 'Strict workflow report' },
      userId
    );
    expect(created.success).toBe(true);
    if (!created.success) return;
    expect(created.value.status).toBe('triage');

    // Disallowed jump: triage -> resolved
    const blockedUpdate = await reportsService.update(
      created.value.id,
      { status: 'resolved' },
      userId
    );
    expect(blockedUpdate.success).toBe(false);
    if (!blockedUpdate.success) {
      expect(blockedUpdate.code).toBe('INVALID_STATUS_TRANSITION');
    }

    // Disallowed board move: triage -> in_progress
    const blockedMove = await reportsService.moveOnBoard(
      created.value.id,
      { status: 'in_progress' },
      userId
    );
    expect(blockedMove.success).toBe(false);
    if (!blockedMove.success) {
      expect(blockedMove.code).toBe('INVALID_STATUS_TRANSITION');
    }

    // Disallowed bulk update: triage -> resolved
    const blockedBulk = await reportsService.bulkUpdate(
      [created.value.id],
      { status: 'resolved' },
      userId
    );
    expect(blockedBulk.success).toBe(false);
    if (!blockedBulk.success) {
      expect(blockedBulk.code).toBe('INVALID_STATUS_TRANSITION');
    }

    // Allowed step-by-step path: triage -> open -> in_progress -> resolved
    const toOpen = await reportsService.update(created.value.id, { status: 'open' }, userId);
    expect(toOpen.success).toBe(true);
    const toProgress = await reportsService.moveOnBoard(
      created.value.id,
      { status: 'in_progress' },
      userId
    );
    expect(toProgress.success).toBe(true);
    const toResolved = await reportsService.update(
      created.value.id,
      { status: 'resolved' },
      userId
    );
    expect(toResolved.success).toBe(true);
    if (toResolved.success) {
      expect(toResolved.value.status).toBe('resolved');
      expect(toResolved.value.resolvedAt).toEqual(expect.any(String));
    }
  });

  describe('per-project workflows', () => {
    function withQaStatus(): WorkflowSettings {
      const workflow = cloneWorkflow();
      workflow.statuses.unshift({
        id: 'qa',
        label: 'QA',
        category: 'open',
        color: 'violet',
        icon: 'eye',
      });
      workflow.initialStatusId = 'qa';
      workflow.defaultPriorityId = 'high';
      workflow.transitions.push({ id: 'any_to_qa', from: 'any', to: 'qa' });
      return workflow;
    }

    async function createProject(name: string): Promise<string> {
      const result = await projectsService.create({ name });
      if (!result.success) throw new Error(result.error);
      return result.value.id;
    }

    it('keeps a custom project workflow separate from projects that inherit the global one', async () => {
      const otherProjectId = await createProject('Inheriting Project');
      const saved = await workflowService.saveProjectWorkflow(projectId, withQaStatus());
      expect(saved.success).toBe(true);

      const custom = await reportsService.createManual(
        { projectId, title: 'Custom workflow report' },
        userId
      );
      const inherited = await reportsService.createManual(
        { projectId: otherProjectId, title: 'Inherited workflow report' },
        userId
      );
      if (!custom.success || !inherited.success) throw new Error('Report creation failed');
      expect(custom.value.status).toBe('qa');
      expect(custom.value.priority).toBe('high');
      expect(inherited.value.status).toBe('open');
      expect(inherited.value.priority).toBe('medium');

      const blocked = await reportsService.update(inherited.value.id, { status: 'qa' }, userId);
      expect(blocked.success).toBe(false);
      if (!blocked.success) expect(blocked.code).toBe('INVALID_STATUS');

      const bundle = await workflowService.getProjectBundle(otherProjectId);
      if (!bundle.success) throw new Error(bundle.error);
      expect(bundle.value.isCustom).toBe(false);
    });

    it('blocks reverting to the global workflow while reports use a custom-only status', async () => {
      expect((await workflowService.saveProjectWorkflow(projectId, withQaStatus())).success).toBe(
        true
      );
      const report = await reportsService.createManual(
        { projectId, title: 'Report in QA status' },
        userId
      );
      if (!report.success) throw new Error(report.error);

      const blocked = await workflowService.resetProjectWorkflow(projectId);
      expect(blocked.success).toBe(false);
      if (!blocked.success) expect(blocked.code).toBe('WORKFLOW_ITEM_IN_USE');

      await reportsService.update(report.value.id, { status: 'open' }, userId);
      const reverted = await workflowService.resetProjectWorkflow(projectId);
      expect(reverted.success).toBe(true);
      if (reverted.success) expect(reverted.value.isCustom).toBe(false);
    });

    it('ignores reports of custom-workflow projects when deleting a global status', async () => {
      expect((await workflowService.saveProjectWorkflow(projectId, cloneWorkflow())).success).toBe(
        true
      );
      const report = await reportsService.createManual(
        { projectId, title: 'Report in progress' },
        userId
      );
      if (!report.success) throw new Error(report.error);
      await reportsService.update(report.value.id, { status: 'in_progress' }, userId);

      const global = cloneWorkflow();
      global.statuses = global.statuses.filter((status) => status.id !== 'in_progress');
      global.transitions = global.transitions.filter((t) => t.to !== 'in_progress');
      const saved = await settingsService.update({ workflow: global });
      expect(saved.success).toBe(true);
    });

    it('moves a report into another status column on the board', async () => {
      expect((await workflowService.saveProjectWorkflow(projectId, withQaStatus())).success).toBe(
        true
      );
      const report = await reportsService.createManual(
        { projectId, title: 'Report starting in QA' },
        userId
      );
      if (!report.success) throw new Error(report.error);
      expect(report.value.status).toBe('qa');

      const moved = await reportsService.moveOnBoard(report.value.id, { status: 'open' }, userId);
      expect(moved.success).toBe(true);
      if (moved.success) expect(moved.value.status).toBe('open');
    });

    it('keeps a project workflow saved while the project settings are updated at the same time', async () => {
      // Holds the project update between reading and writing its settings.
      const getAssignableById = usersService.getAssignableById;
      usersService.getAssignableById = async (id) => {
        await Bun.sleep(20);
        return getAssignableById.call(usersService, id);
      };
      try {
        const [updated, saved] = await Promise.all([
          projectsService.update(projectId, { settings: { defaultAssigneeUserId: userId } }),
          workflowService.saveProjectWorkflow(projectId, withQaStatus()),
        ]);
        expect(saved.success && updated.success).toBe(true);
      } finally {
        usersService.getAssignableById = getAssignableById;
      }

      const bundle = await workflowService.getProjectBundle(projectId);
      if (!bundle.success) throw new Error(bundle.error);
      expect(bundle.value.isCustom).toBe(true);
      expect(bundle.value.workflow.initialStatusId).toBe('qa');
    });

    it('refuses a diagram layout for a project that follows the global workflow', async () => {
      const result = await workflowService.saveLayout(
        { statusPositions: { open: { x: 10, y: 20 } } },
        projectId
      );
      expect(result.success).toBe(false);
      if (!result.success) expect(result.code).toBe('WORKFLOW_NOT_CUSTOM');
    });

    it('saves diagram positions without changing the workflow rules', async () => {
      expect((await workflowService.saveProjectWorkflow(projectId, withQaStatus())).success).toBe(
        true
      );
      const first = await workflowService.saveLayout(
        { statusPositions: { qa: { x: 10, y: 20 } } },
        projectId
      );
      const second = await workflowService.saveLayout({ startPosition: { x: 1, y: 2 } }, projectId);
      expect(first.success && second.success).toBe(true);
      const bundle = await workflowService.getProjectBundle(projectId);
      if (!bundle.success) throw new Error(bundle.error);
      expect(bundle.value.layout.statusPositions.qa).toEqual({ x: 10, y: 20 });
      expect(bundle.value.layout.startPosition).toEqual({ x: 1, y: 2 });
      expect(bundle.value.workflow.initialStatusId).toBe('qa');
    });
  });
});
