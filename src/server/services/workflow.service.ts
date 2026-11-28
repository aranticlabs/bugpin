import {
  ANY_TRANSITION_SOURCE,
  WORKFLOW_ID_PATTERN,
  extractLegacyWorkflowLayout,
  getOpenStatusIds,
  getBoardStatuses,
  getVisiblePriorities,
  getVisibleStatuses,
  mergeWorkflows,
  normalizeWorkflowLayout,
  normalizeWorkflowPosition,
  normalizeWorkflowSettings,
  type WorkflowLayout,
  type WorkflowSettings,
  type WorkflowUsageCounts,
} from '@shared/workflow';
import type { ProjectSettings } from '@shared/types';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { reportsRepo } from '../database/repositories/reports.repo.js';
import { settingsRepo } from '../database/repositories/settings.repo.js';
import type { WorkflowScope } from '../database/workflow-sql.js';
import { settingsCacheService } from './settings-cache.service.js';
import { realtimeService } from './realtime.service.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { logger } from '../utils/logger.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';

const WORKFLOW_LAYOUT_KEY = 'workflow_layout';

function findDuplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return [...duplicates];
}

function stripEmbeddedPositions(workflow: WorkflowSettings): WorkflowSettings {
  const { startPosition: _start, ...rest } = workflow;
  return {
    ...rest,
    statuses: workflow.statuses.map(({ position: _pos, ...status }) => status),
  };
}

/**
 * The sides of the start edge are replaced as a whole. An update that does not carry them
 * goes back to automatic routing instead of inheriting the stored ones.
 */
export function dropInheritedStartEdge(
  merged: WorkflowSettings,
  update: Partial<WorkflowSettings>
): WorkflowSettings {
  if (update.startEdge !== undefined) return merged;
  const { startEdge: _startEdge, ...rest } = merged;
  return rest;
}

function mergeLayoutPatch(current: WorkflowLayout, patch: Partial<WorkflowLayout>): WorkflowLayout {
  const nextStart =
    patch.startPosition !== undefined
      ? normalizeWorkflowPosition(patch.startPosition)
      : current.startPosition;
  const nextStatusPositions = { ...current.statusPositions };
  if (patch.statusPositions) {
    for (const [id, rawPos] of Object.entries(patch.statusPositions)) {
      if (!WORKFLOW_ID_PATTERN.test(id)) continue;
      const pos = normalizeWorkflowPosition(rawPos);
      if (pos) nextStatusPositions[id] = pos;
    }
  }
  return {
    ...(nextStart ? { startPosition: nextStart } : {}),
    statusPositions: nextStatusPositions,
  };
}

/** Drops positions of statuses that no longer exist, such as ones added in a discarded draft */
function pruneLayout(layout: WorkflowLayout, workflow: WorkflowSettings): WorkflowLayout {
  const ids = new Set(workflow.statuses.map((status) => status.id));
  return {
    ...(layout.startPosition ? { startPosition: layout.startPosition } : {}),
    statusPositions: Object.fromEntries(
      Object.entries(layout.statusPositions).filter(([id]) => ids.has(id))
    ),
  };
}

export interface EffectiveWorkflowCollection {
  global: WorkflowSettings;
  byProject: Map<string, WorkflowSettings>;
  merged: WorkflowSettings;
}

export interface ClientWorkflowBundle {
  workflow: WorkflowSettings;
  layout: WorkflowLayout;
  projectWorkflows: Record<string, WorkflowSettings>;
  projectLayouts: Record<string, WorkflowLayout>;
}

export const workflowService = {
  async getGlobal(): Promise<WorkflowSettings> {
    const { workflow } = await settingsCacheService.getAll();
    return workflow ?? normalizeWorkflowSettings(undefined);
  },

  async getGlobalLayout(): Promise<WorkflowLayout> {
    const stored = await settingsRepo.get<WorkflowLayout>(WORKFLOW_LAYOUT_KEY);
    if (stored) return normalizeWorkflowLayout(stored);
    const { workflow } = await settingsCacheService.getAll();
    return extractLegacyWorkflowLayout(workflow);
  },

  async getForProject(projectId: string): Promise<WorkflowSettings> {
    const project = await projectsRepo.findById(projectId);
    return this.getForProjectSettings(project?.settings);
  },

  /** The workflow of an already loaded project, without reading the project again */
  async getForProjectSettings(settings: Pick<ProjectSettings, 'workflow'> | undefined) {
    if (settings?.workflow) return normalizeWorkflowSettings(settings.workflow);
    return this.getGlobal();
  },

  async getProjectBundle(projectId: string): Promise<
    Result<{
      workflow: WorkflowSettings;
      layout: WorkflowLayout;
      isCustom: boolean;
      globalWorkflow: WorkflowSettings;
      globalLayout: WorkflowLayout;
    }>
  > {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const [globalWorkflow, globalLayout] = await Promise.all([
      this.getGlobal(),
      this.getGlobalLayout(),
    ]);
    const isCustom = Boolean(project.settings.workflow);
    const workflow = isCustom
      ? normalizeWorkflowSettings(project.settings.workflow)
      : globalWorkflow;
    const layout = isCustom
      ? project.settings.workflowLayout
        ? normalizeWorkflowLayout(project.settings.workflowLayout)
        : extractLegacyWorkflowLayout(project.settings.workflow)
      : globalLayout;

    return Result.ok({
      workflow,
      layout: pruneLayout(layout, workflow),
      isCustom,
      globalWorkflow,
      globalLayout: pruneLayout(globalLayout, globalWorkflow),
    });
  },

  async getEffectiveForProjects(
    projectIds?: readonly string[]
  ): Promise<EffectiveWorkflowCollection> {
    const [global, allProjects] = await Promise.all([this.getGlobal(), projectsRepo.findAll()]);
    const targetIds = projectIds ? new Set(projectIds) : null;
    const byProject = new Map<string, WorkflowSettings>();
    const customOverrides: WorkflowSettings[] = [];

    for (const project of allProjects) {
      if (targetIds && !targetIds.has(project.id)) continue;
      if (project.settings.workflow) {
        const normalized = normalizeWorkflowSettings(project.settings.workflow);
        byProject.set(project.id, normalized);
        customOverrides.push(normalized);
      } else {
        byProject.set(project.id, global);
      }
    }

    const merged = mergeWorkflows(global, customOverrides);
    return { global, byProject, merged };
  },

  async getAllForClient(): Promise<ClientWorkflowBundle> {
    const [globalWorkflow, globalLayout, allProjects] = await Promise.all([
      this.getGlobal(),
      this.getGlobalLayout(),
      projectsRepo.findAll(),
    ]);

    const projectWorkflows: Record<string, WorkflowSettings> = {};
    const projectLayouts: Record<string, WorkflowLayout> = {};

    for (const project of allProjects) {
      if (project.settings.workflow) {
        projectWorkflows[project.id] = normalizeWorkflowSettings(project.settings.workflow);
        projectLayouts[project.id] = project.settings.workflowLayout
          ? normalizeWorkflowLayout(project.settings.workflowLayout)
          : extractLegacyWorkflowLayout(project.settings.workflow);
      }
    }

    return {
      workflow: globalWorkflow,
      layout: pruneLayout(globalLayout, globalWorkflow),
      projectWorkflows,
      projectLayouts,
    };
  },

  /** Each project's effective workflow, for queries that judge reports by their own project */
  async getProjectScope(): Promise<WorkflowScope> {
    const { global, byProject } = await this.getEffectiveForProjects();
    return { fallback: global, byProject };
  },

  /** Counts open reports per project using each project's effective open statuses */
  async countOpenPerProject(): Promise<Record<string, number>> {
    const { global, byProject } = await this.getEffectiveForProjects();
    const defaultOpen = new Set(getOpenStatusIds(global));
    const openByProject = new Map<string, Set<string>>();
    for (const [projectId, wf] of byProject) {
      openByProject.set(projectId, new Set(getOpenStatusIds(wf)));
    }

    const counts: Record<string, number> = {};
    for (const row of reportsRepo.countByProjectAndStatus()) {
      const openSet = openByProject.get(row.projectId) ?? defaultOpen;
      if (openSet.has(row.status)) {
        counts[row.projectId] = (counts[row.projectId] ?? 0) + row.count;
      }
    }
    return counts;
  },

  async getCustomWorkflowProjectIds(): Promise<string[]> {
    const projects = await projectsRepo.findAll();
    return projects.filter((p) => Boolean(p.settings.workflow)).map((p) => p.id);
  },

  async getUsage(projectId?: string): Promise<Result<WorkflowUsageCounts>> {
    if (projectId) {
      const project = await projectsRepo.findById(projectId);
      if (!project) return Result.fail('Project not found', 'NOT_FOUND');
      return Result.ok(reportsRepo.getWorkflowUsageCounts({ projectId }));
    }
    const excludeProjectIds = await this.getCustomWorkflowProjectIds();
    return Result.ok(reportsRepo.getWorkflowUsageCounts({ excludeProjectIds }));
  },

  /** Atomically merges diagram coordinates without touching domain workflow rules */
  async saveLayout(
    patch: Partial<WorkflowLayout>,
    projectId?: string
  ): Promise<Result<WorkflowLayout>> {
    if (projectId) {
      const access = checkProjectLicense(projectId);
      if (!access.success) return access;

      let saved: WorkflowLayout | null = null;
      let inheritsGlobal = false;
      const stored = projectsRepo.mutateSettings(projectId, (current) => {
        // A project that follows the global workflow shows the global layout.
        if (!current.workflow) {
          inheritsGlobal = true;
          return current;
        }
        const currentLayout = current.workflowLayout
          ? normalizeWorkflowLayout(current.workflowLayout)
          : extractLegacyWorkflowLayout(current.workflow);
        saved = mergeLayoutPatch(currentLayout, patch);
        return { ...current, workflowLayout: saved };
      });

      if (!stored) return Result.fail('Project not found', 'NOT_FOUND');
      if (inheritsGlobal || !saved) {
        return Result.fail('This project uses the global workflow', 'WORKFLOW_NOT_CUSTOM');
      }
      realtimeService.publish('workflow.updated', { projectId, layoutOnly: true });
      return Result.ok(saved);
    }

    let saved: WorkflowLayout = { statusPositions: {} };
    settingsRepo.mutate<WorkflowLayout>(WORKFLOW_LAYOUT_KEY, (current) => {
      const base = current ? normalizeWorkflowLayout(current) : { statusPositions: {} };
      saved = mergeLayoutPatch(base, patch);
      return saved;
    });
    realtimeService.publish('workflow.updated', { layoutOnly: true });
    return Result.ok(saved);
  },

  /**
   * Validates a workflow update before saving it globally or on a project.
   * Ensures unique valid IDs, at least one usable status/priority, a non-empty board,
   * an initial status that counts as Open, non-archived defaults, valid transitions,
   * and blocks deleting statuses, priorities, or channels referenced by reports.
   */
  validateUpdate(
    current: WorkflowSettings,
    nextRaw: WorkflowSettings,
    options?: { projectId?: string; excludeProjectIds?: readonly string[] }
  ): Result<WorkflowSettings> {
    const next = stripEmbeddedPositions(nextRaw);

    if (next.statuses.length === 0) {
      return Result.fail('At least one status is required', 'INVALID_WORKFLOW');
    }
    for (const status of next.statuses) {
      if (!WORKFLOW_ID_PATTERN.test(status.id) || status.id === ANY_TRANSITION_SOURCE) {
        return Result.fail(`Invalid status ID: "${status.id}"`, 'INVALID_WORKFLOW');
      }
      if (!status.label.trim()) {
        return Result.fail(`Status "${status.id}" must have a label`, 'INVALID_WORKFLOW');
      }
    }
    const dupStatuses = findDuplicates(next.statuses.map((s) => s.id));
    if (dupStatuses.length > 0) {
      return Result.fail(`Duplicate status IDs: ${dupStatuses.join(', ')}`, 'INVALID_WORKFLOW');
    }
    const visibleStatuses = getVisibleStatuses(next);
    if (visibleStatuses.length === 0) {
      return Result.fail(
        'At least one active (non-archived) status is required',
        'INVALID_WORKFLOW'
      );
    }
    if (!visibleStatuses.some((s) => s.category === 'open')) {
      return Result.fail(
        'At least one non-archived status must count as "Open"',
        'INVALID_WORKFLOW'
      );
    }

    if (next.priorities.length === 0) {
      return Result.fail('At least one priority is required', 'INVALID_WORKFLOW');
    }
    for (const priority of next.priorities) {
      if (!WORKFLOW_ID_PATTERN.test(priority.id)) {
        return Result.fail(`Invalid priority ID: "${priority.id}"`, 'INVALID_WORKFLOW');
      }
      if (!priority.label.trim()) {
        return Result.fail(`Priority "${priority.id}" must have a label`, 'INVALID_WORKFLOW');
      }
    }
    const dupPriorities = findDuplicates(next.priorities.map((p) => p.id));
    if (dupPriorities.length > 0) {
      return Result.fail(`Duplicate priority IDs: ${dupPriorities.join(', ')}`, 'INVALID_WORKFLOW');
    }
    if (getVisiblePriorities(next).length === 0) {
      return Result.fail('At least one non-archived priority is required', 'INVALID_WORKFLOW');
    }

    for (const channel of next.channels) {
      if (!WORKFLOW_ID_PATTERN.test(channel.id)) {
        return Result.fail(`Invalid channel ID: "${channel.id}"`, 'INVALID_WORKFLOW');
      }
      if (!channel.label.trim()) {
        return Result.fail(`Channel "${channel.id}" must have a label`, 'INVALID_WORKFLOW');
      }
    }
    const dupChannels = findDuplicates(next.channels.map((c) => c.id));
    if (dupChannels.length > 0) {
      return Result.fail(`Duplicate channel IDs: ${dupChannels.join(', ')}`, 'INVALID_WORKFLOW');
    }

    const statusById = new Map(next.statuses.map((s) => [s.id, s]));
    if (getBoardStatuses(next).length === 0) {
      return Result.fail('At least one status must be shown on the board', 'INVALID_WORKFLOW');
    }

    const initialStatus = statusById.get(next.initialStatusId);
    if (!initialStatus || initialStatus.archived || initialStatus.category !== 'open') {
      return Result.fail(
        'Initial status must be a non-archived status that counts as "Open"',
        'INVALID_WORKFLOW'
      );
    }

    const defaultPriorityId =
      next.defaultPriorityId &&
      next.priorities.some((p) => p.id === next.defaultPriorityId && !p.archived)
        ? next.defaultPriorityId
        : (next.priorities.find((p) => !p.archived && p.id === 'medium')?.id ??
          getVisiblePriorities(next)[0]!.id);
    if (
      next.defaultPriorityId &&
      !next.priorities.some((p) => p.id === next.defaultPriorityId && !p.archived)
    ) {
      return Result.fail('Default priority must be a non-archived priority', 'INVALID_WORKFLOW');
    }
    // Start edge sides only apply to the status they were chosen for.
    const { startEdge, ...withoutStartEdge } = next;
    const normalizedNext: WorkflowSettings = {
      ...withoutStartEdge,
      defaultPriorityId,
      ...(startEdge && startEdge.statusId === next.initialStatusId ? { startEdge } : {}),
    };

    const dupTransitions = findDuplicates(normalizedNext.transitions.map((t) => t.id));
    if (dupTransitions.length > 0) {
      return Result.fail(
        `Duplicate transition IDs: ${dupTransitions.join(', ')}`,
        'INVALID_WORKFLOW'
      );
    }
    const transitionPairs = new Set<string>();
    for (const transition of normalizedNext.transitions) {
      if (!WORKFLOW_ID_PATTERN.test(transition.id)) {
        return Result.fail(`Invalid transition ID: "${transition.id}"`, 'INVALID_WORKFLOW');
      }
      if (transition.from !== ANY_TRANSITION_SOURCE && !statusById.has(transition.from)) {
        return Result.fail(
          `Transition "${transition.id}" references unknown source status "${transition.from}"`,
          'INVALID_WORKFLOW'
        );
      }
      if (!statusById.has(transition.to)) {
        return Result.fail(
          `Transition "${transition.id}" references unknown target status "${transition.to}"`,
          'INVALID_WORKFLOW'
        );
      }
      if (transition.from === transition.to) {
        return Result.fail(
          `Transition cannot connect status "${transition.from}" to itself`,
          'INVALID_WORKFLOW'
        );
      }
      const pairKey = `${transition.from}->${transition.to}`;
      if (transitionPairs.has(pairKey)) {
        return Result.fail(
          `Duplicate transition from "${transition.from}" to "${transition.to}"`,
          'INVALID_WORKFLOW'
        );
      }
      transitionPairs.add(pairKey);
    }

    const nextStatusIds = new Set(normalizedNext.statuses.map((s) => s.id));
    const removedStatuses = current.statuses
      .map((s) => s.id)
      .filter((id) => !nextStatusIds.has(id));
    const nextPriorityIds = new Set(normalizedNext.priorities.map((p) => p.id));
    const removedPriorities = current.priorities
      .map((p) => p.id)
      .filter((id) => !nextPriorityIds.has(id));
    const nextChannelIds = new Set(normalizedNext.channels.map((c) => c.id));
    const removedChannels = current.channels
      .map((c) => c.id)
      .filter((id) => !nextChannelIds.has(id));

    if (removedStatuses.length > 0 || removedPriorities.length > 0 || removedChannels.length > 0) {
      const usage = reportsRepo.getWorkflowUsageCounts(options);
      const blockedStatuses = removedStatuses.filter((id) => (usage.statuses[id] ?? 0) > 0);
      if (blockedStatuses.length > 0) {
        return Result.fail(
          `Cannot delete status in use by existing reports (${blockedStatuses.join(', ')}). Archive it instead or reassign those reports first.`,
          'WORKFLOW_ITEM_IN_USE'
        );
      }
      const blockedPriorities = removedPriorities.filter((id) => (usage.priorities[id] ?? 0) > 0);
      if (blockedPriorities.length > 0) {
        return Result.fail(
          `Cannot delete priority in use by existing reports (${blockedPriorities.join(', ')}). Archive it instead or reassign those reports first.`,
          'WORKFLOW_ITEM_IN_USE'
        );
      }
      const blockedChannels = removedChannels.filter((id) => (usage.channels[id] ?? 0) > 0);
      if (blockedChannels.length > 0) {
        return Result.fail(
          `Cannot delete channel in use by existing reports (${blockedChannels.join(', ')}). Archive it instead or reassign those reports first.`,
          'WORKFLOW_ITEM_IN_USE'
        );
      }
    }

    return Result.ok(normalizedNext);
  },

  saveProjectWorkflow(
    projectId: string,
    nextRaw: Partial<WorkflowSettings>
  ): Promise<Result<{ workflow: WorkflowSettings; layout: WorkflowLayout; isCustom: boolean }>> {
    return runSettingsWrite(() => this.applyProjectWorkflow(projectId, nextRaw));
  },

  async applyProjectWorkflow(
    projectId: string,
    nextRaw: Partial<WorkflowSettings>
  ): Promise<Result<{ workflow: WorkflowSettings; layout: WorkflowLayout; isCustom: boolean }>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const access = checkProjectLicense(projectId);
    if (!access.success) return access;

    const current = project.settings.workflow
      ? normalizeWorkflowSettings(project.settings.workflow)
      : await this.getGlobal();
    const merged = dropInheritedStartEdge({ ...current, ...nextRaw }, nextRaw);
    const validated = this.validateUpdate(current, merged, { projectId });
    if (!validated.success) return validated;

    const legacyLayout = extractLegacyWorkflowLayout(nextRaw);
    const hasLegacyLayout =
      Boolean(legacyLayout.startPosition) || Object.keys(legacyLayout.statusPositions).length > 0;
    const nextLayout = hasLegacyLayout
      ? mergeLayoutPatch(
          project.settings.workflowLayout
            ? normalizeWorkflowLayout(project.settings.workflowLayout)
            : await this.getGlobalLayout(),
          legacyLayout
        )
      : (project.settings.workflowLayout ?? (await this.getGlobalLayout()));

    const stored = projectsRepo.mutateSettings(projectId, (settings) => ({
      ...settings,
      workflow: validated.value,
      workflowLayout: nextLayout,
    }));
    if (!stored) return Result.fail('Project not found', 'NOT_FOUND');

    realtimeService.publish('workflow.updated', { projectId });
    logger.info('Project workflow updated', { projectId });
    return Result.ok({ workflow: validated.value, layout: nextLayout, isCustom: true });
  },

  resetProjectWorkflow(
    projectId: string
  ): Promise<Result<{ workflow: WorkflowSettings; layout: WorkflowLayout; isCustom: boolean }>> {
    return runSettingsWrite(() => this.applyProjectWorkflowReset(projectId));
  },

  async applyProjectWorkflowReset(
    projectId: string
  ): Promise<Result<{ workflow: WorkflowSettings; layout: WorkflowLayout; isCustom: boolean }>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const access = checkProjectLicense(projectId);
    if (!access.success) return access;

    const [globalWorkflow, globalLayout] = await Promise.all([
      this.getGlobal(),
      this.getGlobalLayout(),
    ]);

    if (project.settings.workflow) {
      const current = normalizeWorkflowSettings(project.settings.workflow);
      const compatibility = this.validateUpdate(current, globalWorkflow, { projectId });
      if (!compatibility.success) {
        return Result.fail(
          `Cannot revert to global workflow: ${compatibility.error}`,
          compatibility.code
        );
      }

      const stored = projectsRepo.mutateSettings(projectId, (settings) => {
        const { workflow: _w, workflowLayout: _l, ...restSettings } = settings;
        return restSettings;
      });
      if (!stored) return Result.fail('Project not found', 'NOT_FOUND');
      realtimeService.publish('workflow.updated', { projectId });
      logger.info('Project workflow reverted to global', { projectId });
    }

    return Result.ok({ workflow: globalWorkflow, layout: globalLayout, isCustom: false });
  },
};
