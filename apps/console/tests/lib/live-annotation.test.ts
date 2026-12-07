import { describe, expect, it } from 'vitest';
import type { ReportAnnotations, StoredPageMarkGroup } from '@shared/types';
import {
  fitContain,
  formatMarkCount,
  markRectStyle,
  marksByDescendingArea,
  pageMarkGroupsByFile,
  sortMarks,
} from '../../src/lib/liveAnnotation';

const group = (fileId: string, count: number): StoredPageMarkGroup => ({
  fileId,
  filename: `${fileId}.png`,
  page: {
    url: 'https://shop.example/',
    scrollX: 0,
    scrollY: 0,
    viewportWidth: 100,
    viewportHeight: 100,
    devicePixelRatio: 1,
  },
  marks: Array.from({ length: count }, (_, index) => ({
    number: count - index,
    rect: { x: 0, y: 0, width: 1, height: 1 },
  })),
});

describe('Live annotation helpers', () => {
  it('formats the mark count badge', () => {
    expect(formatMarkCount(1)).toBe('1 mark');
    expect(formatMarkCount(3)).toBe('3 marks');
  });

  it('indexes passes with marks by file id', () => {
    const groups = pageMarkGroupsByFile({
      version: 1,
      pageMarks: [group('a', 2), group('empty', 0)],
    });
    expect([...groups.keys()]).toEqual(['a']);
    expect(pageMarkGroupsByFile(undefined).size).toBe(0);
    for (const broken of [
      { pageMarks: [group('a', 1)] },
      { version: 1, pageMarks: 'broken' },
      { version: 1, pageMarks: [{ ...group('a', 1), marks: null }] },
    ]) {
      expect(pageMarkGroupsByFile(broken as unknown as ReportAnnotations).size).toBe(0);
    }
    expect(sortMarks(groups.get('a')!.marks).map((mark) => mark.number)).toEqual([1, 2]);
  });

  it.each([
    [
      { width: 1000, height: 500 },
      { width: 800, height: 600 },
      { width: 2000 / 3, height: 500 },
    ],
    [
      { width: 400, height: 900 },
      { width: 800, height: 600 },
      { width: 400, height: 300 },
    ],
    [
      { width: 800, height: 600 },
      { width: 800, height: 600 },
      { width: 800, height: 600 },
    ],
    [
      { width: 300, height: 300 },
      { width: 100, height: 400 },
      { width: 75, height: 300 },
    ],
  ])('fits a %j container around a %j image', (container, natural, expected) => {
    const fitted = fitContain(container, natural)!;
    expect(fitted.width).toBeCloseTo(expected.width, 6);
    expect(fitted.height).toBeCloseTo(expected.height, 6);
  });

  it('waits for real sizes before fitting', () => {
    expect(fitContain({ width: 0, height: 500 }, { width: 800, height: 600 })).toBeNull();
    expect(fitContain({ width: 500, height: 500 }, { width: 0, height: 600 })).toBeNull();
  });

  it('positions normalized rects in percent and keeps them inside the image', () => {
    expect(markRectStyle({ x: 0, y: 0, width: 1, height: 1 })).toEqual({
      left: '0%',
      top: '0%',
      width: '100%',
      height: '100%',
    });
    expect(markRectStyle({ x: 0.9, y: 0.5, width: 0.5, height: 0.25 })).toMatchObject({
      left: '90%',
      top: '50%',
      height: '25%',
    });
    expect(
      parseFloat(String(markRectStyle({ x: 0.9, y: 0, width: 0.5, height: 1 }).width))
    ).toBeCloseTo(10, 6);
  });

  it('orders overlays from the largest to the smallest area', () => {
    const marks = [
      { number: 1, rect: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 } },
      { number: 2, rect: { x: 0, y: 0, width: 1, height: 1 } },
      { number: 3, rect: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } },
      { number: 4, rect: { x: 0.5, y: 0.5, width: 0.1, height: 0.1 } },
    ];
    expect(marksByDescendingArea(marks).map((mark) => mark.number)).toEqual([2, 3, 1, 4]);
  });
});
