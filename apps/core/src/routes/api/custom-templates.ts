import { Hono } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { requireEEFeature } from '../../utils/ee.js';

const app = new Hono();

app.use('*', authMiddleware);
app.use('*', authorize(['admin']));
app.use('*', requireEEFeature('custom-templates'));

app.get('/', async (c) => {
  // This handler is never reached if EE is not available
  // The requireEEFeature middleware returns 402
  return c.json({ success: true, templates: [] });
});

app.get('/:type', async (c) => {
  return c.json({ success: true, template: null });
});

app.put('/:type', async (c) => {
  return c.json({ success: true });
});

app.post('/:type/preview', async (c) => {
  return c.json({ success: true });
});

app.post('/:type/reset', async (c) => {
  return c.json({ success: true });
});

export const customTemplatesRoutes = app;
