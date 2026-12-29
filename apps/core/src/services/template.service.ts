const PLACEHOLDER = /\{\{(\w+(?:\.\w+)*)\}\}/g;

/** Inserted values must not read as the color placeholders that the email frame fills in */
function literal(html: string): string {
  return html.replaceAll('__BRAND_COLOR', '&#95;_BRAND_COLOR');
}

export const templateService = {
  /**
   * Compile a template string by replacing {{variable.path}} placeholders with values from data.
   * `markup` maps variable paths to HTML that is inserted as it is, so it must be built from
   * escaped values.
   */
  compileTemplate(
    template: string,
    data: Record<string, unknown>,
    markup?: Record<string, string>
  ): string {
    return template.replace(PLACEHOLDER, (match, path: string) => {
      if (markup && Object.hasOwn(markup, path)) return literal(markup[path]);
      const value = getNestedValue(data, path);
      if (value === undefined) return match;
      const escaped = escapeHtml(String(value));
      return literal(escaped.replace(/\n/g, '<br>'));
    });
  },

  /** Compile a subject line, which is plain text: nothing is escaped and it stays on one line */
  compileSubject(template: string, data: Record<string, unknown>): string {
    return template.replace(PLACEHOLDER, (match, path: string) => {
      const value = getNestedValue(data, path);
      return value === undefined ? match : String(value).replace(/[\r\n]+/g, ' ');
    });
  },
};

/**
 * Get a nested value from an object using dot notation
 * e.g., getNestedValue({ a: { b: 1 } }, 'a.b') => 1
 */
function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;

  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }

  return current;
}

/**
 * Escape HTML special characters to prevent XSS
 */
export function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return text.replace(/[&<>"']/g, (char) => map[char]);
}
