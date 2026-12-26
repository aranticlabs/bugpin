import { isRetiredWidgetSetting } from '../utils/retired-widget-settings.js';
import { uploadLimitsSchema } from '../utils/upload-limits.js';
import { SUPPORTED_LOCALES } from '@shared/types';
import { projectsRepo, type CreateProjectData } from '../database/repositories/projects.repo.js';
import { reportsRepo } from '../database/repositories/reports.repo.js';
import { integrationsRepo } from '../database/repositories/integrations.repo.js';
import { webhooksRepo } from '../database/repositories/webhooks.repo.js';
import { categoriesService } from './categories.service.js';
import { widgetProfilesService, type ProfileResult } from './widget-profiles.service.js';
import { generateId } from '../utils/id.js';
import { usersService } from './users.service.js';
import { reporterPortalSettingsService } from './reporter-portal-settings.service.js';
import { realtimeService } from './realtime.service.js';
import { workflowService } from './workflow.service.js';
import { Result } from '../utils/result.js';
import {
  checkProjectLicense,
  ProjectLicenseError,
  projectLicenseForList,
} from '../utils/project-license.js';
import { logger } from '../utils/logger.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';
import {
  type Project,
  type ProjectSettings,
  type ProjectSettingsUpdate,
  type ProjectSummary,
} from '@shared/types';

// Matches the api_key_prefix length stored by the projects repository.
const API_KEY_PREFIX_LENGTH = 12;

// Types

export interface CreateProjectInput {
  name: string;
  settings?: ProjectSettingsUpdate;
}

export interface UpdateProjectInput {
  name?: string;
  settings?: ProjectSettingsUpdate;
  isActive?: boolean;
}

function validateOverrides(settings: ProjectSettingsUpdate): Result<void> {
  if (Object.keys(settings).some(isRetiredWidgetSetting))
    return Result.fail('Use a widget profile for widget settings.', 'VALIDATION_ERROR');
  if (settings.uploadLimits != null && !uploadLimitsSchema.safeParse(settings.uploadLimits).success)
    return Result.fail('Invalid upload limits', 'VALIDATION_ERROR');
  if (
    settings.correspondenceLanguage != null &&
    !SUPPORTED_LOCALES.includes(settings.correspondenceLanguage)
  )
    return Result.fail('Invalid correspondence language', 'VALIDATION_ERROR');
  return Result.ok(undefined);
}

function copyOverride<K extends keyof ProjectSettings>(
  target: ProjectSettings,
  source: ProjectSettingsUpdate,
  key: K
): void {
  const value = source[key];
  if (value !== null && value !== undefined) target[key] = value;
}

/** Drops every override set to null so the instance default applies again */
function withoutClearedOverrides(settings: ProjectSettingsUpdate): ProjectSettings {
  const result: ProjectSettings = {};
  for (const key of Object.keys(settings) as Array<keyof ProjectSettings>) {
    copyOverride(result, settings, key);
  }
  return result;
}

// Service

export const projectsService = {
  /**
   * Create a new project
   */
  create(input: CreateProjectInput): Promise<ProfileResult<Project>> {
    return runSettingsWrite(async () => {
      // Validate name
      if (!input.name || input.name.trim().length < 2) {
        return Result.fail('Project name must be at least 2 characters', 'INVALID_NAME');
      }

      if (input.name.length > 100) {
        return Result.fail('Project name must be at most 100 characters', 'INVALID_NAME');
      }

      const valid = validateOverrides(input.settings ?? {});
      if (!valid.success) return valid;
      const projectData: CreateProjectData = {
        name: input.name.trim(),
        settings: withoutClearedOverrides(input.settings ?? {}),
      };
      const portalSettings = await reporterPortalSettingsService.validate(
        projectData.settings ?? {}
      );
      if (!portalSettings.success) return portalSettings;

      if (projectData.settings?.archivedCategories) {
        return Result.fail(
          'Cannot create a project with archived categories.',
          'INVALID_CATEGORIES'
        );
      }
      const global = await categoriesService.getGlobal();
      const projectRef = { id: generateId('proj'), name: projectData.name, widgetProfileId: null };
      if (projectData.settings?.categories) {
        const catalog = categoriesService.validateUpdate(global, projectData.settings.categories, {
          project: projectRef,
          global,
        });
        if (!catalog.success) return catalog;
        projectData.settings.categories = catalog.value;
      } else {
        const compatible = widgetProfilesService.validateProjectCatalog(projectRef, global);
        if (!compatible.success) return compatible;
      }

      let project: Project;
      try {
        project = await projectsRepo.create(projectData, projectRef.id);
      } catch (error) {
        if (error instanceof ProjectLicenseError) return Result.fail(error.message, error.code);
        throw error;
      }

      if (project.settings.categories)
        realtimeService.publish('categories.updated', { projectId: project.id });
      logger.info('Project created', { projectId: project.id, name: project.name });
      return Result.ok(project);
    });
  },

  /**
   * Get a project by ID
   */
  async getById(id: string): Promise<Result<Project>> {
    const project = await projectsRepo.findById(id);

    if (!project) {
      return Result.fail('Project not found', 'NOT_FOUND');
    }

    const prerequisites = await reporterPortalSettingsService.checkPrerequisites();
    return Result.ok({
      ...project,
      licenseLocked: !checkProjectLicense(project.id).success,
      reporterPortalPrerequisites: prerequisites.success ? [] : (prerequisites.details ?? []),
    });
  },

  /**
   * Get a project by API key
   */
  async getByApiKey(apiKey: string): Promise<Result<Project>> {
    const project = await projectsRepo.findByApiKey(apiKey);

    if (!project) {
      return Result.fail('Project not found', 'NOT_FOUND');
    }

    return Result.ok(project);
  },

  /**
   * List all projects
   */
  async list(): Promise<Result<Project[]>> {
    const projects = await projectsRepo.findAll();
    const license = projectLicenseForList(projects.length);
    return Result.ok(
      projects.map((project) => ({
        ...project,
        licenseLocked: !checkProjectLicense(project.id, license).success,
      }))
    );
  },

  async listSummaries(
    options: { includeApiKeyPrefix?: boolean } = {}
  ): Promise<Result<ProjectSummary[]>> {
    const projects = await projectsRepo.findAll();
    const openCounts = await workflowService.countOpenPerProject();
    const latestReports = await reportsRepo.latestCreatedAtPerProject();
    const integrationTypes = await integrationsRepo.activeTypesPerProject();
    const license = projectLicenseForList(projects.length);
    return Result.ok(
      projects.map((project) => ({
        id: project.id,
        name: project.name,
        isActive: project.isActive,
        licenseLocked: !checkProjectLicense(project.id, license).success,
        openReportsCount: openCounts[project.id] ?? 0,
        reportsCount: project.reportsCount,
        createdAt: project.createdAt,
        lastReportAt: latestReports[project.id] ?? null,
        integrationTypes: integrationTypes[project.id] ?? [],
        ...(options.includeApiKeyPrefix && {
          apiKeyPrefix: project.apiKey.substring(0, API_KEY_PREFIX_LENGTH),
        }),
      }))
    );
  },

  /**
   * Update a project
   */
  update(id: string, input: UpdateProjectInput): Promise<Result<Project>> {
    // Settings are rewritten as a whole, so this waits for workflow writes to the same project.
    return runSettingsWrite(() => projectsService.applyUpdate(id, input));
  },

  async applyUpdate(id: string, input: UpdateProjectInput): Promise<Result<Project>> {
    const existing = await projectsRepo.findById(id);

    if (!existing) {
      return Result.fail('Project not found', 'NOT_FOUND');
    }

    const access = checkProjectLicense(id);
    if (!access.success) return access;

    // Validate name if provided
    if (input.name !== undefined) {
      if (input.name.trim().length < 2) {
        return Result.fail('Project name must be at least 2 characters', 'INVALID_NAME');
      }
      if (input.name.length > 100) {
        return Result.fail('Project name must be at most 100 characters', 'INVALID_NAME');
      }
    }

    const updates: Partial<Pick<Project, 'name' | 'settings' | 'isActive'>> = {};

    if (input.name !== undefined) {
      updates.name = input.name.trim();
    }

    if (input.settings !== undefined) {
      if ('categories' in input.settings || 'archivedCategories' in input.settings)
        return Result.fail('Use the project categories endpoint.', 'INVALID_CATEGORIES');
      const valid = validateOverrides(input.settings);
      if (!valid.success) return valid;
      const nextSettings = withoutClearedOverrides({ ...existing.settings, ...input.settings });
      if (input.settings.reporterPortal !== undefined) {
        const portalSettings = await reporterPortalSettingsService.validate(
          nextSettings,
          existing.settings
        );
        if (!portalSettings.success) return portalSettings;
      }
      const defaultAssigneeUserId = nextSettings.defaultAssigneeUserId;

      if (defaultAssigneeUserId) {
        const assigneeResult = await usersService.getAssignableById(defaultAssigneeUserId);
        if (!assigneeResult.success) {
          return Result.fail(assigneeResult.error, 'INVALID_DEFAULT_ASSIGNEE');
        }
      }

      updates.settings = nextSettings;
    }

    if (input.isActive !== undefined) {
      updates.isActive = input.isActive;
    }

    const project = await projectsRepo.update(id, updates);

    if (!project) {
      return Result.fail('Failed to update project', 'UPDATE_FAILED');
    }

    logger.info('Project updated', { projectId: id });
    realtimeService.invalidatePortalAccess({ projectId: id });
    return Result.ok(project);
  },

  /**
   * Delete a project (soft delete)
   */
  delete(id: string): Promise<Result<void>> {
    return runSettingsWrite(async () => {
      const existing = await projectsRepo.findById(id);

      if (!existing) {
        return Result.fail('Project not found', 'NOT_FOUND');
      }

      // Note: Associated reports and files will be kept (soft delete)
      // They can be cleaned up later if needed

      await projectsRepo.delete(id);
      realtimeService.invalidatePortalAccess({ projectId: id });
      if (existing.settings.categories || existing.settings.archivedCategories) {
        realtimeService.publish('categories.updated', { projectId: id });
      }

      logger.info('Project deleted', { projectId: id });
      return Result.ok(undefined);
    });
  },

  restore(id: string): Promise<ProfileResult<Project>> {
    return runSettingsWrite(async () => {
      const project = projectsRepo.findDeleted(id);
      if (!project) return Result.fail('Deleted project not found', 'NOT_FOUND');
      const portal = await reporterPortalSettingsService.validate(project.settings);
      if (!portal.success) return portal;
      const valid = categoriesService.validateRestore(project, await categoriesService.getGlobal());
      if (!valid.success) return valid;
      try {
        const restored = projectsRepo.restore(id);
        if (!restored) return Result.fail('Deleted project not found', 'NOT_FOUND');
        realtimeService.invalidatePortalAccess({ projectId: id });
        realtimeService.publish('categories.updated', { projectId: id });
        return Result.ok(restored);
      } catch (error) {
        if (error instanceof ProjectLicenseError) return Result.fail(error.message, error.code);
        throw error;
      }
    });
  },

  /**
   * Regenerate API key for a project
   */
  async regenerateApiKey(id: string): Promise<Result<Project>> {
    const access = checkProjectLicense(id);
    if (!access.success) return access;
    const existing = await projectsRepo.findById(id);

    if (!existing) {
      return Result.fail('Project not found', 'NOT_FOUND');
    }

    const project = await projectsRepo.regenerateApiKey(id);

    if (!project) {
      return Result.fail('Failed to regenerate API key', 'REGENERATE_FAILED');
    }

    logger.info('API key regenerated', { projectId: id });
    return Result.ok(project);
  },

  /**
   * Get project statistics
   */
  async getStats(id: string): Promise<Result<{ reportsCount: number; webhooksCount: number }>> {
    const existing = await projectsRepo.findById(id);

    if (!existing) {
      return Result.fail('Project not found', 'NOT_FOUND');
    }

    const reportsCount = await reportsRepo.countByProject(id);
    const webhooks = await webhooksRepo.findByProjectId(id);

    return Result.ok({
      reportsCount,
      webhooksCount: webhooks.length,
    });
  },

  /**
   * Validate origin against project's allowed origins
   */
  async validateOrigin(apiKey: string, origin: string): Promise<Result<boolean>> {
    const project = await projectsRepo.findByApiKey(apiKey);

    if (!project) {
      return Result.fail('Project not found', 'NOT_FOUND');
    }

    const allowedOrigins = project.settings?.security?.allowedOrigins ?? [];

    // Empty whitelist = allow all
    if (allowedOrigins.length === 0) {
      return Result.ok(true);
    }

    // Check if origin matches any allowed pattern
    const isAllowed = allowedOrigins.some((pattern) => matchOrigin(origin, pattern));

    return Result.ok(isAllowed);
  },

  /**
   * Reorder projects
   * Updates project positions based on the order of IDs in the array
   */
  async reorder(projectIds: string[]): Promise<Result<void>> {
    // Validate that all IDs exist
    const allExist = await projectsRepo.existsAll(projectIds);
    if (!allExist) {
      return Result.fail('One or more project IDs do not exist', 'INVALID_PROJECT_IDS');
    }

    await projectsRepo.reorder(projectIds);

    logger.info('Projects reordered', { count: projectIds.length });
    return Result.ok(undefined);
  },

  /**
   * Validate widget access (checks API key, project active status, and origin whitelist)
   */
  async validateWidgetAccess(apiKey: string, origin?: string): Promise<Result<Project>> {
    const project = await projectsRepo.findByApiKey(apiKey);

    if (!project) {
      return Result.fail('Invalid API key', 'INVALID_API_KEY');
    }

    const access = checkProjectLicense(project.id);
    if (!access.success) return access;

    if (!project.isActive) {
      return Result.fail('Project is not active', 'PROJECT_INACTIVE');
    }

    // Check origin if domain whitelist is configured
    const allowedOrigins = project.settings?.security?.allowedOrigins;
    if (allowedOrigins && allowedOrigins.length > 0 && origin) {
      let originDomain: string;
      try {
        originDomain = new URL(origin).hostname;
      } catch {
        // Malformed origin - reject
        return Result.fail('Invalid origin format', 'INVALID_ORIGIN');
      }

      const isAllowed = allowedOrigins.some(
        (domain) => originDomain === domain || originDomain.endsWith(`.${domain}`)
      );

      if (!isAllowed) {
        return Result.fail('Origin not allowed', 'ORIGIN_NOT_ALLOWED');
      }
    }

    return Result.ok(project);
  },
};

/**
 * Match origin against pattern with wildcard support
 */
function matchOrigin(origin: string, pattern: string): boolean {
  // Exact match
  if (origin === pattern) return true;

  // Convert pattern to regex
  const regexPattern = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&') // Escape special regex chars except *
    .replace(/\*/g, '.*'); // Convert * to .*

  const regex = new RegExp(`^${regexPattern}$`);
  return regex.test(origin);
}
