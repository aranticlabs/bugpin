import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { formRating } from '../../utils/submission-schema.js';
import { reporterAuthMiddleware } from '../../middleware/reporter-auth.js';
import { limitPortalUploads, portalRateLimit } from '../../middleware/portal-rate-limit.js';
import { portalSubmissionsService } from '../../services/portal-submissions.service.js';
import { errorStatus } from '../../utils/http-status.js';
import { MAX_MESSAGE_FILES } from '../../utils/request-limits.js';

export const portalSubmissionsRoutes = new Hono();
portalSubmissionsRoutes.post(
  '/reports',
  reporterAuthMiddleware,
  portalRateLimit('submissionsPerReporterPerHour', 3600),
  portalRateLimit('submissionsPerReporterPerDay', 86400),
  limitPortalUploads,
  async (c, next) => {
    if (!c.req.header('content-type')?.includes('multipart/form-data'))
      return c.json(
        { success: false, error: 'VALIDATION_ERROR', message: 'Expected a report form' },
        400
      );
    const result = await portalSubmissionsService.uploadBodyLimit(c.get('reporter').id);
    if (!result.success)
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    return bodyLimit({
      maxSize: result.value.maxSize,
      onError: (context) =>
        context.json(
          {
            success: false,
            error: result.value.errorCode,
            message: 'Report upload is too large',
          },
          413
        ),
    })(c, next);
  },
  async (c) => {
    try {
      const form = await c.req.raw.formData();
      const values = [...form.getAll('files[]'), ...form.getAll('files')];
      if (values.length > MAX_MESSAGE_FILES || values.some((value) => typeof value === 'string'))
        return c.json(
          {
            success: false,
            error: 'INVALID_FILE',
            message: 'Attach at most 5 image or video files',
          },
          400
        );
      const fields = [
        'projectId',
        'title',
        'description',
        'priority',
        'categoryId',
        'rating',
        'submissionId',
      ];
      if (
        fields.some((key) => form.getAll(key).length > 1) ||
        [...form.keys()].some((key) => ![...fields, 'files[]', 'files'].includes(key))
      )
        return c.json(
          { success: false, error: 'VALIDATION_ERROR', message: 'Invalid report form' },
          400
        );
      const result = await portalSubmissionsService.create(
        c.get('reporter').id,
        {
          projectId: form.get('projectId'),
          title: form.get('title') ?? undefined,
          priority: form.get('priority') ?? undefined,
          categoryId: form.get('categoryId') ?? undefined,
          submissionId: form.get('submissionId') ?? undefined,
          rating: formRating(form.get('rating') ?? undefined),
          description: form.get('description') ?? undefined,
        },
        values.filter((value) => typeof value !== 'string')
      );
      if (!result.success)
        return c.json(
          { success: false, error: result.code, message: result.error },
          errorStatus(result.code)
        );
      return c.json({ success: true, report: result.value }, 201);
    } catch (error) {
      if (error instanceof Error && error.name === 'BodyLimitError')
        return c.json(
          { success: false, error: 'PAYLOAD_TOO_LARGE', message: 'Report upload is too large' },
          413
        );
      return c.json(
        { success: false, error: 'VALIDATION_ERROR', message: 'Invalid report form' },
        400
      );
    }
  }
);
