import * as fabric from 'fabric/es';

export interface SelectionTheme {
  /** Frame, handle outline and multi-select rectangle color. */
  accent: string;
}

const FALLBACK_SELECTION_THEME: SelectionTheme = { accent: '#02658d' };

/** Handles sit on the screenshot, not on the widget, so they stay white in both themes. */
const HANDLE_FILL = '#ffffff';
const HANDLE_SIZE = 10;
const COARSE_HANDLE_SIZE = 14;
const TOUCH_HANDLE_SIZE = 32;
/** Extra hit area around the visible handle on mouse devices. */
const HIT_SLOP = 6;
const HANDLE_OUTLINE_WIDTH = 1.5;
const HANDLE_SHADOW = 'rgba(0, 0, 0, 0.28)';
const FRAME_WIDTH = 1.5;
const FRAME_PADDING = 6;
const ROTATE_HANDLE_SIZE = 22;
/** On-screen distance between the frame and the rotation handle center. */
const ROTATE_HANDLE_OFFSET = 26;
/** Rotation locks to the nearest right angle within this many degrees and is free elsewhere. */
const ROTATION_SNAP_ANGLE = 90;
const ROTATION_SNAP_THRESHOLD = 5;

function isCoarsePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

function visibleHandleSize(): number {
  return isCoarsePointer() ? COARSE_HANDLE_SIZE : HANDLE_SIZE;
}

/** Runs `draw` with the context centered on the handle and turned with the object. */
function atHandle(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  fabricObject: fabric.InteractiveFabricObject,
  draw: () => void
): void {
  ctx.save();
  ctx.translate(left, top);
  ctx.rotate(fabric.util.degreesToRadians(fabricObject.getTotalAngle()));
  draw();
  ctx.restore();
}

/** Fills a circle of `diameter` with a soft drop shadow, then outlines it without one. */
function drawHandleCircle(
  ctx: CanvasRenderingContext2D,
  diameter: number,
  fabricObject: fabric.InteractiveFabricObject
): void {
  ctx.beginPath();
  ctx.arc(0, 0, diameter / 2, 0, Math.PI * 2);
  ctx.save();
  ctx.shadowColor = HANDLE_SHADOW;
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = fabricObject.cornerColor;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = HANDLE_OUTLINE_WIDTH;
  ctx.strokeStyle = fabricObject.cornerStrokeColor;
  ctx.stroke();
}

/** Draws a resize or endpoint handle centered on `left`/`top` in viewport pixels. */
export function renderHandle(
  this: fabric.Control,
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  _styleOverride: fabric.controlsUtils.ControlRenderingStyleOverride,
  fabricObject: fabric.InteractiveFabricObject
): void {
  atHandle(ctx, left, top, fabricObject, () =>
    drawHandleCircle(ctx, visibleHandleSize(), fabricObject)
  );
}

function renderRotateHandle(
  this: fabric.Control,
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  _styleOverride: fabric.controlsUtils.ControlRenderingStyleOverride,
  fabricObject: fabric.InteractiveFabricObject
): void {
  const size = ROTATE_HANDLE_SIZE;
  // A three-quarter arc ending in an arrowhead, sized relative to the handle.
  const radius = size * 0.24;
  const start = -Math.PI * 0.35;
  const tipX = radius * Math.cos(start);
  const tipY = radius * Math.sin(start);
  const head = size * 0.14;
  atHandle(ctx, left, top, fabricObject, () => {
    drawHandleCircle(ctx, size, fabricObject);

    ctx.strokeStyle = fabricObject.cornerStrokeColor;
    ctx.fillStyle = fabricObject.cornerStrokeColor;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, radius, start, Math.PI * 1.15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tipX + head, tipY);
    ctx.lineTo(tipX - head * 0.2, tipY - head);
    ctx.lineTo(tipX - head * 0.2, tipY + head * 0.8);
    ctx.closePath();
    ctx.fill();
  });
}

function createStyledObjectControls(): Record<string, fabric.Control> {
  const controls = fabric.controlsUtils.createObjectDefaultControls();
  for (const [key, control] of Object.entries(controls)) {
    if (key === 'mtr') {
      control.offsetY = -ROTATE_HANDLE_OFFSET;
      control.withConnection = false;
      control.sizeX = ROTATE_HANDLE_SIZE;
      control.sizeY = ROTATE_HANDLE_SIZE;
      control.cursorStyle = 'grab';
      control.render = renderRotateHandle;
      continue;
    }
    control.render = renderHandle;
  }
  return controls;
}

/**
 * Sets the selection look for every object created afterwards, including objects that undo
 * and redo rebuild with `loadFromJSON`. Controls and their style are never serialized, so they
 * must come from these class-level defaults rather than from the objects.
 */
export function applySelectionStyle(theme: SelectionTheme): void {
  Object.assign(fabric.InteractiveFabricObject.ownDefaults, {
    borderColor: theme.accent,
    borderScaleFactor: FRAME_WIDTH,
    borderOpacityWhenMoving: 0.5,
    padding: FRAME_PADDING,
    cornerColor: HANDLE_FILL,
    cornerStrokeColor: theme.accent,
    cornerStyle: 'circle',
    transparentCorners: false,
    // Fabric uses cornerSize only for hit testing here; the renderers draw the visible size.
    cornerSize: visibleHandleSize() + HIT_SLOP,
    touchCornerSize: TOUCH_HANDLE_SIZE,
    snapAngle: ROTATION_SNAP_ANGLE,
    snapThreshold: ROTATION_SNAP_THRESHOLD,
  });
  fabric.InteractiveFabricObject.createControls = () => ({
    controls: createStyledObjectControls(),
  });
}

/** Multi-select rectangle options for the canvas constructor. */
export function selectionRectangleOptions(theme: SelectionTheme): {
  selectionColor: string;
  selectionBorderColor: string;
  selectionLineWidth: number;
} {
  return {
    selectionColor: new fabric.Color(theme.accent).setAlpha(0.08).toRgba(),
    selectionBorderColor: theme.accent,
    selectionLineWidth: 1,
  };
}

function resolveCssColor(host: Element, value: string): string | null {
  const probe = document.createElement('span');
  probe.style.color = value;
  probe.style.display = 'none';
  host.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return /^rgba?\(/.test(color) ? color : null;
}

/** Reads the widget primary color that applies to `host`. */
export function readSelectionTheme(host: Element): SelectionTheme {
  const fallback = FALLBACK_SELECTION_THEME.accent;
  return { accent: resolveCssColor(host, `var(--primary, ${fallback})`) ?? fallback };
}
