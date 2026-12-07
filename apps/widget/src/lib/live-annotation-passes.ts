import { PAGE_MARK_LIMITS, type PageMark } from '@shared/page-marks';
import type { CapturedMedia, CapturedPageMarks } from '../components/ScreenshotManager';

export type CapturedPass = CapturedMedia & { pageMarks: CapturedPageMarks };

export function isCapturedPass(item: CapturedMedia): item is CapturedPass {
  return item.pageMarks !== undefined;
}

export function countReportMarks(media: readonly CapturedMedia[]): number {
  return media.reduce((count, item) => count + (item.pageMarks?.marks.length ?? 0), 0);
}

/** The mark cap of the next pass, so a report never holds more marks than the server accepts. */
export function nextPassMarkCap(media: readonly CapturedMedia[]): number {
  const left = PAGE_MARK_LIMITS.maxMarksPerReport - countReportMarks(media);
  return Math.max(0, Math.min(PAGE_MARK_LIMITS.maxMarksPerPass, left));
}

export function setMarkNote(
  pageMarks: CapturedPageMarks,
  number: number,
  note: string
): CapturedPageMarks {
  const text = note.slice(0, PAGE_MARK_LIMITS.maxNoteLength);
  return {
    ...pageMarks,
    marks: pageMarks.marks.map((mark) => {
      if (mark.number !== number) return mark;
      const next: PageMark = { ...mark, note: text };
      if (!text.trim()) delete next.note;
      return next;
    }),
  };
}

/** Deletes a mark and numbers the rest from 1. A pass without marks cannot exist, so null. */
export function removeMark(pageMarks: CapturedPageMarks, number: number): CapturedPageMarks | null {
  const marks = pageMarks.marks
    .filter((mark) => mark.number !== number)
    .map((mark, index) => ({ ...mark, number: index + 1 }));
  return marks.length > 0 ? { ...pageMarks, marks } : null;
}

/** The path shown on a pass card. The URL is already redacted when the pass is captured. */
export function pagePath(url: string): string {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return url;
  }
}
