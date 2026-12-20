import { expect, it } from 'bun:test';
import { defaultCategorySettings } from '@shared/categories';
import { getDb } from '../src/database/database';
import { projectsRepo } from '../src/database/repositories/projects.repo';
import { reportsRepo } from '../src/database/repositories/reports.repo';
import { widgetRoutes } from '../src/routes/widget/submit';
import { feedbackDashboardService } from '../src/services/feedback-dashboard.service';
import { feedbackReviewService } from '../src/services/feedback-review.service';
import { reportsService } from '../src/services/reports.service';
import { Result } from '../src/utils/result';
import { openPortalDatabase } from './portal/helpers';

it('counts a retried invitation once through team review and promotion', async () => {
  const close = await openPortalDatabase();
  try {
    getDb().exec(`INSERT INTO users (id, email, password_hash, name, role) VALUES
      ('editor','editor@example.com','hash','Editor','editor')`);
    const categories = defaultCategorySettings();
    categories.categories.find((category) => category.id === 'rating')!.public = true;
    const project = await projectsRepo.create({ name: 'Checkout', settings: { categories } });
    const projectId = project.id;
    const payload = {
      categoryId: 'rating',
      rating: 4,
      description: 'Hard to find the cart',
      expectedDestination: 'feedback',
      submissionId: 'checkout-test-001',
      invitationId: 'checkout',
      invitationQuestion: 'How was checkout?',
    };
    const send = async () => {
      const response = await widgetRoutes.request('/submit', {
        method: 'POST',
        headers: { 'x-api-key': project.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { reportId: string };
      expect([200, 201], JSON.stringify(json)).toContain(response.status);
      return json.reportId;
    };
    const id = await send();
    expect(await send()).toBe(id);
    const summary = async () =>
      Result.unwrap(
        await feedbackDashboardService.overview({
          projectId,
          timeZone: 'UTC',
          range: 30,
          source: 'widget',
          invitation: 'invited',
          invitationProjectId: projectId,
          invitationId: payload.invitationId,
        })
      );
    const ratings = async () =>
      Result.unwrap(
        await feedbackDashboardService.submissions({
          projectId,
          tab: 'ratings',
          status: 'all',
          page: 1,
        })
      );
    const metrics = { ratings: 1, written: 1, average: 4, satisfaction: 100, requests: 0 };
    expect((await summary()).current).toEqual(metrics);
    expect((await summary()).outstanding).toBe(1);
    expect(Result.unwrap(feedbackReviewService.count(projectId))).toBe(1);
    expect((await reportsRepo.find({ projectId })).total).toBe(0);
    expect(Result.unwrap(feedbackReviewService.review([id], true, 'editor'))).toBe(1);
    expect((await summary()).outstanding).toBe(0);
    expect((await ratings()).entries[0]?.review).toBe('reviewed');
    const promote = () =>
      reportsService.promote(id, { title: 'Make the cart easier to find' }, 'editor');
    const results = await Promise.all([promote(), promote()]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(await send()).toBe(id);
    expect((await reportsRepo.find({ projectId })).total).toBe(1);
    expect((await ratings()).total).toBe(1);
    expect((await ratings()).entries[0]).toMatchObject({
      id,
      rating: 4,
      review: 'promoted',
      invitationId: 'checkout',
      invitationQuestion: payload.invitationQuestion,
    });
    expect((await summary()).current).toEqual(metrics);
    expect((await summary()).outstanding).toBe(0);
  } finally {
    close();
  }
});

it('reports collection status for the selected project before its first submission', async () => {
  const close = await openPortalDatabase();
  try {
    const categories = defaultCategorySettings();
    const rating = categories.categories[3];
    rating.public = true;
    rating.destination = 'reports';
    categories.categories[2].public = true;
    categories.categories[2].archived = true;
    const project = await projectsRepo.create({ name: 'Reviews', settings: { categories } });
    const other = await projectsRepo.create({ name: 'Default', settings: {} });
    const empty = async (projectId: string) =>
      Result.unwrap(
        await feedbackDashboardService.submissions({
          projectId,
          tab: 'feedback',
          status: 'all',
          page: 1,
        })
      );
    expect((await empty(project.id)).collection).toEqual({
      hasProjects: true,
      ratingsProjectId: project.id,
      routedToReports: true,
    });
    expect((await empty(other.id)).collection).toEqual({
      hasProjects: true,
      routedToReports: false,
    });
    const summary = Result.unwrap(
      await feedbackDashboardService.overview({ timeZone: 'UTC', range: 30, projectId: project.id })
    );
    expect(summary.collection).toEqual((await empty(project.id)).collection);
  } finally {
    close();
  }
});
