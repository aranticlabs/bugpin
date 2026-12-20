import type { CategoryItem } from '@shared/categories';
import { feedbackDashboardRepo } from '../database/repositories/feedback-dashboard.repo.js';
import { Result } from '../utils/result.js';
import { categoriesService } from './categories.service.js';
import { dashboardProjects } from './dashboard-projects.js';
import { feedbackOverview } from './feedback-analytics.js';
import type { OverviewQuery } from './dashboard-period.js';
import type {
  FeedbackCollection,
  FeedbackFilters,
  FeedbackListFilters,
  FeedbackOverview,
  FeedbackPage,
  FeedbackTab,
} from '@shared/feedback';

interface SubmissionsQuery extends FeedbackListFilters {
  projectId?: string;
  tab: FeedbackTab;
  page: number;
}

function collection(catalog: { id: string; categories: CategoryItem[] }[]): FeedbackCollection {
  const result: FeedbackCollection = { hasProjects: catalog.length > 0, routedToReports: false };
  for (const project of catalog) {
    for (const item of project.categories) {
      if (!item.public || item.archived) continue;
      if (item.destination === 'feedback') result.feedbackProjectId ??= project.id;
      else if (item.preset === 'feedback' || item.preset === 'rating')
        result.routedToReports = true;
      if (item.fields.rating !== 'hidden') result.ratingsProjectId ??= project.id;
    }
  }
  return result;
}

export const feedbackDashboardService = {
  async overview(
    query: OverviewQuery & FeedbackFilters,
    now = Date.now()
  ): Promise<Result<FeedbackOverview>> {
    const projects = await dashboardProjects(query.projectId);
    if (!projects.success) return projects;
    const catalog = await Promise.all(
      projects.value.map(async (project) => ({
        ...project,
        categories: (await categoriesService.resolve(project.id)).categories,
      }))
    );
    const globalCategories = query.projectId
      ? []
      : (await categoriesService.getGlobal()).categories;
    return Result.ok({
      ...feedbackOverview(query, catalog, now, globalCategories),
      collection: collection(catalog),
    });
  },
  async submissions(query: SubmissionsQuery): Promise<Result<FeedbackPage>> {
    const projects = await dashboardProjects(query.projectId);
    if (!projects.success) return projects;
    const projectIds = projects.value.map((project) => project.id);
    const features: Record<string, string[]> = {};
    if (query.tab === 'features') {
      await Promise.all(
        projectIds.map(async (id) => {
          const { categories } = await categoriesService.resolve(id);
          features[id] = categories
            .filter((item) => item.preset === 'feature-request')
            .map((item) => item.id);
        })
      );
    }
    const { tab, status, rating, categoryId, source, search } = query;
    const page = feedbackDashboardRepo.list(
      projectIds,
      tab,
      { status, rating, categoryId, source, search },
      query.page,
      features
    );
    const narrowed = rating || categoryId || source || search;
    if (page.facets.status.all || tab === 'features' || narrowed || query.page !== 1)
      return Result.ok(page);
    const catalog = await Promise.all(
      projectIds.map(async (id) => ({
        id,
        categories: (await categoriesService.resolve(id)).categories,
      }))
    );
    return Result.ok({ ...page, collection: collection(catalog) });
  },
};
