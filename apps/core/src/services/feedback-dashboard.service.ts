import { feedbackDashboardRepo } from '../database/repositories/feedback-dashboard.repo.js';
import { Result } from '../utils/result.js';
import { categoriesService } from './categories.service.js';
import { dashboardProjects } from './dashboard-projects.js';
import { feedbackOverview } from './feedback-analytics.js';
import type { OverviewQuery } from './dashboard-period.js';
import type {
  FeedbackFilters,
  FeedbackOverview,
  FeedbackPage,
  FeedbackTab,
} from '@shared/feedback';

interface SubmissionsQuery {
  projectId?: string;
  tab: FeedbackTab;
  page: number;
  onlyNew: boolean;
  includePromoted: boolean;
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
    return Result.ok(feedbackOverview(query, catalog, now, globalCategories));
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
    return Result.ok(
      feedbackDashboardRepo.list(
        { projectIds },
        query.tab,
        query.page,
        query.includePromoted,
        query.onlyNew,
        features
      )
    );
  },
};
