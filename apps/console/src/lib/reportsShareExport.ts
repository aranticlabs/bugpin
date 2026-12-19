import * as XLSX from 'xlsx';
import { buildPermalink, type ExportReport } from './reportExport';
import { downloadBlob, downloadTextFile } from './reportDownload';

export type ReportShareFormat = 'excel' | 'csv';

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

function downloadReportsAsCsv(reports: ExportReport[]): void {
  const content = buildReportsCsv(reports);
  downloadTextFile(content, reportsShareFilename('csv'), 'text/csv;charset=utf-8');
}

export function downloadReportsAsExcel(reports: ExportReport[]): void {
  const rows = buildReportShareRows(reports);
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Reports');

  const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(blob, reportsShareFilename('excel'));
}

export function downloadReportsShare(reports: ExportReport[], format: ReportShareFormat): void {
  if (format === 'csv') {
    downloadReportsAsCsv(reports);
    return;
  }
  downloadReportsAsExcel(reports);
}
