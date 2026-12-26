import * as XLSX from 'xlsx';
import { downloadBlob } from './reportDownload';
import type { ExportReport } from './reportExport';
import { buildReportShareRows, reportsShareFilename } from './reportsShareExport';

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
