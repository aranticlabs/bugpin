import { describe, expect, it } from 'bun:test';
import type * as fabric from 'fabric/es';
import { classRegistry } from '../helpers/fabric-mock';
import {
  AnnotationArrow,
  AnnotationLine,
  arrowheadGeometry,
  distanceToSegment,
  snapToAngle,
} from '../../src/annotate/line-shapes';

function dragEndpoint(
  line: AnnotationLine,
  key: 'start' | 'end',
  x: number,
  y: number,
  shiftKey = false
): void {
  const control = line.controls[key];
  const transform = { target: line } as unknown as fabric.Transform;
  const event = { shiftKey } as unknown as fabric.TPointerEvent;
  control.mouseDownHandler?.(event, transform, x, y);
  control.actionHandler(event, transform, x, y);
}

function endpoints(line: AnnotationLine): number[][] {
  return line.getEndpoints().map(({ x, y }) => [Math.round(x), Math.round(y)]);
}

describe('arrowheadGeometry', () => {
  it('puts the tip on the end point and centers the notch on the shaft', () => {
    const head = arrowheadGeometry({ x: 0, y: 0 }, { x: 200, y: 0 }, 4);

    expect(head.tip).toEqual({ x: 200, y: 0 });
    expect(head.notch.y).toBeCloseTo(0);
    expect(head.notch.x).toBeLessThan(200);
    expect(head.left.y).toBeCloseTo(-head.right.y);
    // The notch sits in front of the wings, which gives the back its concave shape.
    expect(head.notch.x).toBeGreaterThan(head.left.x);
  });

  it('grows with the stroke but takes at most 60% of a short arrow', () => {
    const thin = arrowheadGeometry({ x: 0, y: 0 }, { x: 200, y: 0 }, 2);
    const thick = arrowheadGeometry({ x: 0, y: 0 }, { x: 200, y: 0 }, 8);
    expect(200 - thick.left.x).toBeGreaterThan(200 - thin.left.x);

    const short = arrowheadGeometry({ x: 0, y: 0 }, { x: 20, y: 0 }, 8);
    expect(20 - short.left.x).toBeCloseTo(12);
  });
});

describe('line geometry helpers', () => {
  it('measures the distance to a segment, clamped to its ends', () => {
    expect(distanceToSegment({ x: 50, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(10);
    expect(distanceToSegment({ x: 130, y: 40 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(50);
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(5);
  });

  it('snaps to the nearest 15 degree direction and keeps the length', () => {
    const angle = (17 * Math.PI) / 180;
    const snapped = snapToAngle(
      { x: 0, y: 0 },
      { x: 100 * Math.cos(angle), y: 100 * Math.sin(angle) }
    );

    expect(Math.atan2(snapped.y, snapped.x)).toBeCloseTo(Math.PI / 12);
    expect(Math.hypot(snapped.x, snapped.y)).toBeCloseTo(100);
  });
});

describe('AnnotationLine', () => {
  it('registers both classes so undo and redo can rebuild them', () => {
    expect(classRegistry.getClass('AnnotationLine')).toBe(AnnotationLine);
    expect(classRegistry.getClass('AnnotationArrow')).toBe(AnnotationArrow);
  });

  it('shows two endpoint handles and no frame', () => {
    const line = new AnnotationLine([0, 0, 100, 50]);

    expect(Object.keys(line.controls)).toEqual(['start', 'end']);
    expect(line.hasBorders).toBe(false);
    expect(line.strokeLineCap).toBe('round');
  });

  it('moves only the dragged endpoint', () => {
    const line = new AnnotationArrow([10, 20, 110, 70]);

    dragEndpoint(line, 'end', 200, 40);
    expect(endpoints(line)).toEqual([
      [10, 20],
      [200, 40],
    ]);

    dragEndpoint(line, 'start', 0, 0);
    expect(endpoints(line)).toEqual([
      [0, 0],
      [200, 40],
    ]);
  });

  it('snaps the dragged endpoint while Shift is held', () => {
    const line = new AnnotationLine([0, 0, 100, 0]);

    dragEndpoint(line, 'end', 100, 8, true);
    expect(endpoints(line)).toEqual([
      [0, 0],
      [100, 0],
    ]);
  });

  it('restores the endpoints of a drag that gets canceled', () => {
    const line = new AnnotationLine([0, 0, 100, 0]);

    dragEndpoint(line, 'end', 40, 90);
    line.cancelEndpointDrag();
    expect(endpoints(line)).toEqual([
      [0, 0],
      [100, 0],
    ]);
  });

  it('keeps a finished drag when a later cancel arrives', () => {
    const line = new AnnotationLine([0, 0, 100, 0]);

    dragEndpoint(line, 'end', 40, 90);
    line.controls.end.mouseUpHandler?.(
      {} as fabric.TPointerEvent,
      { target: line } as unknown as fabric.Transform,
      40,
      90
    );
    line.cancelEndpointDrag();
    expect(endpoints(line)).toEqual([
      [0, 0],
      [40, 90],
    ]);
  });

  it('ignores a release over a handle that was never dragged', () => {
    const line = new AnnotationLine([0, 0, 100, 0]);

    expect(() =>
      line.controls.end.mouseUpHandler?.(
        {} as fabric.TPointerEvent,
        null as unknown as fabric.Transform,
        100,
        0
      )
    ).not.toThrow();
  });

  it('keeps the scale of a scaled line or arrow through an endpoint drag and a cancel', () => {
    for (const shape of [new AnnotationLine([0, 0, 100, 0]), new AnnotationArrow([0, 0, 100, 0])]) {
      shape.set({ scaleX: 2, scaleY: 2 });
      const before = endpoints(shape);

      dragEndpoint(shape, 'end', 160, 60);
      expect(endpoints(shape)[1]).toEqual([160, 60]);
      expect([shape.scaleX, shape.scaleY]).toEqual([2, 2]);

      shape.cancelEndpointDrag();
      expect(endpoints(shape)).toEqual(before);
      expect([shape.scaleX, shape.scaleY]).toEqual([2, 2]);
    }
  });

  it('keeps the stroke width of a rotated, unevenly scaled line through an endpoint drag', () => {
    // Rotated a quarter turn, the shaft runs down the screen and its width comes from scaleY.
    const line = new AnnotationLine([0, 0, 100, 0], { strokeWidth: 4 });
    line.set({ angle: 90, scaleX: 3, scaleY: 1 });
    const [start, end] = endpoints(line);

    dragEndpoint(line, 'end', end[0], end[1] + 60);

    expect(endpoints(line)).toEqual([start, [end[0], end[1] + 60]]);
    expect([line.angle, line.scaleX, line.scaleY]).toEqual([90, 3, 1]);
    // The shaft still runs along the local x axis, so scaleX still stretches only its length.
    expect(line.y1).toBeCloseTo(line.y2);
  });

  it('puts the dragged endpoint under the pointer on a rotated, skewed and flipped line', () => {
    const line = new AnnotationLine([10, 20, 110, 70]);
    line.set({ angle: 33, skewX: 12, skewY: -7, scaleX: 1.5, scaleY: 2, flipX: true });
    const [start] = endpoints(line);

    dragEndpoint(line, 'end', 160, 95);

    expect(endpoints(line)).toEqual([start, [160, 95]]);
    expect([line.angle, line.skewX, line.skewY, line.flipX]).toEqual([33, 12, -7, true]);
  });

  it('restores rotation, skew and uneven scale when a drag is canceled', () => {
    const line = new AnnotationLine([0, 0, 100, 0]);
    line.set({ angle: 90, skewX: 10, scaleX: 3, scaleY: 1 });
    const before = { ...line };

    dragEndpoint(line, 'end', 160, 60);
    expect(endpoints(line)[1]).toEqual([160, 60]);
    line.cancelEndpointDrag();

    for (const key of [
      'x1',
      'y1',
      'x2',
      'y2',
      'left',
      'top',
      'angle',
      'skewX',
      'scaleX',
      'scaleY',
    ] as const) {
      expect(line[key]).toBe(before[key]);
    }
  });

  it('hits only near the stroke', () => {
    const line = new AnnotationLine([0, 0, 100, 100], { strokeWidth: 4 });

    expect(line.isNearPoint({ x: 52, y: 50 }, 3)).toBe(true);
    expect(line.isNearPoint({ x: 80, y: 20 }, 3)).toBe(false);
  });

  it('draws arrows without the object cache, which would clip the head', () => {
    expect(new AnnotationArrow([0, 0, 100, 0]).objectCaching).toBe(false);
  });
});

describe('AnnotationArrow hit testing', () => {
  it('hits the painted head as well as the shaft', () => {
    const arrow = new AnnotationArrow([0, 0, 200, 0], { strokeWidth: 8 });
    const line = new AnnotationLine([0, 0, 200, 0], { strokeWidth: 8 });

    // Inside the head, wider than the shaft's hit area.
    expect(arrow.isNearPoint({ x: 166, y: 14 }, 2)).toBe(true);
    expect(line.isNearPoint({ x: 166, y: 14 }, 2)).toBe(false);
    expect(arrow.isNearPoint({ x: 100, y: 30 }, 2)).toBe(false);
  });

  it('hits a zero-length arrow only where it is drawn', () => {
    const dot = new AnnotationArrow([100, 100, 100, 100], { strokeWidth: 4 });

    expect(dot.isNearPoint({ x: 101, y: 100 }, 2)).toBe(true);
    expect(dot.isNearPoint({ x: -9999, y: 9999 }, 2)).toBe(false);
    expect(dot.isNearPoint({ x: 140, y: 100 }, 2)).toBe(false);
  });
});
