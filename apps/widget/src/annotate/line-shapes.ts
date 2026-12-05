import * as fabric from 'fabric';
import { renderHandle } from './selection-style';

interface Vec {
  x: number;
  y: number;
}

type LinePoints = [number, number, number, number];

interface ArrowheadGeometry {
  tip: Vec;
  left: Vec;
  right: Vec;
  /** Middle of the notched back, where the shaft ends so the joint stays hidden. */
  notch: Vec;
}

const SNAP_ANGLE = Math.PI / 12;
const ENDPOINT_ACTION = 'modifyLine';

const RESET_TRANSFORM = {
  angle: 0,
  scaleX: 1,
  scaleY: 1,
  skewX: 0,
  skewY: 0,
  flipX: false,
  flipY: false,
} as const;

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

  private endpointsBeforeDrag: [fabric.Point, fabric.Point] | null = null;

  static createControls(): { controls: Record<string, fabric.Control> } {
    return { controls: createEndpointControls() };
  }

  constructor(points?: LinePoints, options: Partial<fabric.FabricObjectProps> = {}) {
    super(points, { strokeLineCap: 'round', ...options });
    this.hasBorders = false;
  }

  /** Start and end point in the parent plane (the scene, unless grouped). */
  getEndpoints(): [fabric.Point, fabric.Point] {
    const { x1, y1, x2, y2 } = this.calcLinePoints();
    const matrix = this.calcTransformMatrix();
    return [new fabric.Point(x1, y1).transform(matrix), new fabric.Point(x2, y2).transform(matrix)];
  }

  setEndpoints(start: Vec, end: Vec): void {
    this.set({ ...RESET_TRANSFORM, x1: start.x, y1: start.y, x2: end.x, y2: end.y });
    this.setCoords();
  }

  /** Whether `point` (scene units) is within `tolerance` of the visible stroke. */
  isNearPoint(point: Vec, tolerance: number): boolean {
    const [start, end] = this.getEndpoints();
    const scale = Math.max(Math.abs(this.scaleX), Math.abs(this.scaleY));
    return distanceToSegment(point, start, end) <= (this.strokeWidth * scale) / 2 + tolerance;
  }

  beginEndpointDrag(): void {
    this.endpointsBeforeDrag = this.getEndpoints();
  }

  endEndpointDrag(): void {
    this.endpointsBeforeDrag = null;
  }

  /**
   * Puts the endpoints back where an unfinished endpoint drag started. Fabric's own transform
   * snapshot covers position, scale and angle, but not the line's points.
   */
  cancelEndpointDrag(): void {
    if (!this.endpointsBeforeDrag) return;
    const [start, end] = this.endpointsBeforeDrag;
    this.endpointsBeforeDrag = null;
    this.setEndpoints(start, end);
  }
}

export class AnnotationArrow extends AnnotationLine {
  static type = 'AnnotationArrow';

  constructor(points?: LinePoints, options: Partial<fabric.FabricObjectProps> = {}) {
    super(points, options);
    // The head is wider than the stroke-padded box that Fabric sizes its cache canvas to.
    this.objectCaching = false;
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
