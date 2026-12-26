import { describe, expect, it } from 'bun:test';
import type { Canvas } from 'fabric/es';
import { getStroke } from 'perfect-freehand';
import { FreehandBrush, outlineToPathData } from '../../src/annotate/freehand-brush';
import { frostedBlurRadius } from '../../src/annotate/frosted-region';
import { haloColorFor, textAnnotationOptions } from '../../src/annotate/text-style';

describe('outlineToPathData', () => {
  it('returns an empty path for an outline too short to draw', () => {
    expect(outlineToPathData([])).toBe('');
    expect(outlineToPathData([[1, 2]])).toBe('');
  });

  it('turns a stroke outline into one closed path', () => {
    const outline = getStroke(
      [
        [0, 0],
        [40, 10],
        [80, 0],
      ],
      { size: 4, last: true }
    );
    const path = outlineToPathData(outline);

    expect(path.startsWith(`M ${outline[0][0]} ${outline[0][1]} Q`)).toBe(true);
    expect(path.endsWith(' Z')).toBe(true);
    expect(path.match(/Q /g)).toHaveLength(outline.length - 1);
  });
});

describe('FreehandBrush preview', () => {
  it('draws the same curves as the saved path, including the wraparound midpoint and close', () => {
    class RecordingPath {
      commands: string[] = [];
      moveTo(x: number, y: number) {
        this.commands.push(`M ${x} ${y}`);
      }
      quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
        this.commands.push(`Q ${cx} ${cy} ${x} ${y}`);
      }
      closePath() {
        this.commands.push('Z');
      }
    }

    const outline = [
      [2, 5],
      [9, -3],
      [16, 11],
      [-1, 8],
    ];
    let preview = '';
    const canvas = {
      clearContext() {},
      contextTop: {
        fill(path: RecordingPath) {
          preview = path.commands.join(' ');
        },
        restore() {},
      },
    };
    const brush = new FreehandBrush(canvas as unknown as Canvas);
    // Isolate path construction from perfect-freehand's different preview and final end caps.
    Object.assign(brush, { outline: () => outline, _saveAndTransform() {} });

    const original = Object.getOwnPropertyDescriptor(globalThis, 'Path2D');
    Object.defineProperty(globalThis, 'Path2D', { configurable: true, value: RecordingPath });
    try {
      brush._render();
      expect(preview).toBe(outlineToPathData(outline));
      expect(preview.endsWith('Q -1 8 0.5 6.5 Z')).toBe(true);
    } finally {
      if (original) Object.defineProperty(globalThis, 'Path2D', original);
      else Reflect.deleteProperty(globalThis, 'Path2D');
    }
  });
});

describe('text halo', () => {
  it('uses white behind dark colors and black behind light ones', () => {
    expect(haloColorFor('#ef4444')).toBe('#ffffff');
    expect(haloColorFor('#000000')).toBe('#ffffff');
    expect(haloColorFor('#eab308')).toBe('#111111');
  });

  it('paints the halo before the fill so it never covers the letters', () => {
    expect(textAnnotationOptions('#3b82f6')).toMatchObject({
      fill: '#3b82f6',
      stroke: '#ffffff',
      paintFirst: 'stroke',
      strokeLineJoin: 'round',
    });
  });
});

describe('frostedBlurRadius', () => {
  it('scales with the shorter side of the region', () => {
    expect(frostedBlurRadius(400, 120, 1)).toBeCloseTo(12);
    expect(frostedBlurRadius(120, 400, 1)).toBeCloseTo(12);
  });

  it('stays between 8 and 18 screenshot pixels', () => {
    expect(frostedBlurRadius(40, 30, 1)).toBe(8);
    expect(frostedBlurRadius(2000, 1500, 1)).toBe(18);
    // Two screenshot pixels per scene unit halve both limits in scene units.
    expect(frostedBlurRadius(40, 30, 2)).toBe(4);
    expect(frostedBlurRadius(2000, 1500, 2)).toBe(9);
  });
});
