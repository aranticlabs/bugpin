import { mock } from 'bun:test';

type Matrix = [number, number, number, number, number, number];

class InteractiveFabricObject {
  static ownDefaults: Record<string, unknown> = {};

  static createControls(): { controls: Record<string, unknown> } {
    return { controls: {} };
  }
}

class Control {
  x = 0;
  y = 0;
  actionName = 'scale';

  constructor(props: Record<string, unknown> = {}) {
    Object.assign(this, props);
  }
}

class Color {
  private alpha = 1;

  constructor(private readonly value: string) {}

  setAlpha(alpha: number) {
    this.alpha = alpha;
    return this;
  }

  toRgba() {
    return `${this.value}/${this.alpha}`;
  }

  getSource(): [number, number, number, number] {
    const hex = this.value.replace('#', '');
    return [0, 2, 4]
      .map((offset) => parseInt(hex.slice(offset, offset + 2), 16) || 0)
      .concat(this.alpha) as [number, number, number, number];
  }
}

const registeredClasses = new Map<string, unknown>();

export const classRegistry = {
  setClass(constructor: { type: string }, type = constructor.type) {
    registeredClasses.set(type, constructor);
  },
  getClass(type: string) {
    return registeredClasses.get(type);
  },
};

class FabricObject {
  static ownDefaults: Record<string, unknown> = {
    originX: 'left',
    originY: 'top',
  };

  data?: Record<string, unknown>;
  left = 0;
  top = 0;
  width = 10;
  height = 10;
  scaleX = 1;
  scaleY = 1;
  angle = 0;
  skewX = 0;
  skewY = 0;
  flipX = false;
  flipY = false;
  stroke?: string;
  strokeWidth?: number;
  controls: Record<string, unknown> = {};

  static createControls(): { controls: Record<string, unknown> } {
    return { controls: {} };
  }

  constructor(props: Record<string, unknown> = {}) {
    Object.assign(this, (this.constructor as typeof FabricObject).createControls(), props);
  }

  set(values: Record<string, unknown>) {
    Object.assign(this, values);
    return this;
  }

  setCoords() {
    return undefined;
  }

  getBoundingRect() {
    return {
      left: this.left,
      top: this.top,
      width: this.width,
      height: this.height,
    };
  }

  toObject(propertiesToInclude?: string[]) {
    const result: Record<string, unknown> = {};
    if (propertiesToInclude?.includes('data')) {
      result.data = this.data;
    }
    return result;
  }
}

class FabricImage extends FabricObject {
  constructor(element?: unknown, props?: Record<string, unknown>) {
    super(props);
    if (element) {
      this.width = this.width || 800;
      this.height = this.height || 600;
    }
  }

  static async fromURL() {
    return new FabricImage(undefined, { width: 1600, height: 1200 });
  }

  applyFilters() {
    return undefined;
  }

  getElement() {
    return globalThis.document?.createElement?.('img') ?? ({} as HTMLImageElement);
  }

  scaleToWidth(width: number) {
    const base = this.width || 1;
    this.scaleX = width / base;
  }
}

class PencilBrush {
  color = '';
  width = 1;
  constructor(public canvas: unknown) {}
}

class Canvas {
  width = 0;
  height = 0;
  isDrawingMode = false;
  selection = true;
  defaultCursor = 'default';
  freeDrawingBrush: PencilBrush | null = null;
  backgroundImage: FabricImage | null = null;
  viewportTransform: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  contextTop = {};
  lastExport: {
    options?: Record<string, unknown>;
    viewportTransform: [number, number, number, number, number, number];
  } | null = null;
  private objects: FabricObject[] = [];
  events = new Map<string, Set<(event?: unknown) => void>>();

  constructor(el: unknown, _options?: Record<string, unknown>) {
    (globalThis as Record<string, unknown>).__fabricCanvasReady = true;
    if (el && typeof el === 'object') {
      (el as Record<string, unknown>).__fabricCanvas = this;
    }
  }

  setDimensions({ width, height }: { width: number; height: number }) {
    this.width = width;
    this.height = height;
  }

  setZoom(zoom: number) {
    const [, b, c, , e, f] = this.viewportTransform;
    this.viewportTransform = [zoom, b, c, zoom, e, f];
  }

  getZoom() {
    return this.viewportTransform[0];
  }

  setViewportTransform(transform: [number, number, number, number, number, number]) {
    this.viewportTransform = transform;
  }

  zoomToPoint(_point: unknown, zoom: number) {
    this.setZoom(zoom);
  }

  getViewportPoint(event?: { offsetX?: number; offsetY?: number }) {
    return { x: event?.offsetX ?? 0, y: event?.offsetY ?? 0 };
  }

  clearContext(_ctx: unknown) {
    return undefined;
  }

  renderAll() {
    return undefined;
  }

  requestRenderAll() {
    return undefined;
  }

  getScenePoint(event?: { clientX?: number; clientY?: number }) {
    return { x: event?.clientX ?? 0, y: event?.clientY ?? 0 };
  }

  add(obj: FabricObject) {
    this.objects.push(obj);
  }

  remove(obj: FabricObject) {
    this.objects = this.objects.filter((item) => item !== obj);
  }

  getObjects() {
    return this.objects;
  }

  getActiveObject() {
    return null;
  }

  getActiveObjects() {
    return [] as FabricObject[];
  }

  discardActiveObject() {
    return undefined;
  }

  on(event: string, handler: (event?: unknown) => void) {
    const handlers = this.events.get(event) ?? new Set();
    handlers.add(handler);
    this.events.set(event, handlers);
  }

  off(event: string, handler?: (event?: unknown) => void) {
    const handlers = this.events.get(event);
    if (handler) handlers?.delete(handler);
    if (!handler || handlers?.size === 0) this.events.delete(event);
  }

  trigger(event: string, payload?: unknown) {
    this.events.get(event)?.forEach((handler) => handler(payload));
  }

  findTarget() {
    return { target: undefined };
  }

  setActiveObject(_obj: FabricObject) {
    return undefined;
  }

  toJSON() {
    return {};
  }

  loadFromJSON() {
    return Promise.resolve();
  }

  setCursor(cursor: string) {
    this.defaultCursor = cursor;
  }

  toDataURL(options?: Record<string, unknown>) {
    this.lastExport = { options, viewportTransform: [...this.viewportTransform] };
    return 'data:image/png;base64,stub';
  }

  dispose() {
    return undefined;
  }
}

class Rect extends FabricObject {}
class ActiveSelection extends FabricObject {
  private members: FabricObject[];
  constructor(objects: FabricObject[] = [], props?: Record<string, unknown>) {
    super(props);
    this.members = objects;
  }

  getObjects() {
    return this.members;
  }
}
class Path extends FabricObject {
  constructor(
    public path: string,
    props?: Record<string, unknown>
  ) {
    super(props);
  }
}
class Ellipse extends FabricObject {}
class Line extends FabricObject {
  x1: number;
  y1: number;
  x2: number;
  y2: number;

  constructor(points: number[] = [0, 0, 0, 0], props?: Record<string, unknown>) {
    super(props);
    this.x1 = points[0];
    this.y1 = points[1];
    this.x2 = points[2];
    this.y2 = points[3];
  }

  /** Points relative to the center, as Fabric renders them. */
  calcLinePoints() {
    const cx = (this.x1 + this.x2) / 2;
    const cy = (this.y1 + this.y2) / 2;
    return { x1: this.x1 - cx, y1: this.y1 - cy, x2: this.x2 - cx, y2: this.y2 - cy };
  }

  /** Scale and center only; the tests never rotate or skew a line. */
  calcTransformMatrix(): Matrix {
    return [this.scaleX, 0, 0, this.scaleY, (this.x1 + this.x2) / 2, (this.y1 + this.y2) / 2];
  }

  getViewportTransform(): Matrix {
    return [1, 0, 0, 1, 0, 0];
  }
}
class IText extends FabricObject {
  isEditing = false;
  constructor(
    public text = '',
    props?: Record<string, unknown>
  ) {
    super(props);
  }
  enterEditing() {
    this.isEditing = true;
    return undefined;
  }
  exitEditing() {
    this.isEditing = false;
    return undefined;
  }
}
class Point {
  constructor(
    public x: number,
    public y: number
  ) {}

  transform([a, b, c, d, e, f]: Matrix) {
    return new Point(a * this.x + c * this.y + e, b * this.x + d * this.y + f);
  }
}

export function installFabricMock(): void {
  mock.module('fabric', () => ({
    Canvas,
    FabricImage,
    FabricObject,
    InteractiveFabricObject,
    Control,
    Color,
    classRegistry,
    controlsUtils: {
      createObjectDefaultControls: () => ({}),
    },
    util: {
      degreesToRadians: (degrees: number) => (degrees * Math.PI) / 180,
    },
    PencilBrush,
    Path,
    Rect,
    ActiveSelection,
    Ellipse,
    Line,
    IText,
    Point,
  }));
}
