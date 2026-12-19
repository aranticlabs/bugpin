import { Hono } from 'hono';
import { rateLimiter, widgetSubmitKeyGenerator } from '../../middleware/rate-limit.js';
import { projectsService } from '../../services/projects.service.js';
import { promptsService } from '../../services/prompts.service.js';

export const promptPreferencesRoutes = new Hono();

promptPreferencesRoutes.post(
  '/prompt-preferences',
  rateLimiter({ name: 'prompt-preferences', keyGenerator: widgetSubmitKeyGenerator, max: 60 }),
  async (c) => {
    c.header('Cache-Control', 'no-store');
    const access = await projectsService.validateWidgetAccess(
      c.req.header('x-api-key') ?? '',
      c.req.header('origin')
    );
    if (!access.success)
      return c.json(
        { success: false, error: access.code, message: access.error },
        access.code === 'INVALID_API_KEY' ? 401 : 403
      );
    const result = promptsService.sync(access.value.id, await c.req.json().catch(() => null));
    if (!result.success)
      return c.json({ success: false, error: result.code, message: result.error }, 400);
    return c.json({ success: true, preferences: result.value });
  }
);
