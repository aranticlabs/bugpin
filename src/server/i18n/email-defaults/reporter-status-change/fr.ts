import type { EmailTemplate } from '@shared/types';
import { reporterStatusChangeHtml } from '../styles.js';

const fr: EmailTemplate = {
  subject: 'Mise à jour de ton rapport de bug : {{report.title}}',
  html: reporterStatusChangeHtml({
    headerTitle: 'Statut du rapport mis à jour',
    intro: 'Le statut de ton rapport de bug a été mis à jour.',
  }),
};

export default fr;
