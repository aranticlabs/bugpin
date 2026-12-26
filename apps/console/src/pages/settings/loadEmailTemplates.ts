import { retryableImport } from '../../lib/retryableImport';

export const loadEmailTemplates = retryableImport(
  'EmailTemplates',
  () => import('./EmailTemplates')
);
