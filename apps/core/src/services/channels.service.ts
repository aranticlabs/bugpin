import {
  mergeChannels,
  normalizeChannelSettings,
  type ChannelSettings,
  type ChannelUsageCounts,
} from '@shared/channels';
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

export interface EffectiveChannelsCollection {
  global: ChannelSettings;
  byProject: Map<string, ChannelSettings>;
  merged: ChannelSettings;
}

export interface ClientChannelsBundle {
  channels: ChannelSettings;
  projectChannels: Record<string, ChannelSettings>;
}

export const channelsService = {
  async getGlobal(): Promise<ChannelSettings> {
    const { channels } = await settingsCacheService.getAll();
    return channels ?? normalizeChannelSettings(undefined);
  },

  async getForProject(projectId: string): Promise<ChannelSettings> {
    const project = await projectsRepo.findById(projectId);
    return this.getForProjectSettings(project?.settings);
  },

  /** The channels of an already loaded project, without reading the project again */
  async getForProjectSettings(
    settings: Pick<ProjectSettings, 'channels'> | undefined
  ): Promise<ChannelSettings> {
    if (settings?.channels) return normalizeChannelSettings(settings.channels);
    return this.getGlobal();
  },

  async getProjectBundle(projectId: string): Promise<
    Result<{
      channels: ChannelSettings;
      isCustom: boolean;
      globalChannels: ChannelSettings;
    }>
  > {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const globalChannels = await this.getGlobal();
    const isCustom = Boolean(project.settings.channels);
    const channels = isCustom
      ? normalizeChannelSettings(project.settings.channels)
      : globalChannels;

    return Result.ok({ channels, isCustom, globalChannels });
  },

  async getEffectiveForProjects(
    projectIds?: readonly string[]
  ): Promise<EffectiveChannelsCollection> {
    const [global, allProjects] = await Promise.all([this.getGlobal(), projectsRepo.findAll()]);
    const targetIds = projectIds ? new Set(projectIds) : null;
    const byProject = new Map<string, ChannelSettings>();
    const customOverrides: ChannelSettings[] = [];

    for (const project of allProjects) {
      if (targetIds && !targetIds.has(project.id)) continue;
      if (project.settings.channels) {
        const normalized = normalizeChannelSettings(project.settings.channels);
        byProject.set(project.id, normalized);
        customOverrides.push(normalized);
      } else {
        byProject.set(project.id, global);
      }
    }

    const merged = mergeChannels(global, customOverrides);
    return { global, byProject, merged };
  },

  async getAllForClient(): Promise<ClientChannelsBundle> {
    const [globalConfig, projects] = await Promise.all([
      this.getGlobal(),
      projectsRepo.findNonDefaultSettings(),
    ]);

    const projectChannels: Record<string, ChannelSettings> = {};
    for (const project of projects) {
      if (project.settings.channels) {
        projectChannels[project.id] = normalizeChannelSettings(project.settings.channels);
      }
    }

    return { channels: globalConfig, projectChannels };
  },

  async getCustomProjectIds(): Promise<string[]> {
    const projects = await projectsRepo.findAll();
    return projects.filter((p) => Boolean(p.settings.channels)).map((p) => p.id);
  },

  async getUsage(projectId?: string): Promise<Result<ChannelUsageCounts>> {
    if (projectId) {
      const project = await projectsRepo.findById(projectId);
      if (!project) return Result.fail('Project not found', 'NOT_FOUND');
      return Result.ok(reportsRepo.getChannelUsageCounts({ projectId }));
    }
    const excludeProjectIds = await this.getCustomProjectIds();
    return Result.ok(reportsRepo.getChannelUsageCounts({ excludeProjectIds }));
  },

  /**
   * Validates a channel update before saving it globally or on a project.
   * Ensures unique valid IDs, non-empty labels, and blocks deleting channels referenced by reports.
   */
  validateUpdate(
    current: ChannelSettings,
    next: ChannelSettings,
    options?: { projectId?: string; excludeProjectIds?: readonly string[] }
  ): Result<ChannelSettings> {
    for (const channel of next.channels) {
      if (!WORKFLOW_ID_PATTERN.test(channel.id)) {
        return Result.fail(`Invalid channel ID: "${channel.id}"`, 'INVALID_CHANNELS');
      }
      if (!channel.label.trim()) {
        return Result.fail(`Channel "${channel.id}" must have a label`, 'INVALID_CHANNELS');
      }
    }
    const dupChannels = findDuplicateIds(next.channels.map((c) => c.id));
    if (dupChannels.length > 0) {
      return Result.fail(`Duplicate channel IDs: ${dupChannels.join(', ')}`, 'INVALID_CHANNELS');
    }

    const nextChannelIds = new Set(next.channels.map((c) => c.id));
    const removedChannels = current.channels
      .map((c) => c.id)
      .filter((id) => !nextChannelIds.has(id));

    if (removedChannels.length > 0) {
      const usage = reportsRepo.getChannelUsageCounts(options);
      const blockedChannels = removedChannels.filter((id) => (usage.channels[id] ?? 0) > 0);
      if (blockedChannels.length > 0) {
        return Result.fail(
          `Cannot delete channel in use by existing reports (${blockedChannels.join(', ')}). Archive it instead or reassign those reports first.`,
          'CHANNEL_ITEM_IN_USE'
        );
      }
    }

    return Result.ok({ channels: next.channels });
  },

  saveProject(
    projectId: string,
    nextRaw: Partial<ChannelSettings>
  ): Promise<Result<{ channels: ChannelSettings; isCustom: boolean }>> {
    return runSettingsWrite(() => this.applyProjectSave(projectId, nextRaw));
  },

  async applyProjectSave(
    projectId: string,
    nextRaw: Partial<ChannelSettings>
  ): Promise<Result<{ channels: ChannelSettings; isCustom: boolean }>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const access = checkProjectLicense(projectId);
    if (!access.success) return access;

    const current = project.settings.channels
      ? normalizeChannelSettings(project.settings.channels)
      : await this.getGlobal();
    const merged: ChannelSettings = { ...current, ...nextRaw };
    const validated = this.validateUpdate(current, merged, { projectId });
    if (!validated.success) return validated;

    const stored = projectsRepo.mutateSettings(projectId, (settings) => ({
      ...settings,
      channels: validated.value,
    }));
    if (!stored) return Result.fail('Project not found', 'NOT_FOUND');

    realtimeService.publish('channels.updated', { projectId });
    logger.info('Project channels updated', { projectId });
    return Result.ok({ channels: validated.value, isCustom: true });
  },

  resetProject(
    projectId: string
  ): Promise<Result<{ channels: ChannelSettings; isCustom: boolean }>> {
    return runSettingsWrite(() => this.applyProjectReset(projectId));
  },

  async applyProjectReset(
    projectId: string
  ): Promise<Result<{ channels: ChannelSettings; isCustom: boolean }>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'NOT_FOUND');

    const access = checkProjectLicense(projectId);
    if (!access.success) return access;

    const globalConfig = await this.getGlobal();

    if (project.settings.channels) {
      const current = normalizeChannelSettings(project.settings.channels);
      const compatibility = this.validateUpdate(current, globalConfig, { projectId });
      if (!compatibility.success) {
        return Result.fail(
          `Cannot revert to global channels: ${compatibility.error}`,
          compatibility.code
        );
      }

      const stored = projectsRepo.mutateSettings(projectId, (settings) => {
        const { channels: _c, ...restSettings } = settings;
        return restSettings;
      });
      if (!stored) return Result.fail('Project not found', 'NOT_FOUND');
      realtimeService.publish('channels.updated', { projectId });
      logger.info('Project channels reverted to global', { projectId });
    }

    return Result.ok({ channels: globalConfig, isCustom: false });
  },
};
