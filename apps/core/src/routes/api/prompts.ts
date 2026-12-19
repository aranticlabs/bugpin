import { Hono } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { promptsService } from '../../services/prompts.service.js';
import { errorStatus } from '../../utils/http-status.js';

export const promptRoutes = new Hono();

promptRoutes.use('*', authMiddleware, authorize(['admin']));

promptRoutes.get('/:projectId?', async (c) => {
  const result = await promptsService.bundle(c.req.param('projectId'));
  if (!result.success)
    return c.json(
      { success: false, error: result.code, message: result.error },
      errorStatus(result.code)
    );
  return c.json({ success: true, ...result.value });
});

promptRoutes.put('/:projectId?', async (c) => {
  const result = await promptsService.save(
    await c.req.json().catch(() => null),
    c.req.param('projectId')
  );
  if (!result.success)
    return c.json(
      { success: false, error: result.code, message: result.error },
      errorStatus(result.code)
    );
  return c.json({ success: true, ...result.value });
});
