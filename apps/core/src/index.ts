import { createApp } from './app.js';
import { initDatabase, initSchema, runMigrations, closeDatabase } from './database/database.js';
import { proxyTokenService } from './services/proxy-token.service.js';
import { authService } from './services/auth.service.js';
import { cleanupService } from './services/cleanup.service.js';
import { syncQueueService } from './services/integrations/sync-queue.service.js';
import { settingsCacheService } from './services/settings-cache.service.js';
import { settingsService } from './services/settings.service.js';
import { warnIfHttpsEnforcementOverridden } from './middleware/https-enforcement.js';
import { initDefaultBrandingUrls } from './storage/files.js';
import { initializeEE } from './utils/ee.js';
import { config } from './config.js';
import { logger } from './utils/logger.js';
import { MAX_REQUEST_BODY_SIZE } from './utils/request-limits.js';

async function main(): Promise<void> {
  logger.info('Starting BugPin server...');

  if (config.trustProxy === 'token') {
    const proxyToken = proxyTokenService.initialize();
    if (!proxyToken.success) throw new Error(proxyToken.error);
  }

  logger.info('Initializing database...');
  try {
    await initDatabase();
  } catch (error) {
    logger.error('Failed to initialize database', error);
    process.exit(1);
  }

  logger.info('Initializing database schema...');
  try {
    await initSchema();
  } catch (error) {
    logger.error('Failed to initialize schema', error);
    process.exit(1);
  }

  logger.info('Running database migrations...');
  try {
    await runMigrations();
  } catch (error) {
    logger.error('Failed to run migrations', error);
    process.exit(1);
  }

  // Warm up settings cache (fail-fast if DB unavailable)
  logger.info('Warming up settings cache...');
  try {
    await settingsService.seedAppUrl();
    await settingsCacheService.warmup();
    logger.info('Settings cache ready');
    await warnIfHttpsEnforcementOverridden();
  } catch (error) {
    logger.error('FATAL: Failed to warm up settings cache', error);
    logger.error('Database may not be ready. Exiting...');
    process.exit(1);
  }

  logger.info('Checking admin user...');
  const result = await authService.bootstrapAdmin();

  if (result.success) {
    if (result.value) {
      logger.info(`Admin user created: ${result.value.email}`);
    } else {
      logger.info('Admin user already exists');
    }
  } else {
    logger.warn('Failed to bootstrap admin user', { error: result.error });
  }

  logger.info('Initializing branding assets...');
  try {
    await initDefaultBrandingUrls();
    logger.info('Branding assets initialized');
  } catch (error) {
    logger.warn('Failed to initialize branding assets', { error });
  }

  logger.info('Checking Enterprise Edition...');
  try {
    await initializeEE();
  } catch (error) {
    logger.warn('Failed to initialize Enterprise Edition', { error });
  }

  const app = createApp();

  const server = Bun.serve({
    idleTimeout: 60,
    maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
    port: config.port,
    hostname: config.host,
    fetch: app.fetch,
  });

  logger.info(`BugPin server running at http://${server.hostname}:${server.port}`);
  logger.info(`Environment: ${config.nodeEnv}`);

  cleanupService.startCleanupScheduler();
  syncQueueService.start();

  // Graceful shutdown
  const shutdown = (): void => {
    logger.info('Shutting down server...');
    cleanupService.stopCleanupScheduler();
    syncQueueService.stop();
    server.stop();
    closeDatabase();
    logger.info('Server shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  logger.error('Fatal error starting server', error);
  process.exit(1);
});
