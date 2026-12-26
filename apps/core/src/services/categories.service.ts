import {
  categoryForm,
  categoryDestinationConflicts,
  matchesPresetDestination,
  selectPortalCategory,
  type CategoryItem,
  toCategoryCatalog,
  type CatalogCategory,
  type CategoryCatalog,
} from '@shared/categories';
import { selectWidgetCategory, type WidgetProfileConfig } from '@shared/widget-profiles';
import type { Project, ProjectSettings, ReportCategories, ReportSource } from '@shared/types';
import { categoriesRepo } from '../database/repositories/categories.repo.js';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { categorySettingsSchema } from '../utils/category-schema.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';
import { realtimeService } from './realtime.service.js';
import { settingsCacheService } from './settings-cache.service.js';
import { widgetProfilesService, type ProfileResult } from './widget-profiles.service.js';

function effective(global: CategoryCatalog, settings?: ProjectSettings): CategoryCatalog {
  if (settings?.categories) return settings.categories;
  if (!settings?.archivedCategories?.length) return global;
  const inherited = new Set(global.categories.map((item) => item.id));
  const archives = settings.archivedCategories.filter((item) => !inherited.has(item.id));
  return { ...global, categories: [...global.categories, ...archives] };
}

type PresetConstraint = Pick<CatalogCategory, 'id' | 'preset'> & { projectName?: string | null };

function presetConflict(
  items: Pick<CatalogCategory, 'id' | 'preset' | 'label'>[],
  constraints: PresetConstraint[]
) {
  const proposed = new Map(items.map((item) => [item.id, item]));
  for (const { id, preset, projectName } of constraints) {
    const item = proposed.get(id);
    if (item && item.preset !== preset) {
      const reason = projectName
        ? `shares its preset with project “${projectName}”`
        : 'has a shared or previously used preset';
      return Result.fail<never>(
        `“${item.label}” ${reason}. Duplicate the category to change it.`,
        'CATEGORY_ITEM_IN_USE'
      );
    }
  }
  return undefined;
}

function lockedIds(items: CatalogCategory[], constraints: PresetConstraint[]) {
  const locked = new Set(constraints.map(({ id }) => id));
  return [...new Set(items.map(({ id }) => id).filter((id) => locked.has(id)))];
}

function destinationConflict(items: CatalogCategory[]) {
  const [conflict] = categoryDestinationConflicts(items, categoriesRepo.destinationLocks());
  if (conflict)
    return Result.fail<never>(
      `Category "${conflict.id}" must target ${conflict.expected}. Duplicate the category to change its destination.`,
      'CATEGORY_ITEM_IN_USE'
    );
  return undefined;
}

function builtinOptions(constraints: PresetConstraint[]): CatalogCategory[] {
  const options: CatalogCategory[] = [];
  const locks = categoriesRepo.destinationLocks();
  for (const item of toCategoryCatalog().categories) {
    const preset = constraints.find(({ id }) => id === item.id)?.preset ?? item.preset;
    const restored = { ...item, preset, ...categoryForm(preset), portalVisible: false };
    if (
      !presetConflict([restored], constraints) &&
      !categoryDestinationConflicts([restored], locks).length
    )
      options.push(restored);
  }
  return options;
}

export function toIntakeCategory({ portalVisible, ...item }: CatalogCategory): CategoryItem {
  return { ...item, public: portalVisible };
}

export function submissionCategory(item?: CategoryItem): ReportCategories {
  return item
    ? {
        categoryId: item.id,
        originalCategoryId: item.id,
        originalCategoryLabel: item.label,
        originalCategoryPreset: item.preset,
      }
    : {};
}

interface ProjectCategoryBundle {
  categories: CategoryCatalog;
  globalCategories: CategoryCatalog;
  isCustom: boolean;
  lockedIds: string[];
}

function validateSelection(
  projectId: string,
  global: CategoryCatalog,
  item: CategoryItem | undefined
): Result<CategoryItem> {
  if (item && matchesPresetDestination(item)) {
    const destination = categoriesRepo.lockedDestination(item.id);
    if (destination && destination !== item.destination)
      return Result.fail('The category destination has changed.', 'INVALID_CATEGORY');
    const locked = categoriesRepo.lockedPreset(item.id);
    const inherited = global.categories.find((category) => category.id === item.id);
    const matches = locked
      ? locked === item.preset
      : !presetConflict([item], categoriesRepo.presetConstraints(projectId));
    if (matches && (!inherited || inherited.preset === item.preset)) return Result.ok(item);
  }
  return Result.fail('This category is unavailable. Choose another category.', 'INVALID_CATEGORY');
}

export const categoriesService = {
  effective,

  async getGlobal(): Promise<CategoryCatalog> {
    return (await settingsCacheService.getAll()).categories ?? toCategoryCatalog();
  },

  async resolve(projectId: string): Promise<CategoryCatalog> {
    const project = await projectsRepo.findById(projectId);
    return effective(await this.getGlobal(), project?.settings);
  },

  async select(
    projectId: string,
    categoryId: string | undefined,
    source: ReportSource
  ): Promise<Result<CategoryItem>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'PROJECT_NOT_FOUND');
    if (source === 'widget') {
      const selection = await this.selectWidget(project, categoryId);
      return selection.success ? Result.ok(selection.value.category) : selection;
    }
    const global = await this.getGlobal();
    const config = effective(global, project.settings);
    const category =
      source === 'portal'
        ? selectPortalCategory(config, categoryId)
        : config.categories.find(
            (entry) => entry.id === (categoryId ?? config.defaultCategoryId) && !entry.archived
          );
    return validateSelection(projectId, global, category && toIntakeCategory(category));
  },

  async selectWidget(
    project: Project,
    categoryId?: string
  ): Promise<Result<{ category: CategoryItem; config: WidgetProfileConfig }>> {
    const resolved = await widgetProfilesService.resolveForProject(project);
    if (!resolved.success)
      return Result.fail(
        'This category is unavailable. Choose another category.',
        'INVALID_CATEGORY'
      );
    const { profile, catalog } = resolved.value;
    const global = project.settings.categories ? await this.getGlobal() : catalog;
    const selected = validateSelection(
      project.id,
      global,
      selectWidgetCategory(profile.config, catalog, categoryId)
    );
    return selected.success
      ? Result.ok({ category: selected.value, config: profile.config })
      : selected;
  },

  async getAllForClient() {
    const categories = await this.getGlobal();
    const projectCategories: Record<string, CategoryCatalog> = {};
    const customProjectIds: string[] = [];
    for (const project of await projectsRepo.findNonDefaultSettings()) {
      if (project.settings.categories) customProjectIds.push(project.id);
      if (project.settings.categories || project.settings.archivedCategories) {
        projectCategories[project.id] = effective(categories, project.settings);
      }
    }
    const constraints = categoriesRepo.presetConstraints();
    const builtinCategories = builtinOptions(constraints);
    return {
      categories,
      builtinCategories,
      projectCategories,
      customProjectIds,
      lockedIds: lockedIds([...categories.categories, ...builtinCategories], constraints),
    };
  },

  async getProjectBundle(projectId: string) {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail<never>('Project not found', 'NOT_FOUND');
    const global = await this.getGlobal();
    const categories = effective(global, project.settings);
    return Result.ok({
      categories,
      globalCategories: global,
      isCustom: Boolean(project.settings.categories),
      lockedIds: lockedIds(
        [...categories.categories, ...global.categories],
        [...categoriesRepo.presetConstraints(projectId), ...global.categories]
      ),
    });
  },

  validateUpdate(
    current: CategoryCatalog,
    input: CategoryCatalog,
    context?: { project: Pick<Project, 'id' | 'name' | 'widgetProfileId'>; global: CategoryCatalog }
  ): ProfileResult<CategoryCatalog> {
    const projectId = context?.project.id;
    const parsed = categorySettingsSchema.safeParse(input);
    if (!parsed.success)
      return Result.fail(
        parsed.error.issues[0]?.message ?? 'Invalid categories',
        'INVALID_CATEGORIES'
      );
    const next = parsed.data;
    const destination = destinationConflict(next.categories);
    if (destination) return destination;
    const inherited = context?.global.categories ?? [];
    const constraints = categoriesRepo.presetConstraints(projectId);
    const conflict = presetConflict(next.categories, [...inherited, ...constraints]);
    if (conflict) return conflict;
    const existing = new Set(current.categories.map((item) => item.id));
    const retained = new Set(next.categories.map((item) => item.id));
    const removed = current.categories.filter((item) => !retained.has(item.id));
    if (removed.length) {
      const used = categoriesRepo.referencedIds(projectId);
      const blocked = removed.find((item) => used.has(item.id));
      if (blocked)
        return Result.fail(
          `“${blocked.label}” is in use. Archive it instead.`,
          'CATEGORY_ITEM_IN_USE'
        );
    }
    const inheritedIds = new Set(inherited.map((item) => item.id));
    const builtinIds = new Set(toCategoryCatalog().categories.map(({ id }) => id));
    const reserved = new Set(constraints.map(({ id }) => id));
    let deletedIds: Set<string> | undefined;
    for (const { id } of next.categories) {
      if (existing.has(id) || inheritedIds.has(id)) continue;
      if (!projectId && builtinIds.has(id)) continue;
      deletedIds ??= categoriesRepo.deletedProjectCategoryIds();
      if (builtinIds.has(id) || reserved.has(id) || deletedIds.has(id)) {
        return Result.fail(`Category ID "${id}" is already reserved.`, 'INVALID_CATEGORIES');
      }
    }
    const valid = context
      ? widgetProfilesService.validateProjectCatalog(context.project, next)
      : widgetProfilesService.validateGlobalCatalog(next);
    return valid.success ? Result.ok(next) : valid;
  },

  validateRestore(project: Project, global: CategoryCatalog): ProfileResult<void> {
    const catalog = effective(global, project.settings);
    const stored =
      project.settings.categories?.categories ?? project.settings.archivedCategories ?? [];
    const conflict =
      destinationConflict(stored) ??
      presetConflict(stored, [
        ...global.categories,
        ...categoriesRepo.presetConstraints(project.id),
      ]);
    if (conflict) return conflict;
    const parsed = categorySettingsSchema.safeParse(catalog);
    if (!parsed.success)
      return Result.fail(
        parsed.error.issues[0]?.message ?? 'Invalid categories',
        'INVALID_CATEGORIES'
      );
    return widgetProfilesService.validateProjectCatalog(project, parsed.data);
  },

  saveProject(
    projectId: string,
    next: CategoryCatalog
  ): Promise<ProfileResult<ProjectCategoryBundle>> {
    return runSettingsWrite(async () => {
      const project = await projectsRepo.findById(projectId);
      if (!project) return Result.fail<never>('Project not found', 'NOT_FOUND');
      const access = checkProjectLicense(projectId);
      if (!access.success) return access;
      const global = await this.getGlobal();
      const valid = this.validateUpdate(effective(global, project.settings), next, {
        project,
        global,
      });
      if (!valid.success) return valid;
      const stored = projectsRepo.mutateSettings(
        projectId,
        ({ archivedCategories: _archives, ...settings }) => ({
          ...settings,
          categories: valid.value,
        })
      );
      if (!stored) return Result.fail<never>('Project not found', 'NOT_FOUND');
      realtimeService.publish('categories.updated', { projectId });
      return this.getProjectBundle(projectId);
    });
  },

  resetProject(projectId: string): Promise<ProfileResult<ProjectCategoryBundle>> {
    return runSettingsWrite(async () => {
      const project = await projectsRepo.findById(projectId);
      if (!project) return Result.fail<never>('Project not found', 'NOT_FOUND');
      const access = checkProjectLicense(projectId);
      if (!access.success) return access;
      if (project.settings.categories) {
        const global = await this.getGlobal();
        const inherited = new Set(global.categories.map((item) => item.id));
        const used = categoriesRepo.referencedIds(projectId);
        const archivedCategories = project.settings.categories.categories
          .filter((item) => !inherited.has(item.id) && used.has(item.id))
          .map((item) => ({ ...item, archived: true, portalVisible: false }));
        const next = { ...global, categories: [...global.categories, ...archivedCategories] };
        const conflict =
          destinationConflict(next.categories) ??
          presetConflict(next.categories, categoriesRepo.presetConstraints(projectId));
        if (conflict) return conflict;
        const valid = widgetProfilesService.validateProjectCatalog(project, next);
        if (!valid.success) return valid;
        const stored = projectsRepo.mutateSettings(
          projectId,
          ({ categories: _categories, ...settings }) => ({
            ...settings,
            archivedCategories: archivedCategories.length ? archivedCategories : undefined,
          })
        );
        if (!stored) return Result.fail<never>('Project not found', 'NOT_FOUND');
        realtimeService.publish('categories.updated', { projectId });
      }
      return this.getProjectBundle(projectId);
    });
  },
};
