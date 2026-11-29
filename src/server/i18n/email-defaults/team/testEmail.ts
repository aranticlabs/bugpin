import type { TeamTemplateDefaults } from '@shared/types';
import { titleBlock } from '../styles.js';

export const testEmail: TeamTemplateDefaults = {
  en: {
    subject: 'Test Email from {{app.name}}',
    html: [
      titleBlock('Test Email'),
      '<h2 class="subject">SMTP Configuration Successful!</h2>',
      '<p class="lead">Your email server is configured correctly and able to send emails. You can now receive notifications for bug reports.</p>',
      '<p class="note">This is a test email sent from {{app.name}} to verify your SMTP settings.</p>',
    ].join('\n'),
  },
};
