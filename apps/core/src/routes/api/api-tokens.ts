import { Hono } from 'hono';
import { authMiddleware } from '../../middleware/auth.js';
import { requireEEFeature } from '../../utils/ee.js';

const app = new Hono();

app.use('*', authMiddleware);
app.use('*', requireEEFeature('api-access'));

/**
 * CE API Tokens Routes (Stubs)
 *
 * These routes are stubs that return 402 when EE is not available.
 * When EE is available, EE routes are mounted first and handle these endpoints.
 *
 * Actual API token functionality is implemented in:
 * - ee/src/features/api-access/api-tokens.service.ts
 * - ee/src/features/api-access/api-tokens.routes.ts
 */

app.get('/', async (c) => {
  // This handler is never reached - requireEEFeature returns 402
  return c.json({ success: true, tokens: [] });
});

app.post('/', async (c) => {
  return c.json({ success: true });
});

app.get('/:id', async (c) => {
  return c.json({ success: true });
});

app.delete('/:id', async (c) => {
  return c.json({ success: true });
});

app.delete('/', async (c) => {
  return c.json({ success: true });
});

export const apiTokensRoutes = app;
