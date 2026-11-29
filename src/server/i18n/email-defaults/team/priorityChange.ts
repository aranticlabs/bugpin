import type { TeamTemplateDefaults } from '@shared/types';
import { actionBlock, changeBlock, titleBlock } from '../styles.js';

export const priorityChange: TeamTemplateDefaults = {
  en: {
    subject: '[{{project.name}}] Report Priority Changed: {{report.title}}',
    html: [
      titleBlock('Report Priority Updated', {
        text: '{{project.name}}',
        display: '{{project.contextDisplay}}',
      }),
      '<h2 class="subject">{{report.title}}</h2>',
      '<p class="lead">The priority of this report in <strong>{{project.name}}</strong> has been changed.</p>',
      changeBlock('{{oldPriorityMark}}', '{{newPriorityMark}}'),
      actionBlock('{{report.url}}', 'View Report'),
    ].join('\n'),
  },
};
