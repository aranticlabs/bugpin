import type { TeamTemplateDefaults } from '@shared/types';
import { actionBlock, titleBlock } from '../styles.js';

export const assignment: TeamTemplateDefaults = {
  en: {
    subject: '[{{project.name}}] Report Assigned to You: {{report.title}}',
    html: [
      titleBlock('Report Assigned to You', {
        text: '{{project.name}}',
        display: '{{project.contextDisplay}}',
      }),
      '<h2 class="subject">{{report.title}}</h2>',
      '<p class="lead">A report in <strong>{{project.name}}</strong> has been assigned to <strong>{{assignee.name}}</strong>. Please review the details below and take any necessary action.</p>',
      '<p class="lead">{{report.description}}</p>',
      actionBlock('{{report.url}}', 'View Report'),
    ].join('\n'),
  },
};
