import type { TeamTemplateDefaults } from '@shared/types';
import { actionBlock, detailRows, titleBlock } from '../styles.js';

export const newReport: TeamTemplateDefaults = {
  en: {
    subject: '[{{project.name}}] New Bug Report: {{report.title}}',
    html: [
      titleBlock('New {{app.name}} Report', {
        text: '{{project.name}}',
        display: '{{project.contextDisplay}}',
      }),
      '<h2 class="subject">{{report.title}}</h2>',
      '<p class="lead">{{report.description}}</p>',
      detailRows([
        ['Status:', '{{report.statusMark}}'],
        ['Priority:', '{{report.priorityMark}}'],
        ['URL:', '<span class="url">{{report.pageUrl}}</span>'],
        ['Reported:', '{{report.createdAt}}'],
      ]),
      actionBlock('{{report.url}}', 'View Report'),
    ].join('\n'),
  },
};
