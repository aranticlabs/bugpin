import type { TeamTemplateDefaults } from '@shared/types';
import { actionBlock, titleBlock } from '../styles.js';

export const invitation: TeamTemplateDefaults = {
  en: {
    subject: "You've been invited to {{app.name}}",
    html: [
      titleBlock("You're Invited!"),
      '<p class="lead"><strong>{{inviter.name}}</strong> has invited you to join {{app.name}} as a team member.</p>',
      '<p class="lead">Click the button below to accept the invitation and set up your account:</p>',
      actionBlock('{{invite.url}}', 'Accept Invitation'),
      '<p class="note">If the button doesn\'t work, copy and paste this link into your browser:<br><a class="url" href="{{invite.url}}">{{invite.url}}</a></p>',
      '<p class="note">This invitation will expire in {{invite.expiresInDays}} days.</p>',
      '<p class="note">If you didn\'t expect this invitation, you can safely ignore this email.</p>',
    ].join('\n'),
  },
};
