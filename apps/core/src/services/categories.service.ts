import {
  categoryForm,
  defaultCategorySettings,
  type CategoryItem,
  type CategorySettings,
} from '@shared/categories';
import type { ProjectSettings, ReportCategories, ReportSource } from '@shared/types';
import { categoriesRepo } from '../database/repositories/categories.repo.js';
import { projectsRepo } from '../database/repositories/projects.repo.js';
import { categorySettingsSchema } from '../utils/category-schema.js';
import { checkProjectLicense } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { runSettingsWrite } from '../utils/settings-write-queue.js';
import { realtimeService } from './realtime.service.js';
import { settingsCacheService } from './settings-cache.service.js';

function effective(global: CategorySettings, settings?: ProjectSettings): CategorySettings {
  if (settings?.categories) return settings.categories;
  if (!settings?.archivedCategories?.length) return global;
  const inherited = new Set(global.categories.map((item) => item.id));
  const archives = settings.archivedCategories.filter((item) => !inherited.has(item.id));
  return { ...global, categories: [...global.categories, ...archives] };
}

type PresetConstraint = Pick<CategoryItem, 'id' | 'preset'> & { projectName?: string | null };

function presetConflict(items: CategoryItem[], constraints: PresetConstraint[]) {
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

function lockedIds(items: CategoryItem[], constraints: PresetConstraint[]) {
  const locked = new Set(constraints.map(({ id }) => id));
  return [...new Set(items.map(({ id }) => id).filter((id) => locked.has(id)))];
}

function builtinOptions(constraints: PresetConstraint[]): CategoryItem[] {
  const options: CategoryItem[] = [];
  for (const item of defaultCategorySettings().categories) {
    const preset = constraints.find(({ id }) => id === item.id)?.preset ?? item.preset;
    const restored = { ...item, preset, ...categoryForm(preset), public: false };
    if (!presetConflict([restored], constraints)) options.push(restored);
  }
  return options;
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

export const categoriesService = {
  async getGlobal(): Promise<CategorySettings> {
    return (await settingsCacheService.getAll()).categories ?? defaultCategorySettings();
  },

  async resolve(projectId: string): Promise<CategorySettings> {
    const project = await projectsRepo.findById(projectId);
    return effective(await this.getGlobal(), project?.settings);
  },

  async select(
    projectId: string,
    categoryId: string | undefined,
    source: ReportSource
  ): Promise<Result<CategoryItem | undefined>> {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail('Project not found', 'PROJECT_NOT_FOUND');
    const global = await this.getGlobal();
    const config = effective(global, project.settings);
    const legacy = source === 'widget' && categoryId === undefined;
    const id = legacy ? 'bug-report' : (categoryId ?? config.defaultCategoryId);
    const item = config.categories.find(
      (item) => item.id === id && !item.archived && (source === 'manual' || item.public)
    );
    if (item && (!legacy || item.preset === 'bug-report')) {
      const locked = categoriesRepo.lockedPreset(item.id);
      const inherited = global.categories.find((category) => category.id === item.id);
      const matches = locked
        ? locked === item.preset
        : !presetConflict([item], categoriesRepo.presetConstraints(projectId));
      if (matches && (!inherited || inherited.preset === item.preset)) return Result.ok(item);
    }
    if (legacy) return Result.ok(undefined);
    return Result.fail(
      'This category is unavailable. Choose another category.',
      'INVALID_CATEGORY'
    );
  },

  async getAllForClient() {
    const categories = await this.getGlobal();
    const projectCategories: Record<string, CategorySettings> = {};
    const customProjectIds: string[] = [];
    for (const project of await projectsRepo.findAll()) {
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

  async validateUpdate(
    current: CategorySettings,
    input: CategorySettings,
    projectId?: string
  ): Promise<Result<CategorySettings>> {
    const parsed = categorySettingsSchema.safeParse(input);
    if (!parsed.success)
      return Result.fail(
        parsed.error.issues[0]?.message ?? 'Invalid categories',
        'INVALID_CATEGORIES'
      );
    const next = parsed.data;
    const inherited = projectId ? (await this.getGlobal()).categories : [];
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
    const builtinIds = new Set(defaultCategorySettings().categories.map(({ id }) => id));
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
    return Result.ok(next);
  },

  saveProject(projectId: string, next: CategorySettings) {
    return runSettingsWrite(async () => {
      const project = await projectsRepo.findById(projectId);
      if (!project) return Result.fail<never>('Project not found', 'NOT_FOUND');
      const access = checkProjectLicense(projectId);
      if (!access.success) return access;
      const valid = await this.validateUpdate(
        effective(await this.getGlobal(), project.settings),
        next,
        projectId
      );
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

  resetProject(projectId: string) {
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
          .map((item) => ({ ...item, archived: true, public: false }));
        const conflict = presetConflict(
          [...global.categories, ...archivedCategories],
          categoriesRepo.presetConstraints(projectId)
        );
        if (conflict) return conflict;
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
