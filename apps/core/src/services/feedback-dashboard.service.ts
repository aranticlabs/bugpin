import type { Project } from '@shared/types';
import { widgetProfilesService } from './widget-profiles.service.js';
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
} from '@shared/feedback';

interface SubmissionsQuery extends FeedbackListFilters {
  projectId?: string;
  page: number;
}

async function collection(projects: Project[]): Promise<FeedbackCollection> {
  const result: FeedbackCollection = { hasProjects: projects.length > 0 };
  for (const project of projects) {
    const { id } = project;
    const profile = await widgetProfilesService.resolveForProject(project);
    if (!profile.success) continue;
    const { reports, feedback } = profile.value.forms;
    if (feedback.categories.length) result.feedbackProjectId ??= id;
    if (
      [...reports.categories, ...feedback.categories].some(
        (item) => item.fields.rating !== 'hidden'
      )
    )
      result.ratingsProjectId ??= id;
    if (result.feedbackProjectId && result.ratingsProjectId) break;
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
        id: project.id,
        name: project.name,
        categories: (await categoriesService.resolve(project.id)).categories,
      }))
    );
    const globalCategories = query.projectId
      ? []
      : (await categoriesService.getGlobal()).categories;
    return Result.ok({
      ...feedbackOverview(query, catalog, now, globalCategories),
      collection: await collection(projects.value),
    });
  },
  async submissions(query: SubmissionsQuery): Promise<Result<FeedbackPage>> {
    const projects = await dashboardProjects(query.projectId);
    if (!projects.success) return projects;
    const projectIds = projects.value.map((project) => project.id);
    const { status, rating, categoryId, source, search } = query;
    const page = feedbackDashboardRepo.list(
      projectIds,
      { status, rating, categoryId, source, search },
      query.page
    );
    const narrowed = rating || categoryId || source || search;
    if (page.facets.status.all || narrowed || query.page !== 1) return Result.ok(page);
    return Result.ok({ ...page, collection: await collection(projects.value) });
  },
};
