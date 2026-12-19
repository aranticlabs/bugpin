import type { ReportAnnotations } from '@shared/types';

export function readReportAnnotations(raw: string | null): ReportAnnotations | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && 'version' in parsed && parsed.version === 1) {
      return parsed as ReportAnnotations;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
