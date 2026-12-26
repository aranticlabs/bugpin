import { buildPermalink } from './consolePath';
import type { ExportReport } from './reportExport';
import { downloadTextFile } from './reportDownload';

export type ReportShareHandler = (
  label: 'Excel' | 'CSV',
  download: (reports: ExportReport[]) => void
) => void;

type ReportShareFormat = 'excel' | 'csv';

export function getExcelRetryUrl(message: string, importer: string): string | undefined {
  const chunk = /\/(reportsExcelExport-[\w-]+\.js)(?:\?retry=\d+)?$/;
  let file = message.match(chunk)?.[1];

  // WebKit can omit the URL from a failed import. Vite preloads the writer
  // before importing it, so we can still identify the exact sibling chunk.
  if (!file) {
    for (const link of document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel="modulepreload"]'
    )) {
      const name = link.href.match(chunk)?.[1];
      if (name && new URL(name, importer).href === link.href) {
        file = name;
        break;
      }
    }
  }

  return file ? new URL(`${file}?retry=${Date.now()}`, importer).href : undefined;
}

export interface ReportShareRow {
  Title: string;
  Description: string;
  Category: string;
  'Category ID': string;
  URL: string;
}

export function buildReportShareRows(reports: ExportReport[], origin?: string): ReportShareRow[] {
  return reports.map((report) => ({
    Title: report.title,
    Description: report.description ?? '',
    Category: report.categoryLabel ?? report.categoryId ?? 'Uncategorized',
    'Category ID': report.categoryId ?? '',
    URL: buildPermalink(report.id, origin),
  }));
}

export function reportsShareFilename(format: ReportShareFormat, date = new Date()): string {
  const stamp = date.toISOString().slice(0, 10);
  const extension = format === 'excel' ? 'xlsx' : 'csv';
  return `bugpin-reports-${stamp}.${extension}`;
}

function escapeCsvValue(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildReportsCsv(reports: ExportReport[], origin?: string): string {
  const rows = buildReportShareRows(reports, origin);
  const header = ['Title', 'Description', 'Category', 'Category ID', 'URL'];
  const lines = [
    header.join(','),
    ...rows.map((row) =>
      [row.Title, row.Description, row.Category, row['Category ID'], row.URL]
        .map(escapeCsvValue)
        .join(',')
    ),
  ];
  return lines.join('\n');
}

export function downloadReportsAsCsv(reports: ExportReport[]): void {
  const content = buildReportsCsv(reports);
  downloadTextFile(content, reportsShareFilename('csv'), 'text/csv;charset=utf-8');
}
