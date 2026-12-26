import { projectsRepo } from '../database/repositories/projects.repo.js';
import { transaction } from '../database/database.js';
import { feedbackReviewRepo } from '../database/repositories/feedback-review.repo.js';
import { reportHistoryRepo } from '../database/repositories/report-history.repo.js';
import { checkProjectLicense, projectLicenseForList } from '../utils/project-license.js';
import { Result } from '../utils/result.js';
import { realtimeService } from './realtime.service.js';

function changeReview(reportId: string, reviewed: boolean, userId: string | null): boolean {
  if (!feedbackReviewRepo.setReviewed(reportId, reviewed ? userId : null)) return false;
  reportHistoryRepo.insert({
    reportId,
    userId,
    action: reviewed ? 'feedback_reviewed' : 'feedback_reopened',
  });
  return true;
}

export const feedbackReviewService = {
  async canRead(report: { status?: string | null; projectId: string }): Promise<boolean> {
    if (report.status != null) return true;
    return (
      checkProjectLicense(report.projectId).success &&
      !!(await projectsRepo.findById(report.projectId))
    );
  },

  count(projectId?: string): Result<number> {
    if (projectId && !checkProjectLicense(projectId).success)
      return Result.fail('Project unavailable', 'FORBIDDEN');
    const counts = feedbackReviewRepo.outstanding(projectId);
    const license = projectLicenseForList(counts.length);
    return Result.ok(
      counts.reduce(
        (sum, item) =>
          checkProjectLicense(item.projectId, license).success ? sum + item.count : sum,
        0
      )
    );
  },

  review(ids: string[], reviewed: boolean, userId: string): Result<number> {
    const distinct = [...new Set(ids)];
    if (!distinct.length || ids.length > 100)
      return Result.fail('Select between 1 and 100 items', 'VALIDATION_ERROR');
    const result = transaction(() => {
      const items = feedbackReviewRepo.pending(distinct);
      if (
        items.length !== distinct.length ||
        items.some((item) => !checkProjectLicense(item.projectId).success)
      )
        return Result.fail<never>('Feedback unavailable', 'NOT_FOUND');
      return Result.ok(items.filter(({ id }) => changeReview(id, reviewed, userId)));
    });
    if (!result.success) return result;
    for (const { id, projectId } of result.value)
      realtimeService.publish('reporter_activity.changed', { reportId: id, projectId });
    return Result.ok(result.value.length);
  },

  reopenOnReply(reportId: string): void {
    changeReview(reportId, false, null);
  },
};
