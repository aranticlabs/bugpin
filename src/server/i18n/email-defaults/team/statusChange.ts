import type { TeamTemplateDefaults } from '@shared/types';
import { actionBlock, changeBlock, titleBlock } from '../styles.js';

export const statusChange: TeamTemplateDefaults = {
  en: {
    subject: '[{{project.name}}] Report Status Changed: {{report.title}}',
    html: [
      titleBlock('Report Status Updated', {
        text: '{{project.name}}',
        display: '{{project.contextDisplay}}',
      }),
      '<h2 class="subject">{{report.title}}</h2>',
      '<p class="lead">The status of this report in <strong>{{project.name}}</strong> has been updated.</p>',
      changeBlock('{{oldStatusMark}}', '{{newStatusMark}}'),
      actionBlock('{{report.url}}', 'View Report'),
    ].join('\n'),
  },
};
