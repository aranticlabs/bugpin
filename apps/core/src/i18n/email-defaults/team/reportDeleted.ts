import type { TeamTemplateDefaults } from '@shared/types';
import { detailRows, titleBlock } from '../styles.js';

export const reportDeleted: TeamTemplateDefaults = {
  en: {
    subject: '[{{project.name}}] Report Deleted: {{report.title}}',
    html: [
      titleBlock('Report Deleted', {
        text: '{{project.name}}',
        display: '{{project.contextDisplay}}',
      }),
      '<h2 class="subject">{{report.title}}</h2>',
      '<p class="lead">A report in <strong>{{project.name}}</strong> has been permanently deleted. The report and all associated data are no longer available. Below is a summary of the report at the time of deletion.</p>',
      detailRows([
        ['Status:', '{{report.statusMark}}'],
        ['Priority:', '{{report.priorityMark}}'],
      ]),
    ].join('\n'),
  },
};
