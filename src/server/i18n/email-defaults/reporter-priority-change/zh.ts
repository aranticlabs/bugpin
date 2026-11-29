import type { EmailTemplate } from '@shared/types';
import { reporterPriorityChangeHtml } from '../styles.js';

const zh: EmailTemplate = {
  subject: '您的 bug 报告优先级已更新：{{report.title}}',
  html: reporterPriorityChangeHtml({
    headerTitle: '报告优先级已更新',
    intro: '您的 bug 报告优先级已更新。',
  }),
};

export default zh;
