import type { TeamTemplateDefaults } from '@shared/types';
import { actionBlock, titleBlock } from '../styles.js';

export const passwordReset: TeamTemplateDefaults = {
  en: {
    subject: 'Reset your {{app.name}} password',
    html: [
      titleBlock('Reset Your Password'),
      '<p class="lead">Hi {{user.name}},</p>',
      '<p class="lead">An administrator asked {{app.name}} to send you a link to choose a new password.</p>',
      actionBlock('{{reset.url}}', 'Choose a New Password'),
      '<p class="note">This link expires in {{reset.expiresInHours}} hours and can be used once.</p>',
      '<p class="note">If you didn\'t expect this email, you can ignore it. Your current password keeps working until you choose a new one.</p>',
    ].join('\n'),
  },
};
