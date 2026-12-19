import {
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
  return { ...global, categories: [...global.categories, ...settings.archivedCategories] };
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
    const config = effective(await this.getGlobal(), project.settings);
    const legacy = source === 'widget' && categoryId === undefined;
    const id = legacy ? 'bug-report' : (categoryId ?? config.defaultCategoryId);
    const item = config.categories.find(
      (item) => item.id === id && !item.archived && (source === 'manual' || item.public)
    );
    if (legacy) return Result.ok(item?.preset === 'bug-report' ? item : undefined);
    if (!item)
      return Result.fail(
        'This category is unavailable. Choose another category.',
        'INVALID_CATEGORY'
      );
    return Result.ok(item);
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
    return {
      categories,
      projectCategories,
      customProjectIds,
      lockedIds: categoriesRepo.lockedIds(),
    };
  },

  async getProjectBundle(projectId: string) {
    const project = await projectsRepo.findById(projectId);
    if (!project) return Result.fail<never>('Project not found', 'NOT_FOUND');
    const global = await this.getGlobal();
    const categories = effective(global, project.settings);
    const locked = new Set(categoriesRepo.lockedIds());
    return Result.ok({
      categories,
      isCustom: Boolean(project.settings.categories),
      lockedIds: categories.categories.filter((item) => locked.has(item.id)).map((item) => item.id),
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
    const locked = new Set(categoriesRepo.lockedIds());
    const existing = new Map(current.categories.map((item) => [item.id, item]));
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
    const added = next.categories.filter((item) => !existing.has(item.id));
    if (added.length) {
      const reserved = new Set(defaultCategorySettings().categories.map((item) => item.id));
      if (projectId) {
        for (const item of (await this.getGlobal()).categories) reserved.add(item.id);
      }
      for (const project of await projectsRepo.findAll(true)) {
        if (project.id === projectId) continue;
        const items =
          project.settings.categories?.categories ?? project.settings.archivedCategories ?? [];
        for (const item of items) reserved.add(item.id);
      }
      const conflict = added.find((item) => reserved.has(item.id) || locked.has(item.id));
      if (conflict)
        return Result.fail(
          `Category ID "${conflict.id}" is already reserved.`,
          'INVALID_CATEGORIES'
        );
    }
    for (const item of next.categories) {
      if (locked.has(item.id) && existing.get(item.id)?.preset !== item.preset) {
        return Result.fail(
          `“${item.label}” has received submissions. Duplicate it to change its preset.`,
          'CATEGORY_ITEM_IN_USE'
        );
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
