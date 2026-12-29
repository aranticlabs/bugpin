import { Hono } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { brandingService } from '../../services/branding.service.js';
import { requireEEFeature } from '../../utils/ee.js';
import {
  LEGACY_CONSOLE_THEME_COLORS_PATH,
  legacyRouteAlias,
  withLegacyBrandingConfigFields,
} from '../../utils/legacy-api-names.js';

const app = new Hono();

// All admin branding modification routes require 'custom-branding' EE feature
// These routes are stubs that return 402 when EE is not available
// When EE is available, EE routes handle these endpoints instead
const requireBranding = requireEEFeature('custom-branding');

/**
 * GET /api/branding/config - Get branding configuration (public)
 * This is a CE route - no EE license required
 */
app.get('/config', async (c) => {
  try {
    const result = await brandingService.getBrandingConfig();

    if (!result.success) {
      return c.json({ success: false, error: result.error, message: result.error }, 500);
    }

    return c.json({ success: true, config: withLegacyBrandingConfigFields(c, result.value) });
  } catch (error) {
    return c.json(
      {
        success: false,
        error: 'GET_FAILED',
        message: 'Failed to get branding config',
      },
      500
    );
  }
});

app.post('/logo/:mode', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  // This handler is never reached - requireBranding returns 402
  return c.json({ success: true });
});

app.post('/favicon/:mode', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  return c.json({ success: true });
});

app.post('/icon/:mode', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  return c.json({ success: true });
});

app.put('/primary-color', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  return c.json({ success: true });
});

app.use(LEGACY_CONSOLE_THEME_COLORS_PATH, legacyRouteAlias);
app.on(
  'PUT',
  ['/console-theme-colors', LEGACY_CONSOLE_THEME_COLORS_PATH],
  authMiddleware,
  authorize(['admin']),
  requireBranding,
  async (c) => {
    return c.json({ success: true });
  }
);

app.delete('/logo/:mode', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  return c.json({ success: true });
});

app.delete('/icon/:mode', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  return c.json({ success: true });
});

app.delete('/favicon/:mode', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  return c.json({ success: true });
});

app.post('/reset', authMiddleware, authorize(['admin']), requireBranding, async (c) => {
  return c.json({ success: true });
});

export default app;
