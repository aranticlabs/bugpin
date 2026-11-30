import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from '../../node_modules/hono';
import { portalRoutes } from '../../src/routes/portal';
import { config } from '../../src/config';
import { closeDatabase, getDb, initDatabase, initSchema } from '../../src/database/database';
import { settingsRepo } from '../../src/database/repositories/settings.repo';
import { settingsCacheService } from '../../src/services/settings-cache.service';
import { clearAllRateLimits } from '../../src/middleware/rate-limit';

export const portalOrigin = 'https://bugpin.example.test';

export function createPortalTestApp(): Hono {
  const app = new Hono();
  app.route('/api/portal', portalRoutes);
  return app;
}

export async function openPortalDatabase(): Promise<() => void> {
  const original = { ...config };
  const directory = mkdtempSync(join(tmpdir(), 'bugpin-portal-'));
  closeDatabase();
  Object.assign(config, {
    dataDir: directory,
    dbPath: join(directory, 'bugpin.db'),
    screenshotsDir: join(directory, 'screenshots'),
    attachmentsDir: join(directory, 'attachments'),
    brandingDir: join(directory, 'branding'),
    avatarsDir: join(directory, 'avatars'),
    trustProxy: 'never',
  });
  await initDatabase();
  await initSchema();
  getDb().exec(
    readFileSync(
      join(import.meta.dir, '../../src/database/migrations/020_add_portal_operator_access.sql'),
      'utf8'
    )
  );
  await settingsRepo.updateAll({
    appUrl: portalOrigin,
    smtpEnabled: true,
    smtpConfig: { host: 'localhost', from: 'team@example.test' },
  });
  settingsCacheService.invalidate();
  clearAllRateLimits();
  return () => {
    closeDatabase();
    Object.assign(config, original);
    settingsCacheService.invalidate();
    clearAllRateLimits();
    rmSync(directory, { recursive: true, force: true });
  };
}

export function portalPost(
  app: Hono,
  path: string,
  body: unknown,
  cookie?: string
): Promise<Response> {
  return Promise.resolve(
    app.request(`${portalOrigin}/api/portal${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Origin: portalOrigin,
        'X-BugPin-Portal': '1',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    })
  );
}
