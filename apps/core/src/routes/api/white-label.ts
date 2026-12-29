import { Hono } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { requireEEFeature } from '../../utils/ee.js';

const app = new Hono();

app.use('*', authMiddleware);
app.use('*', authorize(['admin']));
app.use('*', requireEEFeature('white-label'));

app.get('/config', async (c) => {
  // This handler is never reached if EE is not available
  // The requireEEFeature middleware returns 402
  return c.json({
    success: true,
    config: {
      enabled: false,
      hideFooterBranding: false,
      hideEmailBranding: false,
      hidePoweredBy: false,
    },
  });
});

app.put('/config', async (c) => {
  return c.json({ success: true });
});

app.post('/reset', async (c) => {
  return c.json({ success: true });
});

export const whiteLabelRoutes = app;
