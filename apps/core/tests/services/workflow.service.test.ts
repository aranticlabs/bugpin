import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { config } from '../../src/config';
import {
  closeDatabase,
  initDatabase,
  initSchema,
  runMigrations,
} from '../../src/database/database';
import { settingsService } from '../../src/services/settings.service';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { projectsService } from '../../src/services/projects.service';
import { reportsService } from '../../src/services/reports.service';
import { workflowService } from '../../src/services/workflow.service';
import { prioritiesService } from '../../src/services/priorities.service';
import { channelsService } from '../../src/services/channels.service';
import { realtimeService } from '../../src/services/realtime.service';
import { usersService } from '../../src/services/users.service';
import { usersRepo } from '../../src/database/repositories/users.repo';
import { projectsRepo } from '../../src/database/repositories/projects.repo';
import { reportHistoryRepo } from '../../src/database/repositories/report-history.repo';
import { reportsRepo } from '../../src/database/repositories/reports.repo';
import { runSettingsWrite } from '../../src/utils/settings-write-queue';
import { getEEProjectLicenseService } from '../../src/utils/ee';
import { Result } from '../../src/utils/result';
import type { StaffEventData, StaffEventType } from '../../../../packages/shared/src/staff-events';
import {
  cloneDefaultChannelSettings,
  cloneDefaultPrioritySettings,
  cloneDefaultWorkflowSettings,
  type WorkflowSettings,
} from '../../../../packages/shared/src/types';

const originalConfig = { ...config };

function cloneWorkflow(): WorkflowSettings {
  return cloneDefaultWorkflowSettings();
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

  it('saves custom statuses, priorities, channels, and board visibility independently and allows reports to use them', async () => {
    const customWorkflow = cloneWorkflow();
    customWorkflow.statuses.splice(1, 0, {
      id: 'qa_review',
      label: 'QA Review',
      category: 'open',
      color: 'violet',
      icon: 'eye',
    });
    customWorkflow.transitions.push({
      id: 'any_to_qa_review',
      from: 'any',
      to: 'qa_review',
      label: 'Any',
    });
    customWorkflow.statuses = customWorkflow.statuses.map((status) =>
      status.id === 'closed' ? { ...status, hiddenFromBoard: true } : status
    );

    const customPriorities = cloneDefaultPrioritySettings();
    customPriorities.priorities.unshift({
      id: 'blocker',
      label: 'Blocker',
      color: 'rose',
      icon: 'flame',
    });

    const customChannels = cloneDefaultChannelSettings();
    customChannels.channels.push({
      id: 'slack',
      label: 'Slack',
      color: 'violet',
    });

    const saved = await settingsService.update({
      workflow: customWorkflow,
      priorities: customPriorities,
      channels: customChannels,
    });
    expect(saved.success).toBe(true);
    if (!saved.success) return;
    expect(saved.value.workflow.statuses.some((s) => s.id === 'qa_review')).toBe(true);
    expect(saved.value.priorities.priorities[0]?.id).toBe('blocker');
    expect(saved.value.channels.channels.some((c) => c.id === 'slack')).toBe(true);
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

  it('prevents deleting a status, priority, or channel currently used by existing reports, but allows archiving', async () => {
    const created = await reportsService.createManual(
      {
        projectId,
        title: 'In-use item check',
        priority: 'high',
        channel: 'email',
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
    const deletePriority = cloneDefaultPrioritySettings();
    deletePriority.priorities = deletePriority.priorities.filter((p) => p.id !== 'high');
    const priorityResult = await settingsService.update({ priorities: deletePriority });
    expect(priorityResult.success).toBe(false);
    if (!priorityResult.success) {
      expect(priorityResult.code).toBe('PRIORITY_ITEM_IN_USE');
    }

    // Attempt to delete 'email' channel (used by the newly created report)
    const deleteChannel = cloneDefaultChannelSettings();
    deleteChannel.channels = deleteChannel.channels.filter((c) => c.id !== 'email');
    const channelResult = await settingsService.update({ channels: deleteChannel });
    expect(channelResult.success).toBe(false);
    if (!channelResult.success) {
      expect(channelResult.code).toBe('CHANNEL_ITEM_IN_USE');
    }

    // Archiving 'high' priority is allowed
    const archivePriority = cloneDefaultPrioritySettings();
    archivePriority.priorities = archivePriority.priorities.map((p) =>
      p.id === 'high' ? { ...p, archived: true } : p
    );
    const archiveResult = await settingsService.update({ priorities: archivePriority });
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

  describe('transitions that ask for a reason', () => {
    async function createReport(title: string): Promise<string> {
      const report = await reportsService.createManual({ projectId, title }, userId);
      if (!report.success) throw new Error(report.error);
      return report.value.id;
    }

    async function lastChange(id: string) {
      const history = await reportHistoryRepo.findByReportId(id);
      return history.filter((entry) => entry.action === 'status_changed').at(-1);
    }

    beforeEach(async () => {
      const workflow = cloneWorkflow();
      workflow.transitions = [
        { id: 'open_to_closed', from: 'open', to: 'closed', label: 'Reject', requiresReason: true },
        { id: 'any_to_closed', from: 'any', to: 'closed', label: 'From any' },
        { id: 'open_to_in_progress', from: 'open', to: 'in_progress', label: 'Start work' },
      ];
      const saved = await settingsService.update({ workflow });
      expect(saved.success && saved.value.workflow.transitions[0]?.requiresReason).toBe(true);
    });

    it('refuses every way of changing the status without one', async () => {
      const id = await createReport('Report without a reason');
      const results = [
        await reportsService.update(id, { status: 'closed' }, userId),
        await reportsService.update(id, { status: 'closed', reason: '   ' }, userId),
        await reportsService.moveOnBoard(id, { status: 'closed' }, userId),
        await reportsService.bulkUpdate([id], { status: 'closed' }, userId),
      ];
      for (const result of results) {
        expect(!result.success && result.code).toBe('TRANSITION_REASON_REQUIRED');
      }
      expect((await reportsRepo.findById(id))?.status).toBe('open');
      expect(await lastChange(id)).toBeUndefined();
    });

    it('stores the name of the step and the reason, but keeps them from the portal', async () => {
      const updated = await createReport('Report changed on its page');
      const moved = await createReport('Report moved on the board');
      const reason = 'Works as designed';
      await reportsService.update(updated, { status: 'closed', reason: ` ${reason} ` }, userId);
      await reportsService.moveOnBoard(moved, { status: 'closed', reason }, userId);

      for (const id of [updated, moved]) {
        expect((await lastChange(id))?.details).toEqual({
          transitionId: 'open_to_closed',
          label: 'Reject',
          reason,
        });
        const [forPortal] = reportHistoryRepo.statusChanges(id);
        expect(forPortal).toBeDefined();
        expect(JSON.stringify(forPortal)).not.toContain(reason);
        expect(JSON.stringify(forPortal)).not.toContain('Reject');
      }
    });

    it('stores the reason only for the reports of a bulk change whose step asks for it', async () => {
      const asking = await createReport('Report that needs a reason');
      const other = await createReport('Report that does not');
      await reportsService.update(
        other,
        { status: 'in_progress', reason: 'Not asked for' },
        userId
      );
      expect((await lastChange(other))?.details).toEqual({
        transitionId: 'open_to_in_progress',
        label: 'Start work',
      });

      const refused = await reportsService.bulkUpdate(
        [other, asking],
        { status: 'closed' },
        userId
      );
      expect(!refused.success && refused.code).toBe('TRANSITION_REASON_REQUIRED');
      expect((await reportsRepo.findById(other))?.status).toBe('in_progress');

      const changed = await reportsService.bulkUpdate(
        [other, asking],
        { status: 'closed', reason: 'Duplicate' },
        userId
      );
      expect(changed.success && changed.value).toBe(2);
      expect((await lastChange(asking))?.details?.reason).toBe('Duplicate');
      expect((await lastChange(other))?.details).toEqual({ transitionId: 'any_to_closed' });
    });

    it('never asks when a card is reordered within its column', async () => {
      const id = await createReport('Report that stays');
      const moved = await reportsService.moveOnBoard(id, { status: 'open' }, userId);
      expect(moved.success).toBe(true);
      expect(await lastChange(id)).toBeUndefined();
    });
  });

  it('checks a board move against the status left by the report writes ahead of it', async () => {
    const strict = cloneWorkflow();
    strict.transitions = [
      { id: 'open_to_in_progress', from: 'open', to: 'in_progress' },
      { id: 'open_to_closed', from: 'open', to: 'closed' },
    ];
    expect((await settingsService.update({ workflow: strict })).success).toBe(true);
    const report = await reportsService.createManual(
      { projectId, title: 'Report moved twice' },
      userId
    );
    if (!report.success) throw new Error(report.error);

    const { queued } = await runSettingsWrite(async () => {
      const updated = reportsService.update(report.value.id, { status: 'in_progress' }, userId);
      await Bun.sleep(20);
      const moved = reportsService.moveOnBoard(report.value.id, { status: 'closed' }, userId);
      await Bun.sleep(20);
      return { queued: Promise.all([updated, moved]) };
    });

    const [updated, moved] = await queued;
    expect(updated.success).toBe(true);
    expect(!moved.success && moved.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('never creates a report with a priority or channel removed ahead of it in the queue', async () => {
    const priorities = cloneDefaultPrioritySettings();
    priorities.priorities.unshift({ id: 'p0', label: 'P0', color: 'red', icon: 'flame' });
    expect((await prioritiesService.saveProject(projectId, priorities)).success).toBe(true);
    const channels = cloneDefaultChannelSettings();
    channels.channels.push({ id: 'pagerduty', label: 'PagerDuty', color: 'red' });
    expect((await channelsService.saveProject(projectId, channels)).success).toBe(true);
    const project = await projectsRepo.findById(projectId);
    if (!project) throw new Error('Project not found');

    const { queued } = await runSettingsWrite(async () => {
      const queued = Promise.all([
        reportsService.createManual(
          { projectId, title: 'Removed priority', priority: 'p0' },
          userId
        ),
        reportsService.createManual(
          { projectId, title: 'Removed channel', channel: 'pagerduty' },
          userId
        ),
        reportsService.create({
          apiKey: project.apiKey,
          title: 'Widget report',
          priority: 'p0',
          metadata: { timestamp: new Date().toISOString() },
        }),
      ]);
      await Bun.sleep(20);
      projectsRepo.mutateSettings(
        projectId,
        ({ priorities: _priorities, channels: _channels, ...rest }) => rest
      );
      return { queued };
    });

    const [byPriority, byChannel, fromWidget] = await queued;
    expect(!byPriority.success && byPriority.code).toBe('INVALID_PRIORITY');
    expect(!byChannel.success && byChannel.code).toBe('INVALID_CHANNEL');
    if (!fromWidget.success) throw new Error(fromWidget.error);
    expect(fromWidget.value.priority).toBe('medium');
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
      workflow.transitions.push(
        { id: 'any_to_qa', from: 'any', to: 'qa' },
        { id: 'qa_to_open', from: 'qa', to: 'open' }
      );
      return workflow;
    }

    async function createProject(name: string): Promise<string> {
      const result = await projectsService.create({ name });
      if (!result.success) throw new Error(result.error);
      return result.value.id;
    }

    it('checks a status change against the workflow left by the settings writes ahead of it', async () => {
      expect((await workflowService.saveProjectWorkflow(projectId, withQaStatus())).success).toBe(
        true
      );
      const report = await reportsService.createManual(
        { projectId, title: 'Report to move' },
        userId
      );
      if (!report.success) throw new Error(report.error);
      const moved = await reportsService.update(report.value.id, { status: 'open' }, userId);
      expect(moved.success).toBe(true);

      const { queued } = await runSettingsWrite(async () => {
        const queued = Promise.all([
          reportsService.update(report.value.id, { status: 'qa' }, userId),
          reportsService.moveManyOnBoard([report.value.id], { status: 'qa' }, userId),
        ]);
        await Bun.sleep(20);
        projectsRepo.mutateSettings(projectId, ({ workflow: _workflow, ...rest }) => rest);
        return { queued };
      });

      for (const result of await queued) {
        expect(!result.success && result.code).toBe('INVALID_STATUS');
      }
    });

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
      expect(custom.value.priority).toBe('medium');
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
      global.transitions = global.transitions.filter(
        (t) => t.from !== 'in_progress' && t.to !== 'in_progress'
      );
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

  describe('per-project priorities and channels', () => {
    it('overrides priorities and channels independently of workflow and of each other', async () => {
      const customPriorities = cloneDefaultPrioritySettings();
      customPriorities.priorities.unshift({
        id: 'p0',
        label: 'P0',
        color: 'red',
        icon: 'flame',
      });
      customPriorities.defaultPriorityId = 'p0';

      const savedPrio = await prioritiesService.saveProject(projectId, customPriorities);
      expect(savedPrio.success).toBe(true);

      // Workflow and channels remain inherited while priorities are custom
      const [wfBundle, prioBundle, chanBundle] = await Promise.all([
        workflowService.getProjectBundle(projectId),
        prioritiesService.getProjectBundle(projectId),
        channelsService.getProjectBundle(projectId),
      ]);
      if (!wfBundle.success || !prioBundle.success || !chanBundle.success) {
        throw new Error('Failed to load project bundles');
      }
      expect(wfBundle.value.isCustom).toBe(false);
      expect(prioBundle.value.isCustom).toBe(true);
      expect(chanBundle.value.isCustom).toBe(false);

      const report = await reportsService.createManual(
        { projectId, title: 'Custom priority report' },
        userId
      );
      if (!report.success) throw new Error(report.error);
      expect(report.value.status).toBe('open');
      expect(report.value.priority).toBe('p0');

      // Reverting priorities fails while a report uses the custom-only priority
      const blockedRevert = await prioritiesService.resetProject(projectId);
      expect(blockedRevert.success).toBe(false);
      if (!blockedRevert.success) expect(blockedRevert.code).toBe('PRIORITY_ITEM_IN_USE');

      // Reassigning priority allows reverting
      await reportsService.update(report.value.id, { priority: 'medium' }, userId);
      const reverted = await prioritiesService.resetProject(projectId);
      expect(reverted.success).toBe(true);
      if (reverted.success) expect(reverted.value.isCustom).toBe(false);

      // Custom channels work independently as well
      const customChannels = cloneDefaultChannelSettings();
      customChannels.channels.push({ id: 'pagerduty', label: 'PagerDuty', color: 'red' });
      const savedChan = await channelsService.saveProject(projectId, customChannels);
      expect(savedChan.success).toBe(true);

      const chanReport = await reportsService.createManual(
        { projectId, title: 'PagerDuty report', channel: 'pagerduty' },
        userId
      );
      expect(chanReport.success).toBe(true);

      const blockedChanRevert = await channelsService.resetProject(projectId);
      expect(blockedChanRevert.success).toBe(false);
      if (!blockedChanRevert.success) expect(blockedChanRevert.code).toBe('CHANNEL_ITEM_IN_USE');
    });

    it('falls back when a partial priority update archives the default without sending defaultPriorityId, and rejects an explicit archived default', async () => {
      const archivedMedium = cloneDefaultPrioritySettings().priorities.map((p) =>
        p.id === 'medium' ? { ...p, archived: true } : p
      );

      // Omitting defaultPriorityId falls back to the first active priority
      const partialGlobal = await settingsService.update({
        priorities: { priorities: archivedMedium },
      });
      expect(partialGlobal.success).toBe(true);
      if (partialGlobal.success) {
        expect(partialGlobal.value.priorities.defaultPriorityId).toBe('highest');
      }

      // Explicitly passing an archived defaultPriorityId fails
      const explicitBad = await settingsService.update({
        priorities: { priorities: archivedMedium, defaultPriorityId: 'medium' },
      });
      expect(explicitBad.success).toBe(false);
      if (!explicitBad.success) expect(explicitBad.code).toBe('INVALID_PRIORITIES');

      // Same behavior on per-project partial save
      const partialProject = await prioritiesService.saveProject(projectId, {
        priorities: archivedMedium,
      });
      expect(partialProject.success).toBe(true);
      if (partialProject.success) {
        expect(partialProject.value.priorities.defaultPriorityId).toBe('highest');
      }
    });

    it('publishes priorities.updated and channels.updated events on global and project writes', async () => {
      const events: Array<{ type: StaffEventType; data: StaffEventData }> = [];
      const sub = realtimeService.subscribe(
        'test_sess',
        (type, data) => events.push({ type, data }),
        5
      );
      if (!sub.success) throw new Error(sub.error);
      try {
        const globalPrio = await settingsService.update({
          priorities: cloneDefaultPrioritySettings(),
        });
        expect(globalPrio.success).toBe(true);

        const globalChan = await settingsService.update({
          channels: cloneDefaultChannelSettings(),
        });
        expect(globalChan.success).toBe(true);

        const projectPrio = await prioritiesService.saveProject(
          projectId,
          cloneDefaultPrioritySettings()
        );
        expect(projectPrio.success).toBe(true);

        const projectPrioReset = await prioritiesService.resetProject(projectId);
        expect(projectPrioReset.success).toBe(true);

        const projectChan = await channelsService.saveProject(
          projectId,
          cloneDefaultChannelSettings()
        );
        expect(projectChan.success).toBe(true);

        const projectChanReset = await channelsService.resetProject(projectId);
        expect(projectChanReset.success).toBe(true);

        expect(events).toEqual([
          { type: 'priorities.updated', data: {} },
          { type: 'channels.updated', data: {} },
          { type: 'priorities.updated', data: { projectId } },
          { type: 'priorities.updated', data: { projectId } },
          { type: 'channels.updated', data: { projectId } },
          { type: 'channels.updated', data: { projectId } },
        ]);
      } finally {
        sub.value();
      }
    });

    it('rejects project priority and channel saves and resets with PROJECT_NOT_LICENSED when locked', async () => {
      const licenseService = getEEProjectLicenseService();
      if (!licenseService) return;
      const originalCheckAccess = licenseService.checkAccess;
      licenseService.checkAccess = () => Result.fail('Project is locked', 'PROJECT_NOT_LICENSED');
      try {
        const prioSave = await prioritiesService.saveProject(
          projectId,
          cloneDefaultPrioritySettings()
        );
        expect(prioSave.success).toBe(false);
        if (!prioSave.success) expect(prioSave.code).toBe('PROJECT_NOT_LICENSED');

        const prioReset = await prioritiesService.resetProject(projectId);
        expect(prioReset.success).toBe(false);
        if (!prioReset.success) expect(prioReset.code).toBe('PROJECT_NOT_LICENSED');

        const chanSave = await channelsService.saveProject(
          projectId,
          cloneDefaultChannelSettings()
        );
        expect(chanSave.success).toBe(false);
        if (!chanSave.success) expect(chanSave.code).toBe('PROJECT_NOT_LICENSED');

        const chanReset = await channelsService.resetProject(projectId);
        expect(chanReset.success).toBe(false);
        if (!chanReset.success) expect(chanReset.code).toBe('PROJECT_NOT_LICENSED');
      } finally {
        licenseService.checkAccess = originalCheckAccess;
      }
    });
  });
});
