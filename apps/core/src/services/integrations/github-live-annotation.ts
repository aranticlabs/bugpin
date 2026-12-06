import type { FileRecord, PageMark, ReportAnnotations } from '@shared/types';

/**
 * Makes untrusted text from the host page or the reporter safe inside a GitHub Markdown table
 * cell. Line breaks become spaces, and characters that start Markdown, HTML, math or table syntax
 * become numeric character references, which GitHub always renders as literal text.
 */
function escapeGitHubMarkdown(value: string): string {
  return value
    .replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
    .trim()
    .replace(/[\\`*_~[\]()<>#!|&$"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function code(value: string): string {
  return `<code>${escapeGitHubMarkdown(value)}</code>`;
}

function elementCell(mark: PageMark): string {
  const element = mark.element;
  if (!element) return 'Region';
  const attribute = element.testAttribute
    ? ` ${code(`${element.testAttribute.name}="${element.testAttribute.value}"`)}`
    : '';
  return `${code(element.tag)}${attribute}`;
}

function selectorCell(mark: PageMark): string {
  const element = mark.element;
  if (!element) return '';
  const hosts = element.shadowHostSelectors?.length
    ? `${element.shadowHostSelectors.map(code).join(' › ')} › `
    : '';
  return `${hosts}${code(element.selector)}`;
}

/**
 * The `### Live annotation` section of a GitHub issue body, grouped per marked screenshot.
 * Returns an empty string when the report has no marks.
 */
export function buildLiveAnnotationSection(
  annotations: ReportAnnotations | null | undefined,
  files: FileRecord[] = []
): string {
  const groups = (annotations?.pageMarks ?? []).filter((group) => group.marks.length > 0);
  if (groups.length === 0) return '';

  const filenames = new Map(files.map((file) => [file.id, file.filename]));
  let section = `
### Live annotation
`;
  for (const group of groups) {
    const filename = filenames.get(group.fileId) ?? group.filename;
    const marks = [...group.marks].sort((a, b) => a.number - b.number);
    section += `
**Screenshot:** ${escapeGitHubMarkdown(filename)}
**Page:** ${code(group.page.url)}

| # | Note | Element | Selector |
|---|------|---------|----------|
${marks
  .map(
    (mark) =>
      `| ${mark.number} | ${mark.note ? escapeGitHubMarkdown(mark.note) : ''} | ${elementCell(mark)} | ${selectorCell(mark)} |`
  )
  .join('\n')}
`;
  }
  return section;
}
