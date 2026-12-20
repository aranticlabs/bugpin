import { Hono } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { widgetInvitationsService } from '../../services/widget-invitations.service.js';
import { errorStatus } from '../../utils/http-status.js';

export const widgetInvitationRoutes = new Hono();

widgetInvitationRoutes.use('*', authMiddleware, authorize(['admin']));

widgetInvitationRoutes.get('/:projectId?', async (c) => {
  const result = await widgetInvitationsService.bundle(c.req.param('projectId'));
  if (!result.success)
    return c.json(
      { success: false, error: result.code, message: result.error },
      errorStatus(result.code)
    );
  return c.json({ success: true, ...result.value });
});

widgetInvitationRoutes.put('/:projectId?', async (c) => {
  const result = await widgetInvitationsService.save(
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
