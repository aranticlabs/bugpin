/**
 * Whether a template is a whole HTML document. A template holds only the content that goes inside
 * the email frame, so a document cannot be used.
 */
export function isDocumentTemplate(html: string): boolean {
  return /<!doctype\s|<html[\s>]/i.test(html);
}

export const EMAIL_LEGAL_FOOTER_MAX_LENGTH = 1000;
