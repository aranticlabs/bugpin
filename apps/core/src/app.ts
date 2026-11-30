import { Hono, Context, Next } from 'hono';
import { logger as honoLogger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';
import { requestBodyLimit } from './middleware/body-limit.js';
import { internalRoutes } from './routes/internal.js';
import { createApiRouter } from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { httpsEnforcement } from './middleware/https-enforcement.js';
import { proxyTrust } from './middleware/proxy-trust.js';
import { hostRouting } from './middleware/host-routing.js';
import { portalCsp } from './middleware/portal-csp.js';
import { config } from './config.js';
import { logger } from './utils/logger.js';
import { widgetCors } from './middleware/cors.js';
import { successorVersionLink } from './middleware/successor-link.js';
import {
  recordUnversionedWidgetConfig,
  rejectUnversionedWidgetApi,
} from './middleware/unsupported-widget.js';
import { API_V2_BASE_PATH, routingPath } from './utils/api-version.js';
import { serveConsole, serveBranding, serveEmailIcon, servePortal } from './routes/static.js';
import { CONSOLE_BASE_PATH } from '@shared/console-base-path';

// Extend Hono context with request ID
declare module 'hono' {
  interface ContextVariableMap {
    requestId: string;
  }
}

const LEGACY_CONSOLE_PATH = '/admin';

/**
 * Redirects the legacy console path to the console, keeping the rest of the path and the query.
 * The still-encoded pathname of the raw URL is used, so decoded characters never reach Location.
 * Routing matches the decoded path, so a percent-encoded prefix such as /%61dmin goes to the
 * console root instead of being cut at the wrong length.
 */
function redirectLegacyConsolePath(c: Context): Response {
  const { pathname, search } = new URL(c.req.url);
  const hasRawPrefix =
    pathname === LEGACY_CONSOLE_PATH || pathname.startsWith(`${LEGACY_CONSOLE_PATH}/`);
  const rest = hasRawPrefix ? pathname.slice(LEGACY_CONSOLE_PATH.length) || '/' : '/';
  return c.redirect(`${CONSOLE_BASE_PATH}${rest}${search}`, 302);
}

function redirectToConsoleRoot(c: Context): Response {
  return c.redirect(`${CONSOLE_BASE_PATH}/${new URL(c.req.url).search}`, 302);
}

/* Images that webmail clients without an image proxy load from the instance cross-origin */
const EMAIL_IMAGE_PATH = /^\/branding\/(?:email\/|(?:light|dark)\/logo[-.])/;

export function createApp(): Hono {
  // `/api/v2` is translated to `/api` here and nowhere else. The router is mounted once, so
  // every path rule below and in the routes applies to both forms.
  const app = new Hono({ getPath: routingPath });

  // Global Middleware

  // First, so the link also reaches responses that later middleware rejects
  app.use('/api/*', successorVersionLink);
  app.use('*', proxyTrust);
  app.use('*', hostRouting);

  // Host validation precedes redirects so unknown hosts cannot influence their destination.
  app.use('*', httpsEnforcement);

  // Security headers (with exception for widget.js to allow cross-origin loading)
  app.use('*', async (c, next) => {
    // Skip secure headers for widget.js to allow custom CORS
    if (c.req.path === '/widget.js') {
      return next();
    }
    return secureHeaders({
      permissionsPolicy: {
        displayCapture: ['self'],
      },
      crossOriginResourcePolicy: EMAIL_IMAGE_PATH.test(c.req.path) ? 'cross-origin' : 'same-origin',
    })(c, next);
  });

  // Request ID middleware - adds unique ID to each request for tracing
  app.use('*', async (c: Context, next: Next) => {
    const requestId = c.req.header('x-request-id') || crypto.randomUUID();
    c.set('requestId', requestId);
    c.header('X-Request-ID', requestId);

    // Set request ID in logger for correlation
    logger.setRequestId(requestId);

    try {
      await next();
    } finally {
      // Clear request ID after request completes
      logger.setRequestId(undefined);
    }
  });

  // Request logging (development only)
  if (config.isDev) {
    app.use('*', honoLogger());
  }

  // CORS applies to the public widget API only; every other route stays same-origin
  app.use('/api/widget/*', widgetCors);
  app.use('/api/widget/config/:apiKey', recordUnversionedWidgetConfig);
  app.use('/api/widget/*', rejectUnversionedWidgetApi);

  app.use('*', requestBodyLimit);

  // Routes

  app.route('/internal', internalRoutes);

  // Health check
  app.get('/health', (c) => {
    return c.json({
      success: true,
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: config.version,
    });
  });

  // API routes
  const apiRouter = createApiRouter();
  app.route('/api', apiRouter);

  // Admin Console and branding assets (static files)
  app.get('/branding/email/:file', serveEmailIcon);
  app.get('/branding/*', serveBranding);
  app.get(`${CONSOLE_BASE_PATH}/branding/*`, serveBranding);
  // Registered before the wildcard, which in Hono also matches the bare base path
  app.get(CONSOLE_BASE_PATH, redirectToConsoleRoot);
  app.all(`${CONSOLE_BASE_PATH}/*`, serveConsole);
  app.get(LEGACY_CONSOLE_PATH, redirectLegacyConsolePath);
  app.get(`${LEGACY_CONSOLE_PATH}/*`, redirectLegacyConsolePath);
  app.use('/reporter-portal', portalCsp);
  app.use('/reporter-portal/*', portalCsp);
  app.get('/reporter-portal', servePortal);
  app.get('/reporter-portal/*', servePortal);

  // Serve widget script
  app.get('/widget.js', async (c) => {
    const filePath = `${config.widgetDir}/widget.js`;

    try {
      const file = Bun.file(filePath);
      if (await file.exists()) {
        return new Response(file, {
          headers: {
            'Content-Type': 'application/javascript',
            'Cache-Control': 'public, max-age=3600', // 1 hour
            'Access-Control-Allow-Origin': '*', // Allow widget to be loaded from any domain
            'Cross-Origin-Resource-Policy': 'cross-origin',
          },
        });
      }
    } catch {
      // File not found
    }

    return c.json({ success: false, error: 'NOT_FOUND', message: 'Widget not found' }, 404);
  });

  // Root redirect
  app.get('/', (c) => {
    if (c.get('portalHost')) return c.redirect('/reporter-portal/');
    if (config.isProd) {
      return c.redirect(`${CONSOLE_BASE_PATH}/`);
    }
    return c.json({
      success: true,
      message: 'BugPin API Server',
      version: config.version,
      docs: API_V2_BASE_PATH,
    });
  });

  // Error Handling

  // Global error handler
  app.onError(errorHandler);

  // 404 handler
  app.notFound(notFoundHandler);

  return app;
}
