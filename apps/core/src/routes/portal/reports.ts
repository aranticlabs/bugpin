import { Hono } from 'hono';
import {
  portalReaderAuthMiddleware,
  reporterAuthMiddleware,
} from '../../middleware/reporter-auth.js';
import { validate, validatedQuery } from '../../middleware/validate.js';
import { portalReportsService } from '../../services/portal-reports.service.js';
import { portalReportQuerySchema, portalFeedbackQuerySchema } from '../../utils/portal-schemas.js';
import { errorStatus } from '../../utils/http-status.js';

export const portalReportsRoutes = new Hono();
portalReportsRoutes.get(
  '/feedback',
  reporterAuthMiddleware,
  validate({ query: portalFeedbackQuerySchema }),
  (c) => {
    const result = portalReportsService.feedback(
      c.get('reporter').id,
      validatedQuery(c, portalFeedbackQuerySchema)
    );
    if (!result.success)
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    return c.json({ success: true, ...result.value });
  }
);
portalReportsRoutes.get(
  '/reports',
  portalReaderAuthMiddleware,
  validate({ query: portalReportQuerySchema }),
  async (c) => {
    const result = await portalReportsService.list(
      c.get('portalScope'),
      validatedQuery(c, portalReportQuerySchema)
    );
    if (!result.success)
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    return c.json({ success: true, ...result.value });
  }
);
portalReportsRoutes.get('/reports/:id', portalReaderAuthMiddleware, async (c) => {
  const result = await portalReportsService.detail(c.req.param('id'), c.get('portalScope'));
  if (!result.success)
    return c.json(
      { success: false, error: result.code, message: result.error },
      errorStatus(result.code)
    );
  return c.json({ success: true, report: result.value });
});
