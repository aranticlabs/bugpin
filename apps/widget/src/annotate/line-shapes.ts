import * as fabric from 'fabric/es';
import { renderHandle } from './selection-style';

interface Vec {
  x: number;
  y: number;
}

type LinePoints = [number, number, number, number];

type FoundControl = ReturnType<fabric.FabricObject['findControl']>;

type LineState = Pick<
  fabric.Line,
  | 'x1'
  | 'y1'
  | 'x2'
  | 'y2'
  | 'left'
  | 'top'
  | 'angle'
  | 'scaleX'
  | 'scaleY'
  | 'skewX'
  | 'skewY'
  | 'flipX'
  | 'flipY'
>;

interface ArrowheadGeometry {
  tip: Vec;
  left: Vec;
  right: Vec;
  /** Middle of the notched back, where the shaft ends so the joint stays hidden. */
  notch: Vec;
}

const SNAP_ANGLE = Math.PI / 12;
const ENDPOINT_ACTION = 'modifyLine';

/** Shortest distance from `point` to the segment `a`–`b`. */
export function distanceToSegment(point: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/**
 * Whether `point` lies inside the triangle `a`, `b`, `c`, in either winding. A triangle without
 * area contains nothing; the side tests alone would accept every point on its line, or the
 * whole plane when all three corners coincide.
 */
function isInTriangle(point: Vec, a: Vec, b: Vec, c: Vec): boolean {
  if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) === 0) return false;
  const side = (p: Vec, q: Vec) => (q.x - p.x) * (point.y - p.y) - (q.y - p.y) * (point.x - p.x);
  const ab = side(a, b);
  const bc = side(b, c);
  const ca = side(c, a);
  return (ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0);
}

/** Snaps `point` around `anchor` to the nearest 15° direction, keeping its distance. */
export function snapToAngle(anchor: Vec, point: Vec): Vec {
  const length = Math.hypot(point.x - anchor.x, point.y - anchor.y);
  const step = Math.round(Math.atan2(point.y - anchor.y, point.x - anchor.x) / SNAP_ANGLE);
  return {
    x: anchor.x + length * Math.cos(step * SNAP_ANGLE),
    y: anchor.y + length * Math.sin(step * SNAP_ANGLE),
  };
}

/**
 * A filled arrowhead with a slightly notched back. It grows with the stroke width and never
 * takes more than 60% of a short arrow.
 */
export function arrowheadGeometry(start: Vec, end: Vec, strokeWidth: number): ArrowheadGeometry {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const ux = length === 0 ? 1 : dx / length;
  const uy = length === 0 ? 0 : dy / length;
  const headLength = Math.min(strokeWidth * 3 + 12, length * 0.6);
  const halfWidth = headLength * 0.5;
  const back = { x: end.x - ux * headLength, y: end.y - uy * headLength };
  const notchDepth = headLength * 0.22;
  return {
    tip: { x: end.x, y: end.y },
    left: { x: back.x - uy * halfWidth, y: back.y + ux * halfWidth },
    right: { x: back.x + uy * halfWidth, y: back.y - ux * halfWidth },
    notch: { x: back.x + ux * notchDepth, y: back.y + uy * notchDepth },
  };
}

function endpointPositionHandler(index: 0 | 1) {
  return (
    _dim: fabric.Point,
    _finalMatrix: fabric.TMat2D,
    fabricObject: fabric.InteractiveFabricObject
  ): fabric.Point => {
    const line = fabricObject as AnnotationLine;
    return line.getEndpoints()[index].transform(line.getViewportTransform());
  };
}

function endpointActionHandler(index: 0 | 1): fabric.TransformActionHandler {
  return (eventData, transform, x, y) => {
    const line = transform.target as AnnotationLine;
    const endpoints = line.getEndpoints();
    const anchor = endpoints[1 - index];
    const pointer = eventData.shiftKey ? snapToAngle(anchor, { x, y }) : { x, y };
    endpoints[index] = new fabric.Point(pointer.x, pointer.y);
    line.setEndpoints(endpoints[0], endpoints[1]);
    return true;
  };
}

function createEndpointControls(): Record<string, fabric.Control> {
  const control = (index: 0 | 1) =>
    new fabric.Control({
      x: 0,
      y: 0,
      actionName: ENDPOINT_ACTION,
      cursorStyle: 'move',
      positionHandler: endpointPositionHandler(index),
      actionHandler: endpointActionHandler(index),
      mouseDownHandler: (_eventData, transform) => {
        (transform.target as AnnotationLine).beginEndpointDrag();
        return false;
      },
      // Fabric also calls this when a pointer is released over the handle without having
      // dragged it, for example at the end of a marquee selection; the transform is null then.
      mouseUpHandler: (_eventData, transform: fabric.Transform | null) => {
        (transform?.target as AnnotationLine | undefined)?.endEndpointDrag();
        return false;
      },
      render: renderHandle,
    });
  return { start: control(0), end: control(1) };
}

/**
 * A straight line edited through two endpoint handles instead of a bounding box. Endpoints are
 * read through the object's transform, so lines moved as a whole or transformed as part of a
 * multi-selection stay editable.
 */
export class AnnotationLine extends fabric.Line {
  static type = 'AnnotationLine';

  private stateBeforeDrag: LineState | null = null;

  static createControls(): { controls: Record<string, fabric.Control> } {
    return { controls: createEndpointControls() };
  }

  constructor(points?: LinePoints, options: Partial<fabric.FabricObjectProps> = {}) {
    super(points, { strokeLineCap: 'round', ...options });
    this.hasBorders = false;
  }

  /** Start and end point in the scene, also while the line is part of a multi-selection. */
  getEndpoints(): [fabric.Point, fabric.Point] {
    const { x1, y1, x2, y2 } = this.calcLinePoints();
    const matrix = this.calcTransformMatrix();
    return [new fabric.Point(x1, y1).transform(matrix), new fabric.Point(x2, y2).transform(matrix)];
  }

  /**
   * Moves the endpoints to `start` and `end` in the parent plane. Rotation, scale, skew and flips
   * all stay, so the stroke and arrowhead look the same after the edit, even when a
   * multi-selection scaled the line unevenly. Fabric centers a line between its points and
   * transforms it around that center, so the points are the center plus the half-length mapped
   * back through the transform.
   */
  setEndpoints(start: Vec, end: Vec): void {
    const scaleX = this.scaleX || 1;
    const scaleY = this.scaleY || 1;
    const { angle, skewX, skewY, flipX, flipY } = this;
    const toLocal = fabric.util.invertTransform(
      fabric.util.composeMatrix({ angle, scaleX, scaleY, skewX, skewY, flipX, flipY })
    );
    const half = new fabric.Point((end.x - start.x) / 2, (end.y - start.y) / 2).transform(
      toLocal,
      true
    );
    const centerX = (start.x + end.x) / 2;
    const centerY = (start.y + end.y) / 2;
    this.set({
      scaleX,
      scaleY,
      x1: centerX - half.x,
      y1: centerY - half.y,
      x2: centerX + half.x,
      y2: centerY + half.y,
    });
    this.setCoords();
  }

  /**
   * On a short line the two touch areas overlap, and Fabric would always pick the handle it
   * checks first. Of the handles under the pointer, the nearest one wins instead.
   */
  findControl(pointer: fabric.Point, forTouch = false): FoundControl {
    const found = super.findControl(pointer, forTouch);
    if (!found) return found;
    let nearest = found;
    for (const [key, coord] of Object.entries(this.oCoords)) {
      const control = this.controls[key];
      if (
        key !== nearest.key &&
        control?.shouldActivate(key, this, pointer, forTouch ? coord.touchCorner : coord.corner) &&
        pointer.distanceFrom(coord) < pointer.distanceFrom(nearest.coord)
      ) {
        nearest = { key, control, coord };
      }
    }
    this.__corner = nearest.key;
    return nearest;
  }

  /** Whether `point` (scene units) is within `tolerance` of the visible stroke. */
  isNearPoint(point: Vec, tolerance: number): boolean {
    const [start, end] = this.getEndpoints();
    const scale = Math.max(Math.abs(this.scaleX), Math.abs(this.scaleY));
    return distanceToSegment(point, start, end) <= (this.strokeWidth * scale) / 2 + tolerance;
  }

  beginEndpointDrag(): void {
    const { x1, y1, x2, y2, left, top, angle, scaleX, scaleY, skewX, skewY, flipX, flipY } = this;
    this.stateBeforeDrag = {
      x1,
      y1,
      x2,
      y2,
      left,
      top,
      angle,
      scaleX,
      scaleY,
      skewX,
      skewY,
      flipX,
      flipY,
    };
  }

  endEndpointDrag(): void {
    this.stateBeforeDrag = null;
  }

  /**
   * Puts the line back exactly as it was when an unfinished endpoint drag started, including the
   * rotation and skew that the drag folded into the points. Fabric's own transform snapshot does
   * not cover the line's points.
   */
  cancelEndpointDrag(): void {
    if (!this.stateBeforeDrag) return;
    const { left, top, ...shape } = this.stateBeforeDrag;
    this.stateBeforeDrag = null;
    // Setting the points recomputes the position, so the saved position goes last.
    this.set(shape);
    this.set({ left, top });
    this.setCoords();
  }
}

export class AnnotationArrow extends AnnotationLine {
  static type = 'AnnotationArrow';

  constructor(points?: LinePoints, options: Partial<fabric.FabricObjectProps> = {}) {
    super(points, options);
    // The head is wider than the stroke-padded box that Fabric sizes its cache canvas to.
    this.objectCaching = false;
  }

  /** Also hits the painted head, which is much wider than the shaft. */
  isNearPoint(point: Vec, tolerance: number): boolean {
    if (super.isNearPoint(point, tolerance)) return true;
    const { x1, y1, x2, y2 } = this.calcLinePoints();
    const head = arrowheadGeometry({ x: x1, y: y1 }, { x: x2, y: y2 }, this.strokeWidth);
    const matrix = this.calcTransformMatrix();
    const [tip, left, right] = [head.tip, head.left, head.right].map((corner) =>
      new fabric.Point(corner.x, corner.y).transform(matrix)
    );
    // The head is outlined with a stroke half as wide as the shaft's, which adds to its size.
    const scale = Math.max(Math.abs(this.scaleX), Math.abs(this.scaleY));
    const reach = tolerance + (Math.max(1, this.strokeWidth * 0.5) / 2) * scale;
    return (
      isInTriangle(point, tip, left, right) ||
      distanceToSegment(point, tip, left) <= reach ||
      distanceToSegment(point, left, right) <= reach ||
      distanceToSegment(point, right, tip) <= reach
    );
  }

  _render(ctx: CanvasRenderingContext2D): void {
    const { x1, y1, x2, y2 } = this.calcLinePoints();
    const color = typeof this.stroke === 'string' ? this.stroke : '#000000';
    const head = arrowheadGeometry({ x: x1, y: y1 }, { x: x2, y: y2 }, this.strokeWidth);

    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = this.strokeWidth;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(head.notch.x, head.notch.y);
    ctx.stroke();

    // A thin stroke around the filled head rounds its corners.
    ctx.lineWidth = Math.max(1, this.strokeWidth * 0.5);
    ctx.beginPath();
    ctx.moveTo(head.tip.x, head.tip.y);
    ctx.lineTo(head.left.x, head.left.y);
    ctx.lineTo(head.notch.x, head.notch.y);
    ctx.lineTo(head.right.x, head.right.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

fabric.classRegistry.setClass(AnnotationLine);
fabric.classRegistry.setClass(AnnotationArrow);
