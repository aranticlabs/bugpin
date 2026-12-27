import { Hono } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { requireEEFeature } from '../../utils/ee.js';

const webhooks = new Hono();

webhooks.use('*', authMiddleware);
webhooks.use('*', authorize(['admin']));
webhooks.use('*', requireEEFeature('webhooks'));

/**
 * CE Webhooks Routes (Stubs)
 *
 * These routes are stubs that return 402 when EE is not available.
 * When EE is available, EE routes are mounted first and handle these endpoints.
 *
 * Actual webhook functionality is implemented in:
 * - ee/src/features/webhooks/webhooks.service.ts
 * - ee/src/features/webhooks/webhooks.routes.ts
 */

webhooks.get('/', async (c) => {
  // This handler is never reached - requireEEFeature returns 402
  return c.json({ success: true, webhooks: [] });
});

webhooks.get('/:id', async (c) => {
  return c.json({ success: true });
});

webhooks.post('/', async (c) => {
  return c.json({ success: true });
});

webhooks.patch('/:id', async (c) => {
  return c.json({ success: true });
});

webhooks.delete('/:id', async (c) => {
  return c.json({ success: true });
});

webhooks.post('/:id/test', async (c) => {
  return c.json({ success: true });
});

export { webhooks as webhooksRoutes };
