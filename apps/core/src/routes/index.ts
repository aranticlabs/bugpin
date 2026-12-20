import { Hono } from 'hono';
import { eventsRoutes } from './api/events.js';
import { authRoutes } from './api/auth.js';
import { reportsRoutes } from './api/reports.js';
import { projectsRoutes } from './api/projects.js';
import { usersRoutes } from './api/users.js';
import { webhooksRoutes } from './api/webhooks.js';
import { settingsRoutes } from './api/settings.js';
import { versionRoutes } from './api/version.js';
import { integrationsRoutes } from './api/integrations.js';
import { notificationPreferences } from './api/notification-preferences.js';
import { userPreferencesRoutes } from './api/user-preferences.js';
import { storageRoutes } from './api/storage.js';
import brandingRoutes from './api/branding.js';
import licenseRoutes from './api/license.js';
import { apiTokensRoutes } from './api/api-tokens.js';
import { customTemplatesRoutes } from './api/custom-templates.js';
import { whiteLabelRoutes } from './api/white-label.js';
import { reporterMessagesRoutes } from './api/reporter-messages.js';
import { reportHistoryRoutes } from './api/report-history.js';
import { dashboardRoutes } from './api/dashboard.js';
import { gamificationRoutes } from './api/gamification.js';
import { widgetInvitationRoutes } from './api/widget-invitations.js';
import { invitationPreferencesRoutes } from './widget/invitation-preferences.js';
import { widgetRoutes } from './widget/submit.js';
import { githubWebhookRoutes } from './api/github-webhook.js';
import { publicFilesRoutes } from './api/public-files.js';
import { invitationsRoutes } from './api/invitations.js';
import { passwordResetRoutes } from './api/password-reset.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireApiAccessToCreateTokens } from '../middleware/api-access.js';
import { twoFactorRoutes } from './api/two-factor.js';
import { passkeyRoutes } from './api/passkeys.js';
import { getEERoutes } from '../utils/ee.js';
import { logger } from '../utils/logger.js';
import { portalRoutes } from './portal/index.js';
import { reportersRoutes } from './api/reporters.js';
import { reportOwnerRoutes } from './api/report-owner.js';

export function createApiRouter(): Hono {
  const api = new Hono();
  api.route('/portal', portalRoutes);
  api.route('/events', eventsRoutes);

  // Mount core CE API routes
  api.route('/auth/two-factor', twoFactorRoutes);
  api.route('/auth/passkeys', passkeyRoutes);
  api.route('/auth', authRoutes);
  api.route('/reports', reportsRoutes);
  api.route('/reports', reportOwnerRoutes);
  api.route('/reporters', reportersRoutes);
  api.route('/reports', reporterMessagesRoutes);
  api.route('/reports', reportHistoryRoutes);
  api.route('/dashboard', dashboardRoutes);
  api.route('/gamification', gamificationRoutes);
  api.route('/projects', projectsRoutes);
  api.route('/users', usersRoutes);
  api.route('/settings', settingsRoutes);
  api.route('/version', versionRoutes);
  api.route('/integrations', integrationsRoutes);
  api.route('/notification-preferences', notificationPreferences);
  api.route('/user-preferences', userPreferencesRoutes);
  api.route('/license', licenseRoutes);
  api.route('/webhooks/github', githubWebhookRoutes);

  // Runs before both the EE and CE token routes
  api.use('/tokens', authMiddleware, requireApiAccessToCreateTokens);

  // Mount EE routes first if available (they take priority over CE routes)
  // EE routes handle the actual feature implementation when licensed
  const eeRoutes = getEERoutes();
  const eeRoutePaths = new Set<string>();
  for (const [path, routes] of eeRoutes) {
    logger.debug('Mounting EE routes', { path });
    api.route(path, routes);
    eeRoutePaths.add(path);
  }

  // Mount CE routes for EE features (return 402 when EE is not available)
  // Skip mounting if EE routes are already handling that path
  if (!eeRoutePaths.has('/tokens')) {
    api.route('/tokens', apiTokensRoutes);
  }
  if (!eeRoutePaths.has('/webhooks')) {
    api.route('/webhooks', webhooksRoutes);
  }
  if (!eeRoutePaths.has('/storage')) {
    api.route('/storage', storageRoutes);
  }
  // Branding routes are split - CE has widget colors, EE has admin branding
  // Always mount the CE branding routes since they have different endpoints
  api.route('/branding', brandingRoutes);

  // Custom templates (EE feature - CE stub returns 402)
  if (!eeRoutePaths.has('/templates')) {
    api.route('/templates', customTemplatesRoutes);
  }

  // White-label (EE feature - CE stub returns 402)
  if (!eeRoutePaths.has('/white-label')) {
    api.route('/white-label', whiteLabelRoutes);
  }

  // Mount widget routes (public)
  api.route('/widget', widgetRoutes);
  api.route('/widget', invitationPreferencesRoutes);
  api.route('/widget-invitations', widgetInvitationRoutes);

  // Mount public files routes (public, no auth)
  api.route('/public/files', publicFilesRoutes);

  // Mount invitations routes (public, no auth)
  api.route('/invitations', invitationsRoutes);
  api.route('/password-reset', passwordResetRoutes);

  return api;
}
