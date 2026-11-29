import type { EmailTemplate } from '@shared/types';
import { reporterStatusChangeHtml } from '../styles.js';

const zh: EmailTemplate = {
  subject: '您的 bug 报告状态更新：{{report.title}}',
  html: reporterStatusChangeHtml({
    headerTitle: '报告状态已更新',
    intro: '您的 bug 报告状态已更新。',
  }),
};

export default zh;
