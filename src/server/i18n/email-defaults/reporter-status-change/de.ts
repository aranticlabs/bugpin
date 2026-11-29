import type { EmailTemplate } from '@shared/types';
import { reporterStatusChangeHtml } from '../styles.js';

const de: EmailTemplate = {
  subject: 'Aktualisierung deines Fehlerberichts: {{report.title}}',
  html: reporterStatusChangeHtml({
    headerTitle: 'Berichtsstatus aktualisiert',
    intro: 'Der Status deines Fehlerberichts wurde aktualisiert.',
  }),
};

export default de;
