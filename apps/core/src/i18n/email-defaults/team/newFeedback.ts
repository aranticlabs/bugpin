import type { TeamTemplateDefaults } from '@shared/types';
import { actionBlock, titleBlock } from '../styles.js';

export const newFeedback: TeamTemplateDefaults = {
  en: {
    subject: '[{{project.name}}] New feedback: {{report.title}}',
    html: [
      titleBlock('New feedback', {
        text: '{{project.name}}',
        display: '{{project.contextDisplay}}',
      }),
      '<h2 class="subject">{{report.title}}</h2>',
      actionBlock('{{report.url}}', 'View feedback'),
    ].join('\n'),
  },
};
