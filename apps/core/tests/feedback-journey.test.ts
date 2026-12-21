import { expect, it } from 'bun:test';
import { defaultWidgetProfileConfig } from '@shared/widget-profiles';
import { widgetProfilesRepo } from '../src/database/repositories/widget-profiles.repo';
import { configureWidget } from './fixtures/widget-profile';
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
    configureWidget((config) => {
      config.feedback.enabled = true;
      config.feedback.forms = {
        categoryIds: ['feedback', 'rating'],
        defaultCategoryId: 'feedback',
      };
    });
    const project = await projectsRepo.create({ name: 'Checkout' });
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
    const inbox = async () =>
      Result.unwrap(
        await feedbackDashboardService.submissions({
          projectId,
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
    expect((await inbox()).entries[0]?.review).toBe('reviewed');
    const promote = () =>
      reportsService.promote(id, { title: 'Make the cart easier to find' }, 'editor');
    const results = await Promise.all([promote(), promote()]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(await send()).toBe(id);
    expect((await reportsRepo.find({ projectId })).total).toBe(1);
    expect((await inbox()).total).toBe(0);
    expect((await summary()).current).toEqual(metrics);
    expect((await summary()).outstanding).toBe(0);
  } finally {
    close();
  }
});

it('reports collection status for the selected project before its first submission', async () => {
  const close = await openPortalDatabase();
  try {
    configureWidget(({ feedback }) => {
      feedback.enabled = true;
      feedback.forms = { categoryIds: ['rating'], defaultCategoryId: 'rating' };
    });
    const project = await projectsRepo.create({ name: 'Reviews' });
    const other = await projectsRepo.create({ name: 'Reports only' });
    const reports = widgetProfilesRepo.create({
      name: 'Reports only',
      config: defaultWidgetProfileConfig(),
    });
    widgetProfilesRepo.assign(other.id, reports.id);
    const empty = async (projectId: string) =>
      Result.unwrap(
        await feedbackDashboardService.submissions({
          projectId,
          status: 'all',
          page: 1,
        })
      );
    expect((await empty(project.id)).collection).toEqual({
      hasProjects: true,
      feedbackProjectId: project.id,
      ratingsProjectId: project.id,
    });
    expect((await empty(other.id)).collection).toEqual({
      hasProjects: true,
    });
    const summary = Result.unwrap(
      await feedbackDashboardService.overview({ timeZone: 'UTC', range: 30, projectId: project.id })
    );
    expect(summary.collection).toEqual((await empty(project.id)).collection);
  } finally {
    close();
  }
});
