import type { Context, MiddlewareHandler } from 'hono';
import { projectsService } from '../services/projects.service.js';
import {
  widgetPackageCompatibilityService,
  type WidgetConfigRequest,
} from '../services/widget-package-compatibility.service.js';
import { isVersionedApiRequest } from '../utils/api-version.js';
import { logger } from '../utils/logger.js';

const widgetUnsupportedBody = {
  success: false,
  error: 'WIDGET_UNSUPPORTED',
  message:
    'This bug report widget is outdated, so your report could not be sent. Reload the page, or contact the site owner.',
} as const;

export function widgetConfigRequest(c: Context, projectId: string): WidgetConfigRequest {
  return {
    projectId,
    integration: c.req.query('integration'),
    widgetVersion: c.req.query('widgetVersion'),
    origin: c.req.header('origin'),
    referer: c.req.header('referer'),
  };
}

/**
 * Records the package version of a widget that loads its config from the unversioned path,
 * before `rejectUnversionedWidgetApi` refuses it, so the Admin Console still lists it.
 * Recording is best effort: the widget is refused either way.
 */
export const recordUnversionedWidgetConfig: MiddlewareHandler = async (c, next) => {
  // Only npm widgets that send their version are recorded, so other requests skip the lookup.
  const recordable = c.req.query('integration') === 'npm' && Boolean(c.req.query('widgetVersion'));
  if (recordable && c.req.method === 'GET' && !isVersionedApiRequest(c)) {
    try {
      const project = await projectsService.validateWidgetAccess(c.req.param('apiKey') ?? '');
      if (project.success)
        await widgetPackageCompatibilityService.observeConfigRequest(
          widgetConfigRequest(c, project.value.id)
        );
    } catch (error) {
      logger.warn('Failed to record the version of a refused widget', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  await next();
};

/**
 * Widgets that call the unversioned `/api/widget/*` predate the server and are refused with a
 * message they show on submit. It runs after the widget CORS middleware, so the refusal is
 * readable cross-origin and preflight requests are answered before they get here.
 */
export const rejectUnversionedWidgetApi: MiddlewareHandler = async (c, next) => {
  if (isVersionedApiRequest(c)) return next();
  return c.json(widgetUnsupportedBody, 410);
};
