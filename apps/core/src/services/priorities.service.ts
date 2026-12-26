import {
  getVisiblePriorities,
  mergePriorities,
  normalizePrioritySettings,
  type PrioritySettings,
  type PriorityUsageCounts,
} from '@shared/priorities';
import { WORKFLOW_ID_PATTERN, findDuplicateIds } from '@shared/item-primitives';
import type { ProjectSettings } from '@shared/types';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { reportsRepo } from '../database/repositories/reports.repo.js';
import { settingsCacheService } from './settings-cache.service.js';
import { realtimeService } from './realtime.service.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { logger } from '../utils/logger.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';

export interface EffectivePrioritiesCollection {
  global: PrioritySettings;
  byProject: Map<string, PrioritySettings>;
  merged: PrioritySettings;
}

export interface ClientPrioritiesBundle {
  priorities: PrioritySettings;
  projectPriorities: Record<string, PrioritySettings>;
}

export const prioritiesService = {
  async getGlobal(): Promise<PrioritySettings> {
    const { priorities } = await settingsCacheService.getAll();
    return priorities ?? normalizePrioritySettings(undefined);
  },

  async getForProject(projectId: string): Promise<PrioritySettings> {
    const project = await projectsRepo.findById(projectId);
    return this.getForProjectSettings(project?.settings);
  },

  /** The priorities of an already loaded project, without reading the project again */
  async getForProjectSettings(
    settings: Pick<ProjectSettings, 'priorities'> | undefined
  ): Promise<PrioritySettings> {
    if (settings?.priorities) return normalizePrioritySettings(settings.priorities);
    return this.getGlobal();
  },

  async getProjectBundle(projectId: string): Promise<
    Result<{
      priorities: PrioritySettings;
      isCustom: boolean;
      globalPriorities: PrioritySettings;
    }>
  > {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const globalPriorities = await this.getGlobal();
    const isCustom = Boolean(project.settings.priorities);
    const priorities = isCustom
      ? normalizePrioritySettings(project.settings.priorities)
      : globalPriorities;

    return Result.ok({ priorities, isCustom, globalPriorities });
  },

  async getEffectiveForProjects(
    projectIds?: readonly string[]
  ): Promise<EffectivePrioritiesCollection> {
    const [global, allProjects] = await Promise.all([this.getGlobal(), projectsRepo.findAll()]);
    const targetIds = projectIds ? new Set(projectIds) : null;
    const byProject = new Map<string, PrioritySettings>();
    const customOverrides: PrioritySettings[] = [];

    for (const project of allProjects) {
      if (targetIds && !targetIds.has(project.id)) continue;
      if (project.settings.priorities) {
        const normalized = normalizePrioritySettings(project.settings.priorities);
        byProject.set(project.id, normalized);
        customOverrides.push(normalized);
      } else {
        byProject.set(project.id, global);
      }
    }

    const merged = mergePriorities(global, customOverrides);
    return { global, byProject, merged };
  },

  async getAllForClient(): Promise<ClientPrioritiesBundle> {
    const [globalConfig, projects] = await Promise.all([
      this.getGlobal(),
      projectsRepo.findNonDefaultSettings(),
    ]);

    const projectPriorities: Record<string, PrioritySettings> = {};
    for (const project of projects) {
      if (project.settings.priorities) {
        projectPriorities[project.id] = normalizePrioritySettings(project.settings.priorities);
      }
    }

    return { priorities: globalConfig, projectPriorities };
  },

  async getCustomProjectIds(): Promise<string[]> {
    const projects = await projectsRepo.findAll();
    return projects.filter((p) => Boolean(p.settings.priorities)).map((p) => p.id);
  },

  async getUsage(projectId?: string): Promise<Result<PriorityUsageCounts>> {
    if (projectId) {
      const project = await projectsRepo.findById(projectId);
      if (!project) return Result.fail('Project not found', 'NOT_FOUND');
      return Result.ok(reportsRepo.getPriorityUsageCounts({ projectId }));
    }
    const excludeProjectIds = await this.getCustomProjectIds();
    return Result.ok(reportsRepo.getPriorityUsageCounts({ excludeProjectIds }));
  },

  /**
   * Validates a priority update before saving it globally or on a project.
   * Ensures unique valid IDs, at least one active priority, a non-archived default priority,
   * and blocks deleting priorities referenced by reports.
   *
   * When `next.defaultPriorityId` is omitted, keeps the current default if it is still active
   * and otherwise falls back to `medium` or the first active priority. When explicitly provided,
   * it must reference an active priority in the list.
   */
  validateUpdate(
    current: PrioritySettings,
    next: Partial<PrioritySettings>,
    options?: { projectId?: string; excludeProjectIds?: readonly string[] }
  ): Result<PrioritySettings> {
    const priorities = next.priorities ?? current.priorities;
    if (priorities.length === 0) {
      return Result.fail('At least one priority is required', 'INVALID_PRIORITIES');
    }
    for (const priority of priorities) {
      if (!WORKFLOW_ID_PATTERN.test(priority.id)) {
        return Result.fail(`Invalid priority ID: "${priority.id}"`, 'INVALID_PRIORITIES');
      }
      if (!priority.label.trim()) {
        return Result.fail(`Priority "${priority.id}" must have a label`, 'INVALID_PRIORITIES');
      }
    }
    const dupPriorities = findDuplicateIds(priorities.map((p) => p.id));
    if (dupPriorities.length > 0) {
      return Result.fail(
        `Duplicate priority IDs: ${dupPriorities.join(', ')}`,
        'INVALID_PRIORITIES'
      );
    }
    const visible = getVisiblePriorities({ priorities, defaultPriorityId: '' });
    if (visible.length === 0) {
      return Result.fail('At least one non-archived priority is required', 'INVALID_PRIORITIES');
    }

    let defaultPriorityId: string;
    if (next.defaultPriorityId !== undefined) {
      if (!visible.some((p) => p.id === next.defaultPriorityId)) {
        return Result.fail(
          'Default priority must be a non-archived priority',
          'INVALID_PRIORITIES'
        );
      }
      defaultPriorityId = next.defaultPriorityId;
    } else if (visible.some((p) => p.id === current.defaultPriorityId)) {
      defaultPriorityId = current.defaultPriorityId;
    } else {
      defaultPriorityId = visible.find((p) => p.id === 'medium')?.id ?? visible[0]!.id;
    }

    const normalizedNext: PrioritySettings = {
      priorities,
      defaultPriorityId,
    };

    const nextPriorityIds = new Set(normalizedNext.priorities.map((p) => p.id));
    const removedPriorities = current.priorities
      .map((p) => p.id)
      .filter((id) => !nextPriorityIds.has(id));

    if (removedPriorities.length > 0) {
      const usage = reportsRepo.getPriorityUsageCounts(options);
      const blockedPriorities = removedPriorities.filter((id) => (usage.priorities[id] ?? 0) > 0);
      if (blockedPriorities.length > 0) {
        return Result.fail(
          `Cannot delete priority in use by existing reports (${blockedPriorities.join(', ')}). Archive it instead or reassign those reports first.`,
          'PRIORITY_ITEM_IN_USE'
        );
      }
    }

    return Result.ok(normalizedNext);
  },

  saveProject(
    projectId: string,
    nextRaw: Partial<PrioritySettings>
  ): Promise<Result<{ priorities: PrioritySettings; isCustom: boolean }>> {
    return runSettingsWrite(() => this.applyProjectSave(projectId, nextRaw));
  },

  async applyProjectSave(
    projectId: string,
    nextRaw: Partial<PrioritySettings>
  ): Promise<Result<{ priorities: PrioritySettings; isCustom: boolean }>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const access = checkProjectLicense(projectId);
    if (!access.success) return access;

    const current = project.settings.priorities
      ? normalizePrioritySettings(project.settings.priorities)
      : await this.getGlobal();
    const validated = this.validateUpdate(current, nextRaw, { projectId });
    if (!validated.success) return validated;

    const stored = projectsRepo.mutateSettings(projectId, (settings) => ({
      ...settings,
      priorities: validated.value,
    }));
    if (!stored) return Result.fail('Project not found', 'NOT_FOUND');

    realtimeService.publish('priorities.updated', { projectId });
    logger.info('Project priorities updated', { projectId });
    return Result.ok({ priorities: validated.value, isCustom: true });
  },

  resetProject(
    projectId: string
  ): Promise<Result<{ priorities: PrioritySettings; isCustom: boolean }>> {
    return runSettingsWrite(() => this.applyProjectReset(projectId));
  },

  async applyProjectReset(
    projectId: string
  ): Promise<Result<{ priorities: PrioritySettings; isCustom: boolean }>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const access = checkProjectLicense(projectId);
    if (!access.success) return access;

    const globalConfig = await this.getGlobal();

    if (project.settings.priorities) {
      const current = normalizePrioritySettings(project.settings.priorities);
      const compatibility = this.validateUpdate(current, globalConfig, { projectId });
      if (!compatibility.success) {
        return Result.fail(
          `Cannot revert to global priorities: ${compatibility.error}`,
          compatibility.code
        );
      }

      const stored = projectsRepo.mutateSettings(projectId, (settings) => {
        const { priorities: _p, ...restSettings } = settings;
        return restSettings;
      });
      if (!stored) return Result.fail('Project not found', 'NOT_FOUND');
      realtimeService.publish('priorities.updated', { projectId });
      logger.info('Project priorities reverted to global', { projectId });
    }

    return Result.ok({ priorities: globalConfig, isCustom: false });
  },
};
