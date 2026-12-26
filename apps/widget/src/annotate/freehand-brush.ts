import * as fabric from 'fabric/es';
import { getStroke, type StrokeOptions } from 'perfect-freehand';

const SMOOTH_STROKE: StrokeOptions = {
  thinning: 0,
  smoothing: 0.5,
  streamline: 0.45,
  simulatePressure: false,
  start: { cap: true, taper: false },
  end: { cap: true, taper: false },
};

/** Converts a perfect-freehand outline into a closed SVG path of quadratic segments. */
export function outlineToPathData(outline: number[][]): string {
  if (outline.length < 2) return '';
  const [first, ...rest] = outline;
  const segments = rest.map((point, index) => {
    const next = outline[(index + 2) % outline.length];
    return `Q ${point[0]} ${point[1]} ${(point[0] + next[0]) / 2} ${(point[1] + next[1]) / 2}`;
  });
  return `M ${first[0]} ${first[1]} ${segments.join(' ')} Z`;
}

/**
 * A pen that smooths out pointer jitter by turning each stroke into a filled outline. The
 * result is a plain `fabric.Path`, so undo, redo and export treat it like any other shape.
 */
export class FreehandBrush extends fabric.PencilBrush {
  private outline(last: boolean): number[][] {
    return getStroke(
      this._points.map((point) => [point.x, point.y]),
      { ...SMOOTH_STROKE, size: this.width, last }
    );
  }

  _render(ctx: CanvasRenderingContext2D = this.canvas.contextTop): void {
    this.canvas.clearContext(ctx);
    const outline = this.outline(false);
    if (outline.length < 2) return;

    // Match outlineToPathData without serializing and parsing SVG on every pointer move.
    const path = new Path2D();
    const first = outline[0];
    path.moveTo(first[0], first[1]);
    for (let i = 1; i < outline.length; i++) {
      const [x, y] = outline[i];
      const next = outline[i + 1] ?? first;
      path.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2);
    }
    path.closePath();

    this._saveAndTransform(ctx);
    ctx.fillStyle = this.color;
    ctx.fill(path);
    ctx.restore();
  }

  needsFullRender(): boolean {
    return true;
  }

  _finalizeAndAddPath(): void {
    const pathData = outlineToPathData(this.outline(true));
    this.canvas.clearContext(this.canvas.contextTop);
    if (!pathData) {
      this.canvas.requestRenderAll();
      return;
    }
    const path = new fabric.Path(pathData, { fill: this.color, stroke: null, strokeWidth: 0 });
    this.canvas.fire('before:path:created', { path });
    this.canvas.add(path);
    this.canvas.requestRenderAll();
    path.setCoords();
    this.canvas.fire('path:created', { path });
  }
}
