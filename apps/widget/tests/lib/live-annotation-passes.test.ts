import { describe, expect, it } from 'bun:test';
import type { PageMark } from '@shared/page-marks';
import type { CapturedMedia, CapturedPageMarks } from '../../src/components/ScreenshotManager';
import {
  countReportMarks,
  isCapturedPass,
  nextPassMarkCap,
  pagePath,
  removeMark,
  setMarkNote,
} from '../../src/lib/live-annotation-passes';

const rect = { x: 0, y: 0, width: 0.1, height: 0.1 };
const page = {
  url: 'https://shop.example.com/cart?id=1#top',
  scrollX: 0,
  scrollY: 0,
  viewportWidth: 800,
  viewportHeight: 600,
  devicePixelRatio: 1,
};

function pageMarks(count: number): CapturedPageMarks {
  return {
    page,
    marks: Array.from({ length: count }, (_, index): PageMark => ({ number: index + 1, rect })),
  };
}

function media(...counts: number[]): CapturedMedia[] {
  return [
    {
      id: 'plain',
      dataUrl: 'data:image/png;base64,AA==',
      timestamp: new Date(),
      annotated: false,
      mimeType: 'image/png',
    },
    ...counts.map((count, index): CapturedMedia => ({
      id: `pass-${index}`,
      dataUrl: 'data:image/png;base64,AA==',
      timestamp: new Date(),
      annotated: false,
      mimeType: 'image/png',
      pageMarks: pageMarks(count),
    })),
  ];
}

describe('Live annotation passes', () => {
  it('tells passes from plain captures', () => {
    expect(media(1).map(isCapturedPass)).toEqual([false, true]);
  });

  it('caps the next pass at 25 marks and at what is left of the 100 marks per report', () => {
    expect(nextPassMarkCap(media())).toBe(25);
    expect(nextPassMarkCap(media(25, 25, 25))).toBe(25);
    expect(countReportMarks(media(25, 25, 25, 15))).toBe(90);
    expect(nextPassMarkCap(media(25, 25, 25, 15))).toBe(10);
    expect(nextPassMarkCap(media(25, 25, 25, 25))).toBe(0);
  });

  it('sets a note within the note limit and removes a blank one', () => {
    const edited = setMarkNote(pageMarks(2), 2, 'x'.repeat(600));
    expect(edited.marks[1].note).toHaveLength(500);
    expect(edited.marks[0]).not.toHaveProperty('note');
    expect(setMarkNote(edited, 2, '  ').marks[1]).not.toHaveProperty('note');
  });

  it('deletes a mark and numbers the rest from 1, or the pass with its last mark', () => {
    const marks = pageMarks(3);
    marks.marks[2].note = 'Third';
    expect(removeMark(marks, 1)?.marks).toEqual([
      { number: 1, rect },
      { number: 2, rect, note: 'Third' },
    ]);
    expect(removeMark(pageMarks(1), 1)).toBeNull();
  });

  it('shows the path of the page', () => {
    expect(pagePath(page.url)).toBe('/cart');
    expect(pagePath('not a url')).toBe('not a url');
  });
});
