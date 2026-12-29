import { Hono } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { requireEEFeature } from '../../utils/ee.js';

const storage = new Hono();

storage.use('*', authMiddleware);

const requireS3Storage = requireEEFeature('s3-storage');

/**
 * CE S3 Storage Routes (Stubs)
 *
 * These routes are stubs that return 402 when EE is not available.
 * When EE is available, EE routes are mounted first and handle these endpoints.
 *
 * Actual S3 functionality is implemented in:
 * - ee/src/features/s3-storage/s3.service.ts
 * - ee/src/features/s3-storage/migration.service.ts
 * - ee/src/features/s3-storage/storage.routes.ts
 */

storage.get('/stats', authorize(['admin']), requireS3Storage, async (c) => {
  // This handler is never reached - requireS3Storage returns 402
  return c.json({ success: true });
});

storage.get('/migration/status', authorize(['admin']), requireS3Storage, async (c) => {
  return c.json({ success: true });
});

storage.get('/migration/stream', authorize(['admin']), requireS3Storage, async (c) => {
  return c.json({ success: true });
});

storage.post('/migrate', authorize(['admin']), requireS3Storage, async (c) => {
  return c.json({ success: true });
});

storage.post('/migrate/cancel', authorize(['admin']), requireS3Storage, async (c) => {
  return c.json({ success: true });
});

storage.post('/s3/test', authorize(['admin']), requireS3Storage, async (c) => {
  return c.json({ success: true });
});

export { storage as storageRoutes };
