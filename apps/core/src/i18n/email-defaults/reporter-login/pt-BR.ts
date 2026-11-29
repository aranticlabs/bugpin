import type { EmailTemplate } from '@shared/types';
import { reporterCopy } from '../../reporter-copy.js';
import { reporterLoginHtml } from '../styles.js';

const ptBR: EmailTemplate = {
  subject: reporterCopy['pt-BR'].login,
  html: reporterLoginHtml(reporterCopy['pt-BR']),
};

export default ptBR;
