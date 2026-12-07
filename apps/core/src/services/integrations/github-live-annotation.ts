import {
  storedPageMarkGroups,
  type FileRecord,
  type PageMark,
  type ReportAnnotations,
} from '@shared/types';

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

/** GitHub rejects issue bodies over 65,536 characters, so the section gets a fixed share. */
export const LIVE_ANNOTATION_SECTION_MAX_LENGTH = 20_000;

const SECTION_HEADING = `
### Live annotation
`;

function markRow(mark: PageMark): string {
  const note = mark.note?.trim() ? escapeGitHubMarkdown(mark.note) : '';
  return `| ${mark.number} | ${note} | ${elementCell(mark)} | ${selectorCell(mark)} |`;
}

function hiddenMarksLine(hidden: number, someShown: boolean, reportUrl?: string): string {
  const more = someShown ? ' more' : '';
  const what = hidden === 1 ? `1${more} mark is` : `${hidden}${more} marks are`;
  const where = reportUrl ? `[Admin Console](${reportUrl})` : 'Admin Console';
  return `
_${what} not shown. The full list is in the ${where}._
`;
}

/**
 * The `### Live annotation` section of a GitHub issue body, grouped per marked screenshot.
 * Returns an empty string when the report has no marks. A section longer than
 * `LIVE_ANNOTATION_SECTION_MAX_LENGTH` drops whole mark rows from the end and says how many
 * marks it left out.
 */
export function buildLiveAnnotationSection(
  annotations: ReportAnnotations | null | undefined,
  { files = [], reportUrl }: { files?: FileRecord[]; reportUrl?: string } = {}
): string {
  const groups = storedPageMarkGroups(annotations);
  if (groups.length === 0) return '';

  const filenames = new Map(files.map((file) => [file.id, file.filename]));
  const tables = groups.map((group) => ({
    header: `
**Screenshot:** ${escapeGitHubMarkdown(filenames.get(group.fileId) ?? group.filename)}
**Page:** ${code(group.page.url)}

| # | Note | Element | Selector |
|---|------|---------|----------|
`,
    rows: [...group.marks].sort((a, b) => a.number - b.number).map(markRow),
  }));
  const render = (tableList: typeof tables) =>
    SECTION_HEADING +
    tableList.map((table) => `${table.header}${table.rows.join('\n')}\n`).join('');

  const full = render(tables);
  if (full.length <= LIVE_ANNOTATION_SECTION_MAX_LENGTH) return full;

  const total = tables.reduce((count, table) => count + table.rows.length, 0);
  // The longest possible notice, so the rows kept always leave room for the real one.
  const budget =
    LIVE_ANNOTATION_SECTION_MAX_LENGTH - hiddenMarksLine(total, true, reportUrl).length;
  const kept: typeof tables = [];
  let length = SECTION_HEADING.length;
  let shown = 0;
  fill: for (const table of tables) {
    const rows: string[] = [];
    for (const row of table.rows) {
      const cost = (rows.length === 0 ? table.header.length : 0) + row.length + 1;
      if (length + cost > budget) {
        if (rows.length > 0) kept.push({ header: table.header, rows });
        break fill;
      }
      rows.push(row);
      length += cost;
      shown += 1;
    }
    kept.push({ header: table.header, rows });
  }
  return render(kept) + hiddenMarksLine(total - shown, shown > 0, reportUrl);
}
