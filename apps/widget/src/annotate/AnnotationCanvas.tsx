import { FunctionComponent, JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'preact/hooks';
import * as fabric from 'fabric/es';
import {
  MousePointer2,
  Move,
  Pencil,
  Slash,
  MoveUpRight,
  Square,
  Circle,
  Type,
  HatGlasses,
  ListOrdered,
  Undo2,
  Redo2,
  Trash2,
  ZoomOut,
  ZoomIn,
  Maximize2,
  Minimize2,
} from 'lucide-preact';
import { cn } from '../lib/utils';
import { Button, Tooltip } from '../components/ui';
import { MarkOverlay } from '../components/MarkOverlay';
import { useLocale } from '../hooks/use-locale.js';
import { t } from '../i18n/index.js';
import {
  clampZoom,
  constrainViewport,
  fitViewport,
  panBy,
  sceneScaleFor,
  wheelDeltaPx,
  wheelZoomFactor,
  zoomAtPoint,
  zoomLimits,
  type Size,
  type ViewportPoint,
  type ViewportTransform,
  type ZoomLimits,
} from './viewport';
import { EditorCanvas } from './editor-canvas';
import { FreehandBrush } from './freehand-brush';
import { AnnotationArrow, AnnotationLine } from './line-shapes';
import {
  applySelectionStyle,
  readSelectionTheme,
  selectionRectangleOptions,
} from './selection-style';
import { textAnnotationOptions } from './text-style';
import { frostedBlurRadius, frostRegion } from './frosted-region';
import { createStepMarker, nextStepNumber } from './step-marker';
import type { PageMark } from '@shared/page-marks';

export type AnnotationTool =
  | 'select'
  | 'pan'
  | 'pen'
  | 'line'
  | 'arrow'
  | 'rectangle'
  | 'circle'
  | 'text'
  | 'step'
  | 'pixelate';

/** What the editor hands back on save, and takes again to keep the drawings editable. */
export interface EditorAnnotations {
  objects: unknown[];
  /** Scene units per screenshot pixel the objects were drawn in. */
  sceneScale?: number;
}

interface Point {
  x: number;
  y: number;
}

interface FabricObjectWithStartPoint extends fabric.Object {
  _startPoint?: Point;
}

interface RedactionData {
  type: 'pixelate';
  /** Blur deviation in scene units, fixed when the region is drawn. */
  blurRadius: number;
}

interface FabricObjectWithData extends fabric.FabricObject {
  data?: RedactionData;
}

// Fabric v7 changed origin defaults from 'left'/'top' to 'center' — override back
// since all positioning code assumes top-left origin
fabric.FabricObject.ownDefaults.originX = 'left';
fabric.FabricObject.ownDefaults.originY = 'top';

// Extend Fabric serialization to include custom 'data' field (with HMR guard)
const TO_OBJECT_PATCHED = Symbol.for('bugpin-toObject-patched');
if (!(fabric.FabricObject.prototype as unknown as Record<symbol, boolean>)[TO_OBJECT_PATCHED]) {
  const originalToObject = fabric.FabricObject.prototype.toObject;
  fabric.FabricObject.prototype.toObject = function (propertiesToInclude?: string[]) {
    // Deduplicate properties array to avoid duplicates if caller already includes 'data'
    const props = [...new Set(['data', ...(propertiesToInclude || [])])];
    return originalToObject.call(this, props);
  };
  (fabric.FabricObject.prototype as unknown as Record<symbol, boolean>)[TO_OBJECT_PATCHED] = true;
}

interface AnnotationCanvasProps {
  screenshot: string;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onSave: (annotatedImage: string, annotations: object) => void;
  onCancel: () => void;
  /**
   * Live annotation marks of the screenshot. They are shown above the drawing as a locked
   * overlay outside the Fabric canvas, so they are part of neither the exported image nor its
   * JSON: the marks are baked in at submit, on top of any redaction drawn here.
   */
  marks?: readonly PageMark[];
  /**
   * Drawings from an earlier edit of the same `screenshot`, which must then be the image without
   * them. They are added back as objects, so they can still be moved, changed or deleted.
   */
  initial?: EditorAnnotations;
}

interface Scene {
  size: Size;
  /** Scene units per screenshot pixel. */
  scale: number;
}

interface ZoomState {
  zoom: number;
  limits: ZoomLimits;
  sceneScale: number;
}

interface PinchState {
  view: Size;
  lastTouches: Touch[];
  startDistance: number;
  startMidpoint: ViewportPoint;
  startViewport: ViewportTransform;
}

/** Safari's non-standard trackpad and touch pinch event. */
interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

/** Fabric internals for abandoning a pointer interaction that a pinch interrupts. */
interface FabricInteractionState {
  _isCurrentlyDrawing?: boolean;
  _groupSelector?: unknown;
  _currentTransform?: {
    target: fabric.FabricObject;
    original: Partial<Record<keyof fabric.FabricObject, unknown>>;
  } | null;
  contextTop?: CanvasRenderingContext2D;
}

const TRANSFORM_KEYS = [
  'left',
  'top',
  'scaleX',
  'scaleY',
  'skewX',
  'skewY',
  'angle',
  'flipX',
  'flipY',
] as const;

const ZOOM_STEP = 1.2;
// Float slack so a zoom clamped to a limit counts as having reached it.
const ZOOM_LIMIT_TOLERANCE = 1.0001;

function preventMouseFocus(e: JSX.TargetedMouseEvent<HTMLButtonElement>): void {
  e.preventDefault();
}

const COLORS = [
  { value: '#ef4444', labelKey: 'annotation.color.red' },
  { value: '#f97316', labelKey: 'annotation.color.orange' },
  { value: '#eab308', labelKey: 'annotation.color.yellow' },
  { value: '#22c55e', labelKey: 'annotation.color.green' },
  { value: '#3b82f6', labelKey: 'annotation.color.blue' },
  { value: '#8b5cf6', labelKey: 'annotation.color.purple' },
  { value: '#000000', labelKey: 'annotation.color.black' },
  { value: '#ffffff', labelKey: 'annotation.color.white' },
] as const;
const STROKE_WIDTHS = [2, 4, 6, 8];
/** Text grows with the stroke width setting; the default width gives the default size. */
const TEXT_SIZE_BASE = 12;
const TEXT_SIZE_PER_WIDTH = 2;
/** Undo steps kept. Older ones are dropped, oldest first. */
const MAX_HISTORY = 100;

const TOOL_SHORTCUTS: Partial<Record<AnnotationTool, string>> = {
  select: 'V',
  pan: 'H',
  pen: 'P',
  line: 'L',
  arrow: 'A',
  rectangle: 'R',
  circle: 'O',
  text: 'T',
  step: 'N',
  pixelate: 'B',
};
const TOOL_BY_KEY = new Map(
  Object.entries(TOOL_SHORTCUTS).map(([tool, key]) => [key.toLowerCase(), tool as AnnotationTool])
);

/**
 * Output pixels per scene unit for drawing a redaction region on screen: sharp at the current
 * zoom and device pixel ratio, never finer than the screenshot itself.
 */
function screenResolution(canvas: fabric.Canvas, imagePixelsPerUnit: number): number {
  return Math.min(imagePixelsPerUnit, canvas.getZoom() * canvas.getRetinaScaling());
}

function isRedactionRegion(obj: fabric.FabricObject | undefined): obj is fabric.FabricImage {
  return (
    obj instanceof fabric.FabricImage && (obj as FabricObjectWithData).data?.type === 'pixelate'
  );
}

function regionBlurRadius(region: fabric.FabricImage, imagePixelsPerUnit: number): number {
  return (
    (region as FabricObjectWithData).data?.blurRadius ??
    frostedBlurRadius(region.getScaledWidth(), region.getScaledHeight(), imagePixelsPerUnit)
  );
}

/** Redraws a redaction region on screen after it was moved, resized or rotated. */
function refreshRedaction(
  canvas: fabric.Canvas,
  region: fabric.FabricImage,
  bgImage: fabric.FabricImage,
  imagePixelsPerUnit: number
): void {
  const blurRadius = regionBlurRadius(region, imagePixelsPerUnit);
  // On failure the region keeps its previous patch, which still covers it.
  if (!frostRegion(region, bgImage, blurRadius, screenResolution(canvas, imagePixelsPerUnit))) {
    return;
  }
  (region as FabricObjectWithData).data = { type: 'pixelate', blurRadius };
  canvas.renderAll();
}

export const AnnotationCanvas: FunctionComponent<AnnotationCanvasProps> = ({
  screenshot,
  isMaximized,
  onToggleMaximize,
  onSave,
  onCancel,
  marks,
  initial,
}) => {
  useLocale();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const markLayerRef = useRef<HTMLDivElement>(null);
  const [imageSize, setImageSize] = useState<Size | null>(null);
  const canvasWrapperRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const fabricRef = useRef<fabric.Canvas | null>(null);
  const [activeTool, setActiveTool] = useState<AnnotationTool>('select');
  const [activeColor, setActiveColor] = useState('#ef4444');
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  /** Earlier drawings are still being added back, so saving now would drop them. */
  const [isRestoringDrawings, setIsRestoringDrawings] = useState(false);
  const isRestoringDrawingsRef = useRef(false);
  const [zoomState, setZoomState] = useState<ZoomState>({
    zoom: 1,
    limits: { min: 1, max: 1 },
    sceneScale: 1,
  });
  const [isPanning, setIsPanning] = useState(false);
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1);
  /** History entry the canvas shows; differs from the cursor while a restore loads. */
  const shownIndexRef = useRef(-1);
  const restoringRef = useRef(false);
  const queuedRestoreRef = useRef<number | null>(null);
  /** An edit was made while a restore loaded; it survives on screen only if the load fails. */
  const editedDuringRestoreRef = useRef(false);
  const isDrawingRef = useRef(false);
  const isPanningRef = useRef(false);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);
  const originalDimensionsRef = useRef<{ width: number; height: number } | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const viewSizeRef = useRef<Size>({ width: 0, height: 0 });
  // While true, resizing the view refits the scene instead of keeping the user's zoom.
  const isFitRef = useRef(true);
  const gestureActiveRef = useRef(false);
  // Objects that existed before the first finger landed; anything newer is undone if
  // the touch turns into a pinch.
  const objectsBeforeTouchRef = useRef<Set<fabric.FabricObject> | null>(null);
  // A step marker placed on pointer down; it joins the history only once the pointer is up,
  // because a second finger can still turn the touch into a pinch that removes it.
  const pendingStepRef = useRef<fabric.FabricObject | null>(null);

  /** Moves the mark overlay with the view: screenshot pixels to scene units to the viewport. */
  const syncMarkLayer = useCallback(() => {
    const layer = markLayerRef.current;
    const vpt = fabricRef.current?.viewportTransform;
    const scale = sceneRef.current?.scale;
    if (!layer || !vpt || !scale) return;
    const [a, b, c, d, e, f] = vpt;
    layer.style.transform = `matrix(${a * scale}, ${b * scale}, ${c * scale}, ${d * scale}, ${e}, ${f})`;
  }, []);

  const applyViewport = useCallback((vpt: ViewportTransform) => {
    const canvas = fabricRef.current;
    const scene = sceneRef.current;
    if (!canvas || !scene) return;
    canvas.setViewportTransform(vpt);
    canvas.requestRenderAll();
    syncMarkLayer();
    const limits = zoomLimits(viewSizeRef.current, scene.size, scene.scale);
    // Panning keeps the zoom, so skip the re-render unless something shown changes.
    setZoomState((previous) =>
      previous.zoom === vpt[0] &&
      previous.sceneScale === scene.scale &&
      previous.limits.min === limits.min &&
      previous.limits.max === limits.max
        ? previous
        : { zoom: vpt[0], limits, sceneScale: scene.scale }
    );
  }, []);

  /** Applies a user zoom or pan; one that changes nothing keeps the view fitted. */
  const moveViewport = useCallback(
    (next: ViewportTransform) => {
      const current = fabricRef.current?.viewportTransform;
      if (current && next.every((value, index) => value === current[index])) return;
      isFitRef.current = false;
      applyViewport(next);
    },
    [applyViewport]
  );

  const fitToView = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    isFitRef.current = true;
    applyViewport(fitViewport(viewSizeRef.current, scene.size));
  }, [applyViewport]);

  const zoomTo = useCallback(
    (zoom: number, point: ViewportPoint) => {
      const canvas = fabricRef.current;
      const scene = sceneRef.current;
      if (!canvas || !scene) return;
      const view = viewSizeRef.current;
      const limits = zoomLimits(view, scene.size, scene.scale);
      const vpt = canvas.viewportTransform as ViewportTransform;
      moveViewport(
        constrainViewport(zoomAtPoint(vpt, point, clampZoom(zoom, limits)), view, scene.size)
      );
    },
    [moveViewport]
  );

  const panViewport = useCallback(
    (dx: number, dy: number) => {
      const canvas = fabricRef.current;
      const scene = sceneRef.current;
      if (!canvas || !scene) return;
      const vpt = canvas.viewportTransform as ViewportTransform;
      moveViewport(constrainViewport(panBy(vpt, dx, dy), viewSizeRef.current, scene.size));
    },
    [moveViewport]
  );

  const measureView = useCallback((): Size => {
    const wrapper = canvasWrapperRef.current;
    return { width: wrapper?.clientWidth ?? 0, height: wrapper?.clientHeight ?? 0 };
  }, []);

  // Initialize Fabric.js canvas
  useEffect(() => {
    if (!canvasRef.current) return;

    const theme = readSelectionTheme(canvasWrapperRef.current ?? canvasRef.current);
    applySelectionStyle(theme);
    const canvas = new EditorCanvas(canvasRef.current, {
      isDrawingMode: false,
      selection: true,
      ...selectionRectangleOptions(theme),
    });
    fabricRef.current = canvas;
    viewSizeRef.current = measureView();
    canvas.setDimensions(viewSizeRef.current);

    // Load screenshot as background
    fabric.FabricImage.fromURL(screenshot).then((img) => {
      const original = { width: img.width || 800, height: img.height || 600 };
      originalDimensionsRef.current = original;
      setImageSize(original);

      // Earlier drawings are in the scene units of their own edit, so that scale is kept.
      const scale =
        initial?.sceneScale && initial.sceneScale > 0
          ? initial.sceneScale
          : sceneScaleFor(viewSizeRef.current, original);
      sceneRef.current = {
        size: { width: original.width * scale, height: original.height * scale },
        scale,
      };

      img.set({ scaleX: scale, scaleY: scale });
      canvas.backgroundImage = img;
      // Only the screenshot is exported, so hide anything drawn past its edges.
      canvas.clipPath = new fabric.Rect({
        left: 0,
        top: 0,
        width: original.width * scale,
        height: original.height * scale,
        strokeWidth: 0,
        absolutePositioned: true,
      });
      fitToView();

      const earlier = initial?.objects ?? [];
      if (earlier.length === 0) {
        // Save initial state
        saveToHistory();
        return;
      }
      isRestoringDrawingsRef.current = true;
      setIsRestoringDrawings(true);
      fabric.util
        .enlivenObjects<fabric.FabricObject>(earlier as Record<string, unknown>[])
        .then(
          (objects) => {
            if (fabricRef.current !== canvas) return;
            canvas.add(...objects);
            for (const obj of objects) obj.setCoords();
            canvas.requestRenderAll();
          },
          // Drawings that cannot be read are left out; the screenshot stays editable.
          () => undefined
        )
        .then(() => {
          if (fabricRef.current !== canvas) return;
          isRestoringDrawingsRef.current = false;
          setIsRestoringDrawings(false);
          saveToHistory();
        });
    });

    // Ctrl/Cmd + wheel (and trackpad pinch, which browsers report the same way) zooms
    // around the pointer; a plain wheel pans.
    canvas.on('mouse:wheel', (opt) => {
      const e = opt.e as WheelEvent;
      e.preventDefault();
      if (gestureActiveRef.current) return;
      const mode = e.deltaMode;
      const view = viewSizeRef.current;
      const horizontal = e.shiftKey && e.deltaX === 0 && !e.ctrlKey && !e.metaKey;
      const dy = wheelDeltaPx(e.deltaY, mode, horizontal ? view.width : view.height);
      if (e.ctrlKey || e.metaKey) {
        zoomTo(canvas.getZoom() * wheelZoomFactor(dy), canvas.getViewportPoint(e));
        return;
      }
      const dx = wheelDeltaPx(e.deltaX, mode, view.width);
      // Windows reports shift + wheel as vertical delta with shiftKey set.
      if (horizontal) panViewport(-dy, 0);
      else panViewport(-dx, -dy);
    });

    // Set up drawing brush
    canvas.freeDrawingBrush = new FreehandBrush(canvas);
    canvas.freeDrawingBrush.color = activeColor;
    canvas.freeDrawingBrush.width = strokeWidth;

    // Save history after pen strokes complete
    canvas.on('path:created', () => {
      saveToHistory();
    });

    // Record every move, resize, rotation and endpoint edit; redaction regions are redrawn over
    // their new position first.
    canvas.on('object:modified', (e) => {
      const background = canvas.backgroundImage;
      if (background instanceof fabric.FabricImage) {
        // A multi-selection reports itself as the modified object, not its members.
        const modified =
          e.target instanceof fabric.ActiveSelection ? e.target.getObjects() : [e.target];
        for (const obj of modified) {
          if (isRedactionRegion(obj)) {
            refreshRedaction(
              canvas,
              obj,
              background,
              sceneRef.current ? 1 / sceneRef.current.scale : 1
            );
          }
        }
      }
      saveToHistory();
    });

    // Prevent browser context menu on right-click (for right-click pan)
    const canvasEl = canvasRef.current;
    const preventContextMenu = (e: Event) => e.preventDefault();
    canvasEl?.addEventListener('contextmenu', preventContextMenu);

    return () => {
      canvasEl?.removeEventListener('contextmenu', preventContextMenu);
      canvas.dispose();
      if (fabricRef.current === canvas) {
        fabricRef.current = null;
      }
    };
  }, [screenshot]);

  // The overlay mounts once the screenshot's size is known, after the first fit.
  useLayoutEffect(syncMarkLayer, [imageSize, marks, syncMarkLayer]);

  // Keep the canvas filling the work area; refit, or keep the user's zoom centered.
  useEffect(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      const canvas = fabricRef.current;
      if (!canvas) return;
      const previous = viewSizeRef.current;
      const view = measureView();
      if (view.width === previous.width && view.height === previous.height) return;

      viewSizeRef.current = view;
      canvas.setDimensions(view);
      const scene = sceneRef.current;
      if (!scene) return;
      if (isFitRef.current) {
        fitToView();
        return;
      }
      const vpt = canvas.viewportTransform as ViewportTransform;
      const shifted = panBy(
        vpt,
        (view.width - previous.width) / 2,
        (view.height - previous.height) / 2
      );
      const zoom = clampZoom(shifted[0], zoomLimits(view, scene.size, scene.scale));
      const center = { x: view.width / 2, y: view.height / 2 };
      applyViewport(constrainViewport(zoomAtPoint(shifted, center, zoom), view, scene.size));
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [applyViewport, fitToView, measureView]);

  // Two-finger pinch on touch screens and Safari's gesture events. Touch events are
  // intercepted in the capture phase so Fabric never sees the second finger; whatever the
  // first finger started is cancelled, and the final touchend still reaches Fabric so it
  // can release its document listeners.
  useEffect(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper) return;

    let pinch: PinchState | null = null;
    let touchSessionBlocked = false;
    let gestureStart: { zoom: number } | null = null;

    const toViewportPoint = (clientX: number, clientY: number): ViewportPoint => {
      const rect = wrapper.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };

    // Only fingers that landed on the canvas take part in drawing and pinching; a finger
    // resting on the toolbar or the zoom controls must not turn a drawing gesture into a pinch.
    const canvasTouches = (touches: TouchList): Touch[] =>
      Array.from(touches).filter(
        (touch) =>
          !(touch.target instanceof Node) ||
          (canvasHostRef.current ?? wrapper).contains(touch.target)
      );

    const readPinch = (touches: Touch[]) => {
      const [a, b] = [touches[0], touches[1]];
      return {
        distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
        midpoint: toViewportPoint((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
      };
    };

    const cancelPointerInteraction = () => {
      const canvas = fabricRef.current;
      if (!canvas) return;
      const drawingCanvas = canvas as unknown as { _drawingShape?: fabric.FabricObject };
      if (isDrawingRef.current && drawingCanvas._drawingShape) {
        canvas.remove(drawingCanvas._drawingShape);
      }
      drawingCanvas._drawingShape = undefined;
      isDrawingRef.current = false;
      pendingStepRef.current = null;

      const before = objectsBeforeTouchRef.current;
      if (before) {
        canvas
          .getObjects()
          .filter((obj) => !before.has(obj))
          .forEach((obj) => {
            if (obj instanceof fabric.IText && obj.isEditing) obj.exitEditing();
            if (canvas.getActiveObject() === obj) canvas.discardActiveObject();
            canvas.remove(obj);
          });
      }

      const internals = canvas as unknown as FabricInteractionState;
      const transform = internals._currentTransform;
      if (transform) {
        const restored: Record<string, unknown> = {};
        TRANSFORM_KEYS.forEach((key) => {
          if (key in transform.original) restored[key] = transform.original[key];
        });
        transform.target.set(restored);
        if (transform.target instanceof AnnotationLine) transform.target.cancelEndpointDrag();
        transform.target.setCoords();
        internals._currentTransform = null;
      }
      internals._groupSelector = null;
      internals._isCurrentlyDrawing = false;
      if (internals.contextTop) canvas.clearContext(internals.contextTop);
      canvas.requestRenderAll();
    };

    const startPinch = (touches: Touch[]) => {
      const canvas = fabricRef.current;
      if (!canvas) return;
      const { distance, midpoint } = readPinch(touches);
      pinch = {
        view: viewSizeRef.current,
        lastTouches: touches,
        startDistance: Math.max(distance, 1),
        startMidpoint: midpoint,
        startViewport: [...(canvas.viewportTransform as ViewportTransform)],
      };
    };

    const handleTouchStart = (e: TouchEvent) => {
      const touches = canvasTouches(e.touches);
      if (touches.length === 1 && !touchSessionBlocked && objectsBeforeTouchRef.current === null) {
        objectsBeforeTouchRef.current = new Set(fabricRef.current?.getObjects() ?? []);
        return;
      }
      if (touches.length < 2) return;
      e.preventDefault();
      e.stopPropagation();
      if (!touchSessionBlocked) {
        touchSessionBlocked = true;
        cancelPointerInteraction();
      }
      startPinch(touches);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!touchSessionBlocked) return;
      e.preventDefault();
      e.stopPropagation();
      const scene = sceneRef.current;
      const touches = canvasTouches(e.touches);
      if (!pinch || touches.length < 2 || !scene) return;

      if (pinch.view !== viewSizeRef.current) startPinch(pinch.lastTouches);
      pinch.lastTouches = touches;
      const { distance, midpoint } = readPinch(touches);
      const start = pinch.startViewport;
      const view = viewSizeRef.current;
      const zoom = clampZoom(
        start[0] * (distance / pinch.startDistance),
        zoomLimits(view, scene.size, scene.scale)
      );
      // Keep the scene point that was under the starting midpoint under the current one,
      // so moving both fingers pans while spreading them zooms.
      const sceneX = (pinch.startMidpoint.x - start[4]) / start[0];
      const sceneY = (pinch.startMidpoint.y - start[5]) / start[3];
      const vpt: ViewportTransform = [
        zoom,
        0,
        0,
        zoom,
        midpoint.x - sceneX * zoom,
        midpoint.y - sceneY * zoom,
      ];
      moveViewport(constrainViewport(vpt, view, scene.size));
    };

    const handleTouchEnd = (e: TouchEvent) => {
      const touches = canvasTouches(e.touches);
      if (touches.length === 0) {
        // The gesture is over, so a later pinch must not undo what it drew.
        touchSessionBlocked = false;
        pinch = null;
        objectsBeforeTouchRef.current = null;
        return;
      }
      if (!touchSessionBlocked) return;
      e.stopPropagation();
      if (touches.length >= 2) startPinch(touches);
      else pinch = null;
    };

    const handleTouchCancel = (e: TouchEvent) => {
      const canvas = fabricRef.current;
      if (canvas?.mainTouchId !== undefined && e.touches.length === 0) {
        cancelPointerInteraction();
        // Fabric only tears down its document listeners and restores mouse input on touchend.
        canvas._onTouchEnd(e);
      }
      if (e.touches.length === 0) handleTouchEnd(e);
    };

    const handleGestureStart = (e: Event) => {
      e.preventDefault();
      gestureActiveRef.current = true;
      gestureStart = { zoom: fabricRef.current?.getZoom() ?? 1 };
    };

    const handleGestureChange = (e: Event) => {
      e.preventDefault();
      if (touchSessionBlocked || !gestureStart) return;
      const gesture = e as GestureEvent;
      const point = Number.isFinite(gesture.clientX)
        ? toViewportPoint(gesture.clientX, gesture.clientY)
        : { x: viewSizeRef.current.width / 2, y: viewSizeRef.current.height / 2 };
      zoomTo(gestureStart.zoom * gesture.scale, point);
    };

    const handleGestureEnd = (e: Event) => {
      e.preventDefault();
      gestureActiveRef.current = false;
      gestureStart = null;
    };

    const capture = { capture: true, passive: false };
    wrapper.addEventListener('touchstart', handleTouchStart, capture);
    wrapper.addEventListener('touchmove', handleTouchMove, capture);
    wrapper.addEventListener('touchend', handleTouchEnd, capture);
    wrapper.addEventListener('touchcancel', handleTouchEnd, capture);
    document.addEventListener('touchcancel', handleTouchCancel, capture);
    wrapper.addEventListener('gesturestart', handleGestureStart);
    wrapper.addEventListener('gesturechange', handleGestureChange);
    wrapper.addEventListener('gestureend', handleGestureEnd);
    return () => {
      wrapper.removeEventListener('touchstart', handleTouchStart, capture);
      wrapper.removeEventListener('touchmove', handleTouchMove, capture);
      wrapper.removeEventListener('touchend', handleTouchEnd, capture);
      wrapper.removeEventListener('touchcancel', handleTouchEnd, capture);
      document.removeEventListener('touchcancel', handleTouchCancel, capture);
      wrapper.removeEventListener('gesturestart', handleGestureStart);
      wrapper.removeEventListener('gesturechange', handleGestureChange);
      wrapper.removeEventListener('gestureend', handleGestureEnd);
    };
  }, [moveViewport, zoomTo]);

  // Update brush when color/width changes
  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;

    if (canvas.freeDrawingBrush) {
      canvas.freeDrawingBrush.color = activeColor;
      canvas.freeDrawingBrush.width = strokeWidth;
    }
  }, [activeColor, strokeWidth]);

  // Update drawing mode based on active tool
  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;

    canvas.isDrawingMode = activeTool === 'pen';
    canvas.selection = activeTool === 'select';
    canvas.requestRenderAll();

    // Set cursor based on tool
    if (activeTool === 'select') {
      canvas.defaultCursor = 'default';
    } else if (activeTool === 'pan') {
      canvas.defaultCursor = 'grab';
    } else if (activeTool === 'pen') {
      canvas.defaultCursor = 'crosshair';
    } else {
      canvas.defaultCursor = 'crosshair';
    }

    // Update isPanning state based on pan tool
    setIsPanning(activeTool === 'pan');
  }, [activeTool]);

  const saveToHistory = useCallback(() => {
    if (!fabricRef.current) return;
    // A pending undo or redo replaces every object once it loads, so the canvas still on screen
    // must not become a new history entry yet. A failed load keeps it, and it is saved then.
    if (restoringRef.current) {
      editedDuringRestoreRef.current = true;
      return;
    }

    // The screenshot never changes, so it stays out of the history: with it, every step would
    // hold a copy of the whole image.
    const state = fabricRef.current.toJSON() as Record<string, unknown>;
    delete state.backgroundImage;
    const json = JSON.stringify(state);

    // Remove any future history if we're not at the end
    historyRef.current = historyRef.current.slice(0, historyIndexRef.current + 1);

    historyRef.current.push(json);
    if (historyRef.current.length > MAX_HISTORY) {
      historyRef.current.splice(0, historyRef.current.length - MAX_HISTORY);
    }
    historyIndexRef.current = historyRef.current.length - 1;
    shownIndexRef.current = historyIndexRef.current;

    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(false);
  }, []);

  /**
   * Loads one history entry at a time. Overlapping loads would finish in any order, and Fabric
   * turns auto-rendering off for the length of each load and restores whatever it found, so
   * requests made meanwhile only move the cursor and the latest one loads next.
   */
  const loadHistoryEntry = useCallback(
    (canvas: fabric.Canvas, index: number) => {
      restoringRef.current = true;
      // History entries hold no screenshot and loading one clears it, so it is put back after.
      const background = canvas.backgroundImage;
      let loading: Promise<unknown>;
      try {
        loading = canvas.loadFromJSON(JSON.parse(historyRef.current[index]));
      } catch (error) {
        loading = Promise.reject(error);
      }
      loading
        .then(
          () => {
            if (fabricRef.current !== canvas) return;
            canvas.backgroundImage = background;
            shownIndexRef.current = index;
            editedDuringRestoreRef.current = false;
            // loadFromJSON replaces canvas objects with new instances; rebase any active touch
            // snapshot so a subsequent pinch does not remove the restored annotations.
            if (objectsBeforeTouchRef.current !== null) {
              objectsBeforeTouchRef.current = new Set(canvas.getObjects());
            }
            const drawingCanvas = canvas as unknown as { _drawingShape?: fabric.FabricObject };
            if (
              drawingCanvas._drawingShape &&
              !canvas.getObjects().includes(drawingCanvas._drawingShape)
            ) {
              drawingCanvas._drawingShape = undefined;
              isDrawingRef.current = false;
            }
            canvas.renderAll();
          },
          () => {
            // Fabric leaves auto-rendering off when a load fails; the previous entry stays shown.
            canvas.renderOnAddRemove = true;
          }
        )
        .finally(() => {
          restoringRef.current = false;
          if (fabricRef.current !== canvas) return;
          const queued = queuedRestoreRef.current;
          queuedRestoreRef.current = null;
          if (queued !== null && queued !== shownIndexRef.current) {
            loadHistoryEntry(canvas, queued);
            return;
          }
          historyIndexRef.current = shownIndexRef.current;
          if (editedDuringRestoreRef.current) {
            editedDuringRestoreRef.current = false;
            saveToHistory();
            return;
          }
          setCanUndo(historyIndexRef.current > 0);
          setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
        });
    },
    [saveToHistory]
  );

  const restoreHistory = useCallback(
    (index: number) => {
      const canvas = fabricRef.current;
      if (!canvas) return;

      historyIndexRef.current = index;
      setCanUndo(index > 0);
      setCanRedo(index < historyRef.current.length - 1);
      if (restoringRef.current) {
        queuedRestoreRef.current = index;
        return;
      }
      loadHistoryEntry(canvas, index);
    },
    [loadHistoryEntry]
  );

  const undo = useCallback(() => {
    if (!fabricRef.current || historyIndexRef.current <= 0) return;
    restoreHistory(historyIndexRef.current - 1);
  }, [restoreHistory]);

  const redo = useCallback(() => {
    if (!fabricRef.current || historyIndexRef.current >= historyRef.current.length - 1) return;
    restoreHistory(historyIndexRef.current + 1);
  }, [restoreHistory]);

  // Handle shape drawing
  const handleCanvasMouseDown = useCallback(
    (e: fabric.TPointerEventInfo) => {
      if (
        !fabricRef.current ||
        activeTool === 'pen' ||
        activeTool === 'select' ||
        activeTool === 'pan'
      )
        return;

      // Don't start drawing if clicking on an existing object (allow moving/selecting instead)
      // Use findTarget for robustness with group selection and disabled selection states
      if (e.target || fabricRef.current?.findTarget(e.e as MouseEvent).target) return;

      isDrawingRef.current = true;
      const canvas = fabricRef.current;
      const pointer = e.scenePoint;

      let shape: fabric.FabricObject | null = null;

      switch (activeTool) {
        case 'rectangle':
          shape = new fabric.Rect({
            left: pointer.x,
            top: pointer.y,
            width: 0,
            height: 0,
            stroke: activeColor,
            strokeWidth: strokeWidth,
            fill: 'transparent',
            selectable: false, // Disable during drawing
            hasControls: false,
            hasBorders: false,
          });
          break;

        case 'circle':
          shape = new fabric.Ellipse({
            left: pointer.x,
            top: pointer.y,
            rx: 0,
            ry: 0,
            stroke: activeColor,
            strokeWidth: strokeWidth,
            fill: 'transparent',
            selectable: false, // Disable during drawing
            hasControls: false,
            hasBorders: false,
          });
          break;

        case 'line':
        case 'arrow': {
          const LineShape = activeTool === 'arrow' ? AnnotationArrow : AnnotationLine;
          shape = new LineShape([pointer.x, pointer.y, pointer.x, pointer.y], {
            stroke: activeColor,
            strokeWidth: strokeWidth,
            selectable: false, // Disable during drawing
            hasControls: false,
          });
          break;
        }

        case 'text': {
          // Text started in the margin around the screenshot would be clipped out of view
          // while still in edit mode and catching keystrokes.
          const size = sceneRef.current?.size;
          if (
            size &&
            (pointer.x < 0 || pointer.y < 0 || pointer.x > size.width || pointer.y > size.height)
          ) {
            isDrawingRef.current = false;
            return;
          }
          shape = new fabric.IText(t('annotation.defaultText'), {
            ...textAnnotationOptions(
              activeColor,
              TEXT_SIZE_BASE + strokeWidth * TEXT_SIZE_PER_WIDTH
            ),
            left: pointer.x,
            top: pointer.y,
            selectable: true,
            editable: true,
          });
          canvas.add(shape);
          canvas.setActiveObject(shape);
          (shape as fabric.IText).enterEditing();
          isDrawingRef.current = false;
          return;
        }

        case 'step': {
          const size = sceneRef.current?.size;
          isDrawingRef.current = false;
          if (
            size &&
            (pointer.x < 0 || pointer.y < 0 || pointer.x > size.width || pointer.y > size.height)
          ) {
            return;
          }
          const marker = createStepMarker(
            nextStepNumber(canvas.getObjects()),
            activeColor,
            pointer
          );
          canvas.add(marker);
          canvas.requestRenderAll();
          pendingStepRef.current = marker;
          return;
        }

        case 'pixelate':
          // Styled like the multi-select rectangle; replaced by the frosted region on mouse up.
          shape = new fabric.Rect({
            left: pointer.x,
            top: pointer.y,
            width: 0,
            height: 0,
            fill: canvas.selectionColor,
            stroke: canvas.selectionBorderColor,
            strokeWidth: canvas.selectionLineWidth / canvas.getZoom(),
            selectable: false,
            hasControls: false,
            hasBorders: false,
          });
          break;
      }

      if (shape) {
        (shape as FabricObjectWithStartPoint)._startPoint = { x: pointer.x, y: pointer.y };
        canvas.add(shape);
        // Store reference for mouse move tracking without making it visually active
        (canvas as unknown as { _drawingShape: fabric.FabricObject })._drawingShape = shape;
      }
    },
    [activeTool, activeColor, strokeWidth, saveToHistory]
  );

  const handleCanvasMouseMove = useCallback((e: fabric.TPointerEventInfo) => {
    if (!fabricRef.current || !isDrawingRef.current) return;

    const canvas = fabricRef.current;
    const drawingShape = (canvas as unknown as { _drawingShape?: FabricObjectWithStartPoint })
      ._drawingShape;
    if (!drawingShape || !drawingShape._startPoint) return;

    const pointer = e.scenePoint;
    const startPoint = drawingShape._startPoint;

    if (drawingShape instanceof fabric.Rect) {
      const width = pointer.x - startPoint.x;
      const height = pointer.y - startPoint.y;

      drawingShape.set({
        left: width > 0 ? startPoint.x : pointer.x,
        top: height > 0 ? startPoint.y : pointer.y,
        width: Math.abs(width),
        height: Math.abs(height),
      });
    } else if (drawingShape instanceof fabric.Ellipse) {
      const rx = Math.abs(pointer.x - startPoint.x) / 2;
      const ry = Math.abs(pointer.y - startPoint.y) / 2;

      drawingShape.set({
        left: Math.min(startPoint.x, pointer.x),
        top: Math.min(startPoint.y, pointer.y),
        rx,
        ry,
      });
    } else if (drawingShape instanceof AnnotationLine) {
      drawingShape.setEndpoints(startPoint, pointer);
    }

    canvas.renderAll();
  }, []);

  const handleCanvasMouseUp = useCallback(() => {
    const step = pendingStepRef.current;
    if (step) {
      pendingStepRef.current = null;
      if (fabricRef.current?.getObjects().includes(step)) saveToHistory();
      return;
    }
    if (isDrawingRef.current && fabricRef.current) {
      isDrawingRef.current = false;
      const canvas = fabricRef.current;
      const drawingShape = (canvas as unknown as { _drawingShape?: FabricObjectWithStartPoint })
        ._drawingShape;

      // A blur drag that ends without a region leaves the canvas as it was.
      let changed = true;
      if (drawingShape) {
        // Check if this is a pixelate/blur operation
        const isPixelateShape = activeTool === 'pixelate' && drawingShape instanceof fabric.Rect;

        if (isPixelateShape && canvas.backgroundImage) {
          const rect = drawingShape as fabric.Rect;

          const currentZoom = canvas.getZoom();
          rect.setCoords();

          const { left, top, width, height } = rect;

          // Only create a redaction region if it has meaningful size
          if (rect.width * currentZoom > 5 && rect.height * currentZoom > 5) {
            const bgImage = canvas.backgroundImage as fabric.FabricImage;
            const imagePixelsPerUnit = sceneRef.current ? 1 / sceneRef.current.scale : 1;
            const placeholder = document.createElement('canvas');
            placeholder.width = Math.ceil(width);
            placeholder.height = Math.ceil(height);
            const regionImage = new fabric.FabricImage(placeholder, {
              left,
              top,
              scaleX: width / placeholder.width,
              scaleY: height / placeholder.height,
              selectable: true,
              hasControls: true,
              hasBorders: true,
            });
            const blurRadius = frostedBlurRadius(width, height, imagePixelsPerUnit);
            (regionImage as FabricObjectWithData).data = { type: 'pixelate', blurRadius };
            const frosted = frostRegion(
              regionImage,
              bgImage,
              blurRadius,
              screenResolution(canvas, imagePixelsPerUnit)
            );

            // Replace the placeholder rectangle with the frosted region. Without a patch the
            // region would hide nothing, so it is dropped instead of looking like a redaction.
            canvas.remove(rect);
            if (frosted) canvas.add(regionImage);
            changed = frosted;
          } else {
            // Too small, just remove the placeholder
            canvas.remove(rect);
            changed = false;
          }

          canvas.renderAll();
        } else {
          // Re-enable selection controls for non-pixelate shapes; lines keep endpoint handles
          // instead of a frame.
          drawingShape.set({
            selectable: true,
            hasControls: true,
            hasBorders: !(drawingShape instanceof AnnotationLine),
          });
          // Hit testing and hover use the coordinates cached at creation, when the shape was
          // still empty.
          drawingShape.setCoords();
        }

        // Clear the drawing reference
        (canvas as unknown as { _drawingShape?: fabric.FabricObject })._drawingShape = undefined;
      }

      if (changed) saveToHistory();
    }
  }, [saveToHistory, activeTool]);

  // Set up mouse event handlers
  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;

    canvas.on('mouse:down', handleCanvasMouseDown);
    canvas.on('mouse:move', handleCanvasMouseMove);
    canvas.on('mouse:up', handleCanvasMouseUp);

    return () => {
      canvas.off('mouse:down', handleCanvasMouseDown);
      canvas.off('mouse:move', handleCanvasMouseMove);
      canvas.off('mouse:up', handleCanvasMouseUp);
    };
  }, [handleCanvasMouseDown, handleCanvasMouseMove, handleCanvasMouseUp]);

  const handleSave = useCallback(() => {
    if (isRestoringDrawingsRef.current) return;
    if (!fabricRef.current) {
      onSave(screenshot, { objects: [] });
      return;
    }

    const canvas = fabricRef.current;
    // Objects in a multi-selection are positioned relative to it; ungrouping them first keeps
    // the redraw below and the saved annotations in scene coordinates.
    const selected = canvas.getActiveObjects();
    canvas.discardActiveObject();

    // Save current zoom and viewport state
    const currentZoom = canvas.getZoom();
    const currentViewport = canvas.viewportTransform?.slice() || [1, 0, 0, 1, 0, 0];

    // Reset zoom and viewport to export full image (not just zoomed area)
    canvas.setZoom(1);
    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    canvas.renderAll();

    // Calculate multiplier to export at original resolution
    const originalDimensions = originalDimensionsRef.current;
    const scene = sceneRef.current;
    const multiplier = scene ? 1 / scene.scale : 1;

    // Redraw redaction regions at the screenshot's full resolution for the export
    const pixelateObjects: {
      obj: fabric.FabricImage;
      originalElement: HTMLCanvasElement | HTMLImageElement;
      originalState: {
        width: number;
        height: number;
        scaleX: number;
        scaleY: number;
        left: number;
        top: number;
        angle: number;
        skewX: number;
        skewY: number;
        flipX: boolean;
        flipY: boolean;
      };
    }[] = [];

    if (canvas.backgroundImage) {
      const bgImage = canvas.backgroundImage as fabric.FabricImage;

      canvas.getObjects().forEach((obj) => {
        if (isRedactionRegion(obj)) {
          // Save original element and full transform state for restoration
          const originalElement = obj.getElement() as HTMLCanvasElement | HTMLImageElement;
          const originalState = {
            width: obj.width || 0,
            height: obj.height || 0,
            scaleX: obj.scaleX || 1,
            scaleY: obj.scaleY || 1,
            left: obj.left || 0,
            top: obj.top || 0,
            angle: obj.angle || 0,
            skewX: obj.skewX || 0,
            skewY: obj.skewY || 0,
            flipX: obj.flipX || false,
            flipY: obj.flipY || false,
          };
          pixelateObjects.push({ obj, originalElement, originalState });

          frostRegion(obj, bgImage, regionBlurRadius(obj, multiplier), multiplier);
        }
      });
      canvas.renderAll();
    }

    // Export exactly the screenshot's area at its original resolution. Zooming the viewport
    // instead of passing a multiplier keeps the output size an exact integer.
    canvas.setViewportTransform([multiplier, 0, 0, multiplier, 0, 0]);
    const dataUrl = canvas.toDataURL({
      format: 'png',
      quality: 1,
      multiplier: 1,
      left: 0,
      top: 0,
      width: originalDimensions?.width ?? canvas.width,
      height: originalDimensions?.height ?? canvas.height,
    });

    // Restore pixelate objects to canvas resolution (synchronous, no onload needed)
    pixelateObjects.forEach(({ obj, originalElement, originalState }) => {
      obj.setElement(originalElement);
      obj.set(originalState);
      obj.setCoords();
    });

    // Restore zoom and viewport
    canvas.setZoom(currentZoom);
    canvas.setViewportTransform(
      currentViewport as [number, number, number, number, number, number]
    );
    canvas.renderAll();

    // Get annotations as JSON (excluding background)
    const objects = canvas.getObjects();
    const annotations = objects.map((obj) => obj.toObject());

    if (selected.length > 1) {
      canvas.setActiveObject(new fabric.ActiveSelection(selected, { canvas }));
    } else if (selected.length === 1) {
      canvas.setActiveObject(selected[0]);
    }
    canvas.requestRenderAll();

    const saved: EditorAnnotations = { objects: annotations, sceneScale: scene?.scale };
    onSave(dataUrl, saved);
  }, [onSave]);

  const deleteSelected = useCallback(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;
    const activeObjects = canvas.getActiveObjects();

    if (activeObjects.length > 0) {
      activeObjects.forEach((obj) => canvas.remove(obj));
      canvas.discardActiveObject();
      canvas.renderAll();
      saveToHistory();
    }
  }, [saveToHistory]);

  const viewCenter = (): ViewportPoint => ({
    x: viewSizeRef.current.width / 2,
    y: viewSizeRef.current.height / 2,
  });

  const handleZoomIn = useCallback(() => {
    zoomTo(zoomState.zoom * ZOOM_STEP, viewCenter());
  }, [zoomState.zoom, zoomTo]);

  const handleZoomOut = useCallback(() => {
    zoomTo(zoomState.zoom / ZOOM_STEP, viewCenter());
  }, [zoomState.zoom, zoomTo]);

  // Panning functionality (hold Space to pan)
  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;

    const handleMouseDown = (opt: fabric.TPointerEventInfo) => {
      const evt = opt.e as MouseEvent;
      if (
        evt.buttons === 2 ||
        (evt.buttons === 1 && isPanning) ||
        (evt.buttons === 1 && activeTool === 'pan')
      ) {
        // Right click or left click while panning mode or pan tool selected
        evt.preventDefault();
        isPanningRef.current = true;
        canvas.selection = false;
        lastPosRef.current = { x: evt.clientX, y: evt.clientY };
        canvas.setCursor('grabbing');
      }
    };

    const handleMouseMove = (opt: fabric.TPointerEventInfo) => {
      if (isPanningRef.current && lastPosRef.current) {
        const evt = opt.e as MouseEvent;
        panViewport(evt.clientX - lastPosRef.current.x, evt.clientY - lastPosRef.current.y);
        lastPosRef.current = { x: evt.clientX, y: evt.clientY };
      }
    };

    const handleMouseUp = () => {
      if (isPanningRef.current) {
        isPanningRef.current = false;
        lastPosRef.current = null;
        canvas.setCursor(isPanning || activeTool === 'pan' ? 'grab' : 'default');
        // Restore selection state based on active tool
        canvas.selection = activeTool === 'select';
      }
    };

    canvas.on('mouse:down', handleMouseDown);
    canvas.on('mouse:move', handleMouseMove);
    canvas.on('mouse:up', handleMouseUp);

    return () => {
      canvas.off('mouse:down', handleMouseDown);
      canvas.off('mouse:move', handleMouseMove);
      canvas.off('mouse:up', handleMouseUp);
    };
  }, [isPanning, activeTool, panViewport]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeElement = document.activeElement;
      const activeObject = fabricRef.current?.getActiveObject();
      const isEditingFabricText = activeObject instanceof fabric.IText && activeObject.isEditing;
      const isEditingHtmlField =
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        (activeElement instanceof HTMLElement && activeElement.isContentEditable);

      // Do not let canvas shortcuts intercept normal typing in annotation text or form fields.
      if (isEditingFabricText || isEditingHtmlField) {
        return;
      }

      // Space key for pan mode
      if (
        e.key === ' ' &&
        !isPanning &&
        !e
          .composedPath()
          .some(
            (target) =>
              target instanceof HTMLElement &&
              target.matches('button, input, textarea, select, [contenteditable="true"]')
          )
      ) {
        e.preventDefault();
        setIsPanning(true);
        if (fabricRef.current) {
          fabricRef.current.setCursor('grab');
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelected();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        const tool = TOOL_BY_KEY.get(e.key.toLowerCase());
        if (tool) setActiveTool(tool);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      // Release space key
      if (e.key === ' ' && isPanning) {
        setIsPanning(false);
        if (fabricRef.current) {
          // Keep grab cursor if pan tool is selected, otherwise reset to default
          fabricRef.current.setCursor(activeTool === 'pan' ? 'grab' : 'default');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [deleteSelected, undo, redo, isPanning, activeTool]);

  const ToolButton = ({
    tool,
    icon,
    label,
  }: {
    tool: AnnotationTool;
    icon: JSX.Element;
    label: string;
  }) => (
    <Tooltip
      // The pan label already names its own shortcut.
      content={tool === 'pan' ? label : `${label} (${TOOL_SHORTCUTS[tool]})`}
      side="bottom"
    >
      <button
        class={cn(
          'flex items-center justify-center w-8 h-8 border-none rounded bg-transparent text-muted-foreground cursor-pointer transition-colors',
          'hover:bg-foreground/10 hover:text-foreground',
          '[&_svg]:w-4.5 [&_svg]:h-4.5',
          activeTool === tool && 'bg-primary/10 text-primary'
        )}
        onMouseDown={preventMouseFocus}
        onClick={() => setActiveTool(tool)}
        aria-label={label}
        aria-keyshortcuts={TOOL_SHORTCUTS[tool]}
      >
        {icon}
      </button>
    </Tooltip>
  );

  return (
    <div class="h-full min-h-0 flex flex-col">
      {/* Toolbar */}
      <div class="shrink-0 flex items-start gap-2 px-4 py-3 border-b border-solid border-border bg-muted">
        <div class="flex flex-1 min-w-0 flex-wrap items-center gap-2">
          <div class="flex flex-wrap items-center gap-1">
            <ToolButton
              tool="select"
              label={t('annotation.toolbar.select')}
              icon={<MousePointer2 />}
            />
            <ToolButton tool="pan" label={t('annotation.toolbar.pan')} icon={<Move />} />
            <ToolButton tool="pen" label={t('annotation.toolbar.pen')} icon={<Pencil />} />
            <ToolButton tool="line" label={t('annotation.toolbar.line')} icon={<Slash />} />
            <ToolButton tool="arrow" label={t('annotation.toolbar.arrow')} icon={<MoveUpRight />} />
            <ToolButton
              tool="rectangle"
              label={t('annotation.toolbar.rectangle')}
              icon={<Square />}
            />
            <ToolButton tool="circle" label={t('annotation.toolbar.circle')} icon={<Circle />} />
            <ToolButton tool="text" label={t('annotation.toolbar.text')} icon={<Type />} />
            <ToolButton tool="step" label={t('annotation.toolbar.step')} icon={<ListOrdered />} />
            <ToolButton
              tool="pixelate"
              label={t('annotation.toolbar.pixelate')}
              icon={<HatGlasses />}
            />
          </div>

          <div class="w-px h-6 bg-border" />

          {/* Colors */}
          <div class="flex items-center gap-1">
            {COLORS.map(({ value: color, labelKey }) => (
              <Tooltip key={color} content={t(labelKey)} side="bottom">
                <button
                  class="group flex w-6 h-6 items-center justify-center border-none bg-transparent p-0 cursor-pointer"
                  onMouseDown={preventMouseFocus}
                  onClick={() => setActiveColor(color)}
                  aria-label={t(labelKey)}
                  aria-pressed={activeColor === color}
                >
                  <span
                    class={cn(
                      'block rounded-full transition-all',
                      activeColor === color
                        ? 'w-5 h-5 ring-2 ring-foreground ring-offset-1 ring-offset-muted'
                        : 'w-6 h-6 group-hover:scale-110',
                      color === '#ffffff' && 'border border-solid border-border'
                    )}
                    style={{ backgroundColor: color }}
                  />
                </button>
              </Tooltip>
            ))}
          </div>

          <div class="w-px h-6 bg-border" />

          {/* Stroke Width */}
          <div class="flex items-center gap-1">
            {STROKE_WIDTHS.map((width) => (
              <Tooltip
                key={width}
                content={t('annotation.toolbar.strokeWidth', { width })}
                side="bottom"
              >
                <button
                  class={cn(
                    'flex items-center justify-center w-8 h-8 border-none rounded bg-transparent cursor-pointer transition-colors',
                    'hover:bg-foreground/10',
                    strokeWidth === width && 'bg-primary/10'
                  )}
                  onMouseDown={preventMouseFocus}
                  onClick={() => setStrokeWidth(width)}
                  aria-label={t('annotation.toolbar.strokeWidth', { width })}
                >
                  <span class="w-5 bg-foreground rounded-full" style={{ height: `${width}px` }} />
                </button>
              </Tooltip>
            ))}
          </div>

          <div class="w-px h-6 bg-border" />

          {/* Undo/Redo */}
          <div class="flex items-center gap-1">
            <Tooltip content={t('annotation.toolbar.undo')} side="bottom">
              <button
                class="flex items-center justify-center w-8 h-8 border-none rounded bg-transparent text-muted-foreground cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:w-4.5 [&_svg]:h-4.5"
                onMouseDown={preventMouseFocus}
                onClick={undo}
                disabled={!canUndo}
                aria-label={t('annotation.toolbar.undo')}
              >
                <Undo2 />
              </button>
            </Tooltip>
            <Tooltip content={t('annotation.toolbar.redo')} side="bottom">
              <button
                class="flex items-center justify-center w-8 h-8 border-none rounded bg-transparent text-muted-foreground cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:w-4.5 [&_svg]:h-4.5"
                onMouseDown={preventMouseFocus}
                onClick={redo}
                disabled={!canRedo}
                aria-label={t('annotation.toolbar.redo')}
              >
                <Redo2 />
              </button>
            </Tooltip>
            <Tooltip content={t('annotation.toolbar.delete')} side="bottom">
              <button
                class="flex items-center justify-center w-8 h-8 border-none rounded bg-transparent text-muted-foreground cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:w-4.5 [&_svg]:h-4.5"
                onMouseDown={preventMouseFocus}
                onClick={deleteSelected}
                aria-label={t('annotation.toolbar.delete')}
              >
                <Trash2 />
              </button>
            </Tooltip>
          </div>
        </div>

        <Tooltip
          content={t(isMaximized ? 'annotation.toolbar.restore' : 'annotation.toolbar.maximize')}
          side="bottom"
          align="end"
        >
          <button
            class="hidden sm:flex shrink-0 items-center justify-center w-8 h-8 border-none rounded bg-transparent text-muted-foreground cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground [&_svg]:w-4.5 [&_svg]:h-4.5"
            onMouseDown={preventMouseFocus}
            onClick={onToggleMaximize}
            aria-label={t(
              isMaximized ? 'annotation.toolbar.restore' : 'annotation.toolbar.maximize'
            )}
          >
            {isMaximized ? <Minimize2 /> : <Maximize2 />}
          </button>
        </Tooltip>
      </div>

      {/* Canvas */}
      <div
        class="relative flex-auto min-h-0 min-w-0 overflow-hidden bg-muted"
        ref={canvasWrapperRef}
      >
        <div class="absolute inset-0" ref={canvasHostRef}>
          <canvas ref={canvasRef} />
        </div>

        {marks && marks.length > 0 && imageSize && (
          <div
            ref={markLayerRef}
            data-annotation-mark-layer=""
            class="absolute left-0 top-0 pointer-events-none"
            style={{
              width: `${imageSize.width}px`,
              height: `${imageSize.height}px`,
              transformOrigin: '0 0',
            }}
          >
            <MarkOverlay
              class="block w-full h-full"
              marks={marks}
              width={imageSize.width}
              height={imageSize.height}
            />
          </div>
        )}

        {/* Zoom Controls */}
        <div class="absolute bottom-3 right-3 flex items-center gap-0.5 p-1 rounded-lg border border-solid border-border bg-background text-foreground [box-shadow:0_4px_12px_rgb(0_0_0/0.15)]">
          <Tooltip content={t('annotation.toolbar.zoomOut')} side="top">
            <button
              class="flex items-center justify-center w-8 h-8 border-none rounded bg-transparent text-muted-foreground cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:w-4.5 [&_svg]:h-4.5"
              onMouseDown={preventMouseFocus}
              onClick={handleZoomOut}
              disabled={zoomState.zoom <= zoomState.limits.min * ZOOM_LIMIT_TOLERANCE}
              aria-label={t('annotation.toolbar.zoomOut')}
            >
              <ZoomOut />
            </button>
          </Tooltip>
          <Tooltip content={t('annotation.toolbar.zoomFit')} side="top">
            <button
              class="flex items-center justify-center min-w-12 h-8 px-1.5 border-none rounded bg-transparent text-xs font-medium tabular-nums text-muted-foreground cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground"
              onMouseDown={preventMouseFocus}
              onClick={fitToView}
              aria-label={t('annotation.toolbar.zoomFit')}
            >
              {Math.round(zoomState.zoom * zoomState.sceneScale * 100)}%
            </button>
          </Tooltip>
          <Tooltip content={t('annotation.toolbar.zoomIn')} side="top" align="end">
            <button
              class="flex items-center justify-center w-8 h-8 border-none rounded bg-transparent text-muted-foreground cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:w-4.5 [&_svg]:h-4.5"
              onMouseDown={preventMouseFocus}
              onClick={handleZoomIn}
              disabled={zoomState.zoom >= zoomState.limits.max / ZOOM_LIMIT_TOLERANCE}
              aria-label={t('annotation.toolbar.zoomIn')}
            >
              <ZoomIn />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Actions */}
      <div
        class={cn(
          'shrink-0 flex gap-3 p-4 border-t border-solid border-border bg-muted',
          isMaximized && 'sm:justify-end'
        )}
      >
        <Button
          variant="outline"
          class={cn('flex-1', isMaximized && 'sm:flex-none sm:w-30')}
          onMouseDown={preventMouseFocus}
          onClick={onCancel}
        >
          {t('annotation.buttons.cancel')}
        </Button>
        <Button
          class={cn('flex-1', isMaximized && 'sm:flex-none sm:w-30')}
          onMouseDown={preventMouseFocus}
          onClick={handleSave}
          disabled={isRestoringDrawings}
        >
          {t('annotation.buttons.done')}
        </Button>
      </div>
    </div>
  );
};
