import * as fabric from 'fabric/es';
import { AnnotationLine } from './line-shapes';

/** On-screen distance in pixels within which a click still hits a line. */
const LINE_HIT_TOLERANCE = 6;
const LINE_HOVER_GAP = 3;

/**
 * The editor's Fabric canvas. Lines are hit only near their stroke rather than anywhere inside
 * their bounding box, and objects get an outline on hover before they are selected.
 */
export class EditorCanvas extends fabric.Canvas {
  private hovered: fabric.FabricObject | null = null;

  constructor(
    element: HTMLCanvasElement,
    options?: ConstructorParameters<typeof fabric.Canvas>[1]
  ) {
    super(element, options);
    this.on('mouse:over', ({ target }) => this.setHovered(target ?? null));
    this.on('mouse:out', ({ target }) => {
      if (target === this.hovered) this.setHovered(null);
    });
    this.on('object:removed', ({ target }) => {
      if (target === this.hovered) this.hovered = null;
    });
  }

  private setHovered(target: fabric.FabricObject | null): void {
    if (target === this.hovered) return;
    this.hovered = target;
    this.requestRenderAll();
  }

  _checkTarget(obj: fabric.FabricObject, pointer: fabric.Point): boolean {
    if (obj instanceof AnnotationLine) {
      return (
        obj.visible && obj.evented && obj.isNearPoint(pointer, LINE_HIT_TOLERANCE / this.getZoom())
      );
    }
    return super._checkTarget(obj, pointer);
  }

  /** Shape tools still select and move an object that is clicked, so they get the hover too. */
  private shouldDrawHover(target: fabric.FabricObject): boolean {
    return (
      !this.isDrawingMode &&
      !this._currentTransform &&
      !this._groupSelector &&
      target.canvas === this &&
      target.selectable &&
      !this.getActiveObjects().includes(target)
    );
  }

  /** Runs only for on-screen renders; exports skip control drawing entirely. */
  drawControls(ctx: CanvasRenderingContext2D): void {
    const target = this.hovered;
    if (target && this.shouldDrawHover(target)) {
      if (target instanceof AnnotationLine) {
        drawLineHover(ctx, target);
      } else {
        target._renderControls(ctx, { hasControls: false, hasBorders: true });
      }
    }
    super.drawControls(ctx);
  }
}

/** Outlines a line with a capsule that follows the stroke, in viewport pixels. */
function drawLineHover(ctx: CanvasRenderingContext2D, line: AnnotationLine): void {
  const vpt = line.getViewportTransform();
  const [start, end] = line.getEndpoints().map((point) => point.transform(vpt));
  const scale = Math.max(Math.abs(line.scaleX), Math.abs(line.scaleY));
  const radius = (line.strokeWidth * scale * vpt[0]) / 2 + LINE_HOVER_GAP;
  const angle = Math.atan2(end.y - start.y, end.x - start.x);

  ctx.save();
  ctx.strokeStyle = line.borderColor;
  ctx.lineWidth = line.borderScaleFactor;
  ctx.beginPath();
  ctx.arc(end.x, end.y, radius, angle - Math.PI / 2, angle + Math.PI / 2);
  ctx.arc(start.x, start.y, radius, angle + Math.PI / 2, angle + (Math.PI * 3) / 2);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}
