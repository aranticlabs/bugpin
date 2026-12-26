import { toCategoryCatalog, type CategoryCatalog, type CategorySettings } from '@shared/categories';
import {
  defaultWidgetProfileConfig,
  effectiveForms,
  enabledPurposes,
  widgetProfileIssues,
  WIDGET_PURPOSES,
  type CreateWidgetProfile,
  type EffectiveForms,
  type UpdateWidgetProfile,
  type WidgetProfile,
  type WidgetProfileConfig,
  type WidgetProfileIssue,
  type WidgetProfileScope,
  type WidgetProfileSummary,
  type WidgetPurpose,
} from '@shared/widget-profiles';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { widgetProfilesRepo as profiles } from '../database/repositories/widget-profiles.repo.js';
import { generateId } from '../utils/id.js';
import { logger } from '../utils/logger.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';
import { settingsCacheService } from './settings-cache.service.js';
import type { WidgetProjectCatalog } from '../database/repositories/interfaces.js';
import type { Project } from '@shared/types';

type Catalog = CategoryCatalog | CategorySettings;
type Assignment = Pick<Project, 'id' | 'name' | 'widgetProfileId'>;
export type ProfileResult<T> = Result<T> & { issues?: WidgetProfileIssue[] };

export interface ResolvedWidgetProfile {
  profile: WidgetProfile;
  catalog: CategoryCatalog;
  forms: Record<WidgetPurpose, EffectiveForms>;
}

function conflict(issues: WidgetProfileIssue[]): ProfileResult<never> {
  const messages = issues.map((issue) => {
    if (issue.kind === 'no-purpose') return 'Enable at least one widget purpose.';
    const purpose = issue.purpose === 'reports' ? 'Reports' : 'Feedback & Ratings';
    const ids = issue.unavailableCategoryIds?.join(', ');
    if (issue.kind === 'invalid-selection') {
      return ids
        ? `Choose available ${purpose} forms. Unavailable forms: ${ids}.`
        : `Select at least one distinct ${purpose} form and keep the default in that selection.`;
    }
    const target = issue.projectName ? `Project “${issue.projectName}”` : 'The global catalog';
    return `${target} has no available ${purpose} forms (${ids}). Select another form or change the profile.`;
  });
  return { success: false, code: 'WIDGET_PROFILE_INCOMPATIBLE', error: messages.join(' '), issues };
}

function check(config: WidgetProfileConfig, scope: WidgetProfileScope): ProfileResult<void> {
  const issues = widgetProfileIssues(config, scope);
  return issues.length ? conflict(issues) : Result.ok(undefined);
}

function lookup(id: string | null): Result<WidgetProfile> {
  const profile = id === null ? profiles.findDefault() : profiles.findById(id);
  return profile ? Result.ok(profile) : Result.fail('Widget profile not found.', 'NOT_FOUND');
}

function checkLicenses(projects: WidgetProjectCatalog[]): Result<void> {
  for (const project of projects) {
    const access = checkProjectLicense(project.projectId);
    if (!access.success)
      return Result.fail(`Project “${project.projectName}”: ${access.error}`, access.code);
  }
  return Result.ok(undefined);
}

function activeCatalogs() {
  const { global, projects } = profiles.catalogs();
  const active = projects.filter((project) => project.deletedAt === null);
  const library = [global, ...active.filter((p) => !p.inheritsCatalog).map((p) => p.catalog)];
  return { global, projects: active, library };
}

function stale() {
  return Result.fail<never>(
    'This widget profile has changed. Reload it before saving again.',
    'WIDGET_PROFILE_STALE'
  );
}

function transaction<T>(work: () => ProfileResult<T>): ProfileResult<T> {
  try {
    return profiles.transaction(work);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('UNIQUE constraint failed: widget_profiles.name')
    ) {
      return Result.fail(
        'A widget profile already uses this name. Choose another name.',
        'WIDGET_PROFILE_NAME_TAKEN'
      );
    }
    logger.error('Widget profile write failed', error);
    return Result.fail('Could not save widget profile changes.', 'WIDGET_PROFILE_WRITE_FAILED');
  }
}

function write<T>(work: () => ProfileResult<T>): Promise<ProfileResult<T>> {
  return runSettingsWrite(async () => transaction(work));
}

function recommended(purposes: WidgetPurpose[], catalogs: CategoryCatalog[]) {
  const config = defaultWidgetProfileConfig(purposes);
  for (const purpose of purposes) {
    for (const catalog of catalogs) {
      const { forms } = defaultWidgetProfileConfig([purpose], catalog)[purpose];
      if (forms.categoryIds.length) {
        config[purpose].forms = forms;
        break;
      }
    }
  }
  return config;
}

function create(
  name: string,
  source: WidgetProfile | undefined,
  purposes: WidgetPurpose[],
  assignToProjectId?: string
): ProfileResult<WidgetProfile> {
  if (!purposes.length) return conflict([{ kind: 'no-purpose' }]);
  const { projects, library } = activeCatalogs();
  const targets = projects.filter((p) => p.projectId === assignToProjectId);
  if (assignToProjectId !== undefined && !targets.length) {
    return Result.fail('Project not found.', 'NOT_FOUND');
  }
  const access = checkLicenses(targets);
  if (!access.success) return access;
  const catalogs = targets.length ? [targets[0].catalog] : library;
  const config = source ? structuredClone(source.config) : recommended(purposes, catalogs);
  if (source) {
    for (const purpose of WIDGET_PURPOSES) {
      const settings = config[purpose];
      const enabled = purposes.includes(purpose);
      if (enabled && !settings.enabled && !settings.forms.categoryIds.length) {
        settings.forms = recommended([purpose], catalogs)[purpose].forms;
      }
      settings.enabled = enabled;
    }
    for (const item of config.feedback.invitations.invitations) item.id = generateId('inv');
  }
  const valid = check(config, { projects: targets, availableCatalogs: library });
  if (!valid.success) return valid;
  return Result.ok(profiles.create({ name, config, assignToProjectId }));
}

export const widgetProfilesService = {
  list(): Result<WidgetProfileSummary[]> {
    return Result.ok(profiles.summaries());
  },

  getById(id: string): Result<WidgetProfile> {
    return lookup(id);
  },

  async resolveForProject(project: Project): Promise<ProfileResult<ResolvedWidgetProfile>> {
    const catalog = toCategoryCatalog(
      project.settings.categories ?? (await settingsCacheService.getAll()).categories
    );
    const result = lookup(project.widgetProfileId ?? null);
    if (!result.success) return result;
    const profile = result.value;
    const valid = check(profile.config, {
      projects: [{ projectId: project.id, projectName: project.name, catalog }],
    });
    if (!valid.success) return valid;
    return Result.ok({
      profile,
      catalog,
      forms: {
        reports: effectiveForms(profile.config, catalog, 'reports'),
        feedback: effectiveForms(profile.config, catalog, 'feedback'),
      },
    });
  },

  validateProjectCatalog(project: Assignment, catalog: Catalog): ProfileResult<void> {
    const result = lookup(project.widgetProfileId ?? null);
    if (!result.success) return result;
    return check(result.value.config, {
      projects: [{ projectId: project.id, projectName: project.name, catalog }],
    });
  },

  validateGlobalCatalog(catalog: Catalog): ProfileResult<void> {
    const { projects } = activeCatalogs();
    const affected = projects.filter((p) => p.inheritsCatalog);
    const issues = profiles.findAll().flatMap((profile) => {
      const targets = affected.filter(
        (p) => p.widgetProfileId === profile.id || (p.widgetProfileId === null && profile.isDefault)
      );
      if (!profile.isDefault && !targets.length) return [];
      return widgetProfileIssues(profile.config, {
        defaultCatalog: profile.isDefault ? catalog : undefined,
        projects: targets.map((p) => ({ ...p, catalog })),
      });
    });
    return issues.length ? conflict(issues) : Result.ok(undefined);
  },

  create(input: CreateWidgetProfile) {
    return write(() => {
      const source =
        input.sourceProfileId === undefined ? undefined : lookup(input.sourceProfileId);
      if (source && !source.success) return source;
      return create(input.name, source?.value, input.enabledPurposes, input.assignToProjectId);
    });
  },

  duplicate(id: string, name: string) {
    return write(() => {
      const source = lookup(id);
      if (!source.success) return source;
      return create(name, source.value, enabledPurposes(source.value.config));
    });
  },

  update(id: string, input: UpdateWidgetProfile) {
    return write<WidgetProfile>(() => {
      const current = lookup(id);
      if (!current.success) return current;
      if (current.value.updatedAt !== input.expectedUpdatedAt) return stale();
      const { global, projects, library } = activeCatalogs();
      const valid = check(input.config, {
        projects: projects.filter(
          (p) => p.widgetProfileId === id || (current.value.isDefault && p.widgetProfileId === null)
        ),
        defaultCatalog: current.value.isDefault ? global : undefined,
        availableCatalogs: library,
      });
      if (!valid.success) return valid;
      const additions = new Set(
        input.config.feedback.invitations.invitations.map((item) => item.id)
      );
      for (const item of current.value.config.feedback.invitations.invitations)
        additions.delete(item.id);
      if (
        additions.size &&
        profiles
          .findAll()
          .some(
            (profile) =>
              profile.id !== id &&
              profile.config.feedback.invitations.invitations.some((item) => additions.has(item.id))
          )
      ) {
        return Result.fail(
          'Another widget profile uses this invitation ID. Choose a new ID.',
          'WIDGET_INVITATION_ID_TAKEN'
        );
      }
      const saved = profiles.update(id, input);
      return saved ? Result.ok(saved) : stale();
    });
  },

  setDefault(id: string) {
    return write<WidgetProfile>(() => {
      const next = lookup(id);
      if (!next.success) return next;
      const { global, projects } = activeCatalogs();
      const inheritors = projects.filter((p) => p.widgetProfileId === null);
      const valid = check(next.value.config, { projects: inheritors, defaultCatalog: global });
      if (!valid.success) return valid;
      return Result.ok(profiles.setDefault(id));
    });
  },

  assign(projectId: string, profileId: string | null): Promise<ProfileResult<Project>> {
    return runSettingsWrite(async () => {
      const result = transaction<void>(() => {
        const [target] = profiles.catalogs(projectId).projects;
        if (!target || target.deletedAt !== null)
          return Result.fail('Project not found.', 'NOT_FOUND');
        const access = checkLicenses([target]);
        if (!access.success) return access;
        const next = lookup(profileId);
        if (!next.success) return next;
        const valid = check(next.value.config, { projects: [target] });
        if (!valid.success) return valid;
        return profiles.assign(projectId, profileId)
          ? Result.ok(undefined)
          : Result.fail('Project not found.', 'NOT_FOUND');
      });
      if (!result.success) return result;
      const project = await projectsRepo.findById(projectId);
      return project ? Result.ok(project) : Result.fail('Project not found.', 'NOT_FOUND');
    });
  },

  delete(id: string, reassignTo?: string | null) {
    return write<void>(() => {
      const current = lookup(id);
      if (!current.success) return current;
      if (current.value.isDefault) {
        return Result.fail(
          'Choose another default before deleting this profile.',
          'WIDGET_PROFILE_DEFAULT'
        );
      }
      if (reassignTo === id)
        return Result.fail('Choose a different profile.', 'INVALID_REASSIGNMENT');
      const targets = profiles.catalogs().projects.filter((p) => p.widgetProfileId === id);
      if (reassignTo === undefined && targets.length) {
        const names = targets.map((p) => p.projectName).join(', ');
        return Result.fail(
          `Reassign these projects before deleting the profile: ${names}.`,
          'WIDGET_PROFILE_IN_USE'
        );
      }
      if (reassignTo !== undefined) {
        const next = lookup(reassignTo);
        if (!next.success) return next;
        // Deleted projects do not occupy seats. Their license is checked on restoration.
        const access = checkLicenses(targets.filter((project) => project.deletedAt === null));
        if (!access.success) return access;
        const valid = check(next.value.config, { projects: targets });
        if (!valid.success) return valid;
      }
      return profiles.delete(id, reassignTo)
        ? Result.ok(undefined)
        : Result.fail(
            'Could not delete the widget profile. Reload and retry.',
            'WIDGET_PROFILE_IN_USE'
          );
    });
  },
};
