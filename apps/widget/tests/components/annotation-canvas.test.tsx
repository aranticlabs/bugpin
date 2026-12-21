import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';
import { render } from 'preact';
import { installDom } from '../helpers/dom';
import { installFabricMock } from '../helpers/fabric-mock';
import type { PageMark } from '@shared/page-marks';

installFabricMock();

let restoreDom: (() => void) | null = null;
let originalGetBoundingClientRect: (() => DOMRect) | undefined;
const originalMatchMedia = globalThis.window?.matchMedia;

async function waitFor(condition: () => boolean, message: string, timeoutMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(message);
}

beforeEach(() => {
  delete (globalThis as Record<string, unknown>).__fabricCanvasReady;
  restoreDom = installDom();
  if (globalThis.window?.matchMedia) {
    globalThis.window.matchMedia = ((query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia;
  }
  if (globalThis.HTMLElement) {
    originalGetBoundingClientRect = globalThis.HTMLElement.prototype.getBoundingClientRect;
    globalThis.HTMLElement.prototype.getBoundingClientRect = () =>
      ({
        width: 800,
        height: 600,
        top: 0,
        left: 0,
        bottom: 600,
        right: 800,
      }) as DOMRect;
  }
});

afterEach(() => {
  if (globalThis.HTMLElement && originalGetBoundingClientRect) {
    globalThis.HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  }
  if (globalThis.window && originalMatchMedia) {
    globalThis.window.matchMedia = originalMatchMedia;
  }
  restoreDom?.();
  restoreDom = null;
});

describe('AnnotationCanvas', () => {
  it('renders and triggers save/cancel actions', async () => {
    const { AnnotationCanvas } = await import('../../src/annotate/AnnotationCanvas');

    const onSave = mock(() => undefined);
    const onCancel = mock(() => undefined);

    const container = document.createElement('div');
    document.body.appendChild(container);

    render(
      <AnnotationCanvas
        screenshot="data:image/png;base64,stub"
        isMaximized={false}
        onToggleMaximize={() => undefined}
        onSave={onSave}
        onCancel={onCancel}
      />,
      container
    );

    await new Promise((resolve) => setTimeout(resolve, 10));

    const canvasLayer = container.querySelector('canvas')?.parentElement;
    const canvasRegion = canvasLayer?.parentElement;
    const annotationRoot = canvasRegion?.parentElement;

    expect(canvasLayer?.classList.contains('absolute')).toBe(true);
    expect(canvasLayer?.classList.contains('inset-0')).toBe(true);
    expect(canvasRegion?.classList.contains('overflow-hidden')).toBe(true);

    expect(annotationRoot?.classList.contains('h-full')).toBe(true);
    expect(annotationRoot?.classList.contains('min-h-0')).toBe(true);
    expect(canvasRegion?.classList.contains('flex-auto')).toBe(true);
    expect(canvasRegion?.classList.contains('min-h-0')).toBe(true);
    expect(canvasRegion?.classList.contains('min-h-[600px]')).toBe(false);

    const buttons = Array.from(container.querySelectorAll('button'));
    const cancelButton = buttons.find((btn) => btn.textContent?.trim() === 'Cancel');
    const doneButton = buttons.find((btn) => btn.textContent?.trim() === 'Done');

    cancelButton?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    doneButton?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    expect(onCancel).toHaveBeenCalled();
    expect(onSave).toHaveBeenCalledWith(
      'data:image/png;base64,stub',
      expect.objectContaining({ objects: [] })
    );

    render(null, container);
    container.remove();
  });

  it('switches tools, colors, and zooms the canvas', async () => {
    const { AnnotationCanvas } = await import('../../src/annotate/AnnotationCanvas');

    const container = document.createElement('div');
    document.body.appendChild(container);

    render(
      <AnnotationCanvas
        screenshot="data:image/png;base64,stub"
        isMaximized={false}
        onToggleMaximize={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
      container
    );

    await waitFor(
      () => Boolean((globalThis as Record<string, unknown>).__fabricCanvasReady),
      'Fabric canvas not ready'
    );

    const canvasEl = container.querySelector('canvas') as HTMLCanvasElement & {
      __fabricCanvas?: {
        getZoom: () => number;
        freeDrawingBrush?: { color?: string; width?: number };
      };
    };
    const canvas = canvasEl.__fabricCanvas as
      | {
          getZoom: () => number;
          backgroundImage?: unknown;
          freeDrawingBrush?: { color?: string; width?: number };
          events?: Map<string, unknown>;
        }
      | undefined;
    if (!canvas) {
      throw new Error('Fabric canvas missing');
    }
    await waitFor(() => Boolean(canvas.events?.has('mouse:down')), 'Canvas handlers not ready');

    const selectButton = container.querySelector(
      'button[aria-label="Select"]'
    ) as HTMLButtonElement;
    expect(selectButton.className).toContain('text-primary');

    const penButton = container.querySelector('button[aria-label="Pen"]') as HTMLButtonElement;
    penButton.click();

    await waitFor(
      () =>
        (
          container.querySelector('button[aria-label="Pen"]') as HTMLButtonElement | null
        )?.className.includes('text-primary') ?? false,
      'Pen tool not active'
    );

    const blueButton = container.querySelector('button[aria-label="Blue"]') as HTMLButtonElement;
    expect(blueButton.getAttribute('aria-pressed')).toBe('false');
    blueButton.click();
    await waitFor(() => canvas.freeDrawingBrush?.color === '#3b82f6', 'Brush color not updated');
    expect(blueButton.getAttribute('aria-pressed')).toBe('true');

    const widthButton = container.querySelector('button[aria-label="8px"]') as HTMLButtonElement;
    widthButton.click();
    await waitFor(() => canvas.freeDrawingBrush?.width === 8, 'Brush width not updated');

    await waitFor(() => Boolean(canvas.backgroundImage), 'Screenshot not loaded');
    const fittedZoom = canvas.getZoom();

    const zoomInButton = container.querySelector(
      'button[aria-label="Zoom in"]'
    ) as HTMLButtonElement;
    zoomInButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(canvas.getZoom()).toBeGreaterThan(fittedZoom);

    const fitButton = container.querySelector(
      'button[aria-label="Fit to screen"]'
    ) as HTMLButtonElement;
    fitButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(canvas.getZoom()).toBe(fittedZoom);

    render(null, container);
    container.remove();
  });

  it('enables undo/redo after a drawing event', async () => {
    const { AnnotationCanvas } = await import('../../src/annotate/AnnotationCanvas');

    const container = document.createElement('div');
    document.body.appendChild(container);

    render(
      <AnnotationCanvas
        screenshot="data:image/png;base64,stub"
        isMaximized={false}
        onToggleMaximize={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
      container
    );

    await waitFor(
      () => Boolean((globalThis as Record<string, unknown>).__fabricCanvasReady),
      'Fabric canvas not ready'
    );

    const canvasEl = container.querySelector('canvas') as HTMLCanvasElement & {
      __fabricCanvas?: {
        getObjects: () => Array<{ width?: number; height?: number }>;
        trigger: (event: string, payload?: unknown) => void;
      };
    };
    const canvas = canvasEl.__fabricCanvas as
      | {
          trigger: (event: string, payload?: unknown) => void;
          events?: Map<string, unknown>;
        }
      | undefined;
    if (!canvas) {
      throw new Error('Fabric canvas missing');
    }
    await waitFor(() => Boolean(canvas.events?.has('mouse:down')), 'Canvas handlers not ready');

    const undoButton = container.querySelector(
      'button[aria-label="Undo (Ctrl+Z)"]'
    ) as HTMLButtonElement;
    const redoButton = container.querySelector(
      'button[aria-label="Redo (Ctrl+Shift+Z)"]'
    ) as HTMLButtonElement;

    expect(undoButton.disabled).toBe(true);
    expect(redoButton.disabled).toBe(true);

    canvas.trigger('path:created');
    await waitFor(() => undoButton.disabled === false, 'Undo button not enabled');

    undoButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    await waitFor(() => redoButton.disabled === false, 'Redo button not enabled');

    render(null, container);
    container.remove();
  });

  it('updates cursor and drawing mode when switching tools', async () => {
    const { AnnotationCanvas } = await import('../../src/annotate/AnnotationCanvas');

    const container = document.createElement('div');
    document.body.appendChild(container);

    render(
      <AnnotationCanvas
        screenshot="data:image/png;base64,stub"
        isMaximized={false}
        onToggleMaximize={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
      container
    );

    await waitFor(
      () => Boolean((globalThis as Record<string, unknown>).__fabricCanvasReady),
      'Fabric canvas not ready'
    );

    const canvasEl = container.querySelector('canvas') as HTMLCanvasElement & {
      __fabricCanvas?: {
        isDrawingMode?: boolean;
        selection?: boolean;
        defaultCursor?: string;
        events?: Map<string, unknown>;
      };
    };
    const canvas = canvasEl.__fabricCanvas;
    if (!canvas) {
      throw new Error('Fabric canvas missing');
    }

    await waitFor(() => Boolean(canvas.events?.has('mouse:down')), 'Canvas handlers not ready');

    const penButton = container.querySelector('button[aria-label="Pen"]') as HTMLButtonElement;
    penButton.click();

    await waitFor(
      () =>
        (
          container.querySelector('button[aria-label="Pen"]') as HTMLButtonElement | null
        )?.className.includes('text-primary') ?? false,
      'Pen tool not active'
    );
    await waitFor(() => canvas.isDrawingMode === true, 'Pen drawing mode not enabled');
    expect(canvas.selection).toBe(false);
    expect(canvas.defaultCursor).toBe('crosshair');

    const panButton = container.querySelector(
      'button[aria-label="Pan (or hold Space)"]'
    ) as HTMLButtonElement;
    panButton.click();

    await waitFor(
      () =>
        (
          container.querySelector(
            'button[aria-label="Pan (or hold Space)"]'
          ) as HTMLButtonElement | null
        )?.className.includes('text-primary') ?? false,
      'Pan tool not active'
    );
    await waitFor(() => canvas.isDrawingMode === false, 'Pan should disable drawing');
    expect(canvas.selection).toBe(false);
    expect(canvas.defaultCursor).toBe('grab');

    const selectButton = container.querySelector(
      'button[aria-label="Select"]'
    ) as HTMLButtonElement;
    selectButton.click();

    await waitFor(
      () =>
        (
          container.querySelector('button[aria-label="Select"]') as HTMLButtonElement | null
        )?.className.includes('text-primary') ?? false,
      'Select tool not active'
    );
    await waitFor(() => canvas.selection === true, 'Select should enable selection');
    expect(canvas.defaultCursor).toBe('default');

    render(null, container);
    container.remove();
  });

  describe('viewport', () => {
    type Vpt = [number, number, number, number, number, number];
    type MockCanvas = {
      viewportTransform: Vpt;
      backgroundImage?: unknown;
      defaultCursor?: string;
      events?: Map<string, unknown>;
      getZoom: () => number;
      getObjects: () => unknown[];
      add: (obj: unknown) => void;
      remove: (obj: unknown) => void;
      toJSON: () => unknown;
      loadFromJSON: (json: unknown) => Promise<void>;
      trigger: (event: string, payload?: unknown) => void;
      lastExport: { options?: Record<string, unknown>; viewportTransform: Vpt } | null;
    };

    let restoreSize: (() => void) | null = null;
    let pendingCleanup: (() => void) | null = null;
    let viewSize = { width: 832, height: 632 };
    let resizeCallback: (() => void) | null = null;
    const originalResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;

    beforeEach(() => {
      // 832 x 632 leaves 800 x 600 inside the fit padding, so the 1600 x 1200 mock
      // screenshot loads at half scale and fits at zoom 1.
      viewSize = { width: 832, height: 632 };
      const proto = window.HTMLElement.prototype;
      const width = Object.getOwnPropertyDescriptor(proto, 'clientWidth');
      const height = Object.getOwnPropertyDescriptor(proto, 'clientHeight');
      Object.defineProperty(proto, 'clientWidth', {
        configurable: true,
        get: () => viewSize.width,
      });
      Object.defineProperty(proto, 'clientHeight', {
        configurable: true,
        get: () => viewSize.height,
      });
      restoreSize = () => {
        if (width) Object.defineProperty(proto, 'clientWidth', width);
        if (height) Object.defineProperty(proto, 'clientHeight', height);
      };
      (globalThis as Record<string, unknown>).ResizeObserver = class {
        constructor(callback: () => void) {
          resizeCallback = callback;
        }
        observe() {}
        disconnect() {}
      };
    });

    afterEach(() => {
      // Runs even when a test fails before its own cleanup, so no canvas leaks into later tests.
      pendingCleanup?.();
      pendingCleanup = null;
      restoreSize?.();
      restoreSize = null;
      resizeCallback = null;
      (globalThis as Record<string, unknown>).ResizeObserver = originalResizeObserver;
    });

    function resizeView(width: number, height: number) {
      viewSize = { width, height };
      resizeCallback?.();
    }

    async function renderCanvas(
      onSave: (image: string, annotations: object) => void = () => {},
      marks?: PageMark[],
      initial?: { objects: unknown[]; sceneScale?: number }
    ) {
      const { AnnotationCanvas } = await import('../../src/annotate/AnnotationCanvas');
      const container = document.createElement('div');
      document.body.appendChild(container);
      render(
        <AnnotationCanvas
          screenshot="data:image/png;base64,stub"
          isMaximized={false}
          onToggleMaximize={() => undefined}
          onSave={onSave}
          onCancel={() => undefined}
          marks={marks}
          initial={initial}
        />,
        container
      );
      await waitFor(
        () => Boolean((globalThis as Record<string, unknown>).__fabricCanvasReady),
        'Fabric canvas not ready'
      );
      const canvasEl = container.querySelector('canvas') as HTMLCanvasElement & {
        __fabricCanvas?: MockCanvas;
      };
      const canvas = canvasEl.__fabricCanvas;
      if (!canvas) throw new Error('Fabric canvas missing');
      await waitFor(() => Boolean(canvas.backgroundImage), 'Screenshot not loaded');
      await waitFor(() => Boolean(canvas.events?.has('mouse:down')), 'Canvas handlers not ready');
      const fitButton = () =>
        container.querySelector('button[aria-label="Fit to screen"]') as HTMLButtonElement;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        render(null, container);
        container.remove();
      };
      pendingCleanup = cleanup;
      return { container, canvas, canvasEl, fitButton, cleanup };
    }

    /** Waits until the tool is active and its Fabric `mouse:down` handler is registered. */
    async function selectTool(container: HTMLElement, canvas: MockCanvas, label: string) {
      const handlers = () => [...((canvas.events?.get('mouse:down') ?? []) as Set<unknown>)];
      const previous = handlers();
      const button = () =>
        container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
      button()!.click();
      await waitFor(
        () =>
          (button()?.className.includes('text-primary') ?? false) &&
          handlers().some((handler) => !previous.includes(handler)),
        `${label} tool not ready`
      );
    }

    function touchDispatcher(target: HTMLElement) {
      return (type: string, points: Array<[number, number]>, targets: Array<EventTarget> = []) => {
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', {
          value: points.map(([clientX, clientY], index) => ({
            clientX,
            clientY,
            target: targets[index] ?? target,
          })),
        });
        target.dispatchEvent(event);
        return event;
      };
    }

    function wheel(
      canvas: MockCanvas,
      init: { deltaY: number; ctrlKey?: boolean; offsetX?: number; offsetY?: number }
    ) {
      canvas.trigger('mouse:wheel', {
        e: {
          deltaX: 0,
          deltaMode: 0,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
          preventDefault: () => undefined,
          ...init,
        },
      });
    }

    it('fits the screenshot, zooms with ctrl + wheel, pans with the wheel and refits', async () => {
      const { canvas, fitButton, cleanup } = await renderCanvas();

      expect(canvas.viewportTransform).toEqual([1, 0, 0, 1, 16, 16]);
      expect(fitButton().textContent).toBe('50%');

      // A mouse notch is capped at a 1.25x step.
      wheel(canvas, { deltaY: -100, ctrlKey: true, offsetX: 416, offsetY: 316 });
      await waitFor(() => fitButton().textContent === '63%', 'Ctrl + wheel did not zoom in');
      const zoomed = [...canvas.viewportTransform];
      expect(zoomed[0]).toBeGreaterThan(1);
      // The scene point under the pointer stays put.
      expect((416 - zoomed[4]) / zoomed[0]).toBeCloseTo(400);

      wheel(canvas, { deltaY: 50 });
      expect(canvas.viewportTransform[0]).toBe(zoomed[0]);
      expect(canvas.viewportTransform[5]).toBeCloseTo(zoomed[5] - 50);

      fitButton().dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await waitFor(() => fitButton().textContent === '50%', 'Fit did not restore the zoom');
      expect(canvas.viewportTransform).toEqual([1, 0, 0, 1, 16, 16]);

      cleanup();
    });

    it('refits on resize while fitted and keeps a user zoom otherwise', async () => {
      const { canvas, cleanup } = await renderCanvas();

      // The fitted screenshot cannot pan, so this wheel changes nothing and the view
      // stays fitted.
      wheel(canvas, { deltaY: 50 });
      resizeView(1032, 632);
      expect(canvas.viewportTransform).toEqual([1, 0, 0, 1, 116, 16]);

      wheel(canvas, { deltaY: -100, ctrlKey: true, offsetX: 516, offsetY: 316 });
      const zoomed = canvas.viewportTransform[0];
      expect(zoomed).toBeCloseTo(1.25);

      resizeView(1232, 832);
      expect(canvas.viewportTransform[0]).toBe(zoomed);
      // The screenshot now fits, so the axis is centered rather than shifted.
      expect(canvas.viewportTransform[4]).toBeCloseTo((1232 - 800 * zoomed) / 2);

      cleanup();
    });

    it('exports the screenshot area at its original resolution while zoomed', async () => {
      const onSave = mock(() => undefined);
      const { container, canvas, cleanup } = await renderCanvas(onSave);

      wheel(canvas, { deltaY: -300, ctrlKey: true, offsetX: 100, offsetY: 100 });
      const zoomedViewport = [...canvas.viewportTransform];

      const doneButton = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'Done'
      );
      doneButton?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

      expect(canvas.lastExport?.options).toMatchObject({
        left: 0,
        top: 0,
        width: 1600,
        height: 1200,
        multiplier: 1,
      });
      expect(canvas.lastExport?.viewportTransform).toEqual([2, 0, 0, 2, 0, 0]);
      expect(canvas.viewportTransform).toEqual(zoomedViewport as Vpt);
      expect(onSave).toHaveBeenCalled();

      cleanup();
    });

    it('shows Live annotation marks as a locked overlay that is not exported', async () => {
      const onSave = mock((_image: string, _annotations: object) => undefined);
      const marks: PageMark[] = [
        { number: 1, rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
        {
          number: 2,
          rect: { x: 0.5, y: 0.5, width: 0.2, height: 0.1 },
          element: { selector: 'button', tag: 'button' },
        },
      ];
      const { container, canvas, cleanup } = await renderCanvas(onSave, marks);
      const layer = () =>
        container.querySelector('[data-annotation-mark-layer]') as HTMLElement | null;
      await waitFor(() => Boolean(layer()?.style.transform), 'Mark overlay not placed');

      // Laid out in screenshot pixels and moved with the view (scene scale 0.5).
      expect(layer()?.style.width).toBe('1600px');
      expect(layer()?.style.height).toBe('1200px');
      expect(layer()?.style.transform).toBe('matrix(0.5, 0, 0, 0.5, 16, 16)');
      expect(layer()?.className).toContain('pointer-events-none');
      expect(
        Array.from(layer()!.querySelectorAll('[data-mark-badge]')).map((badge) => badge.textContent)
      ).toEqual(['1', '2']);
      // It is outside the Fabric canvas: not an object that can be selected, moved or deleted.
      expect(layer()?.closest('.canvas-container')).toBeNull();
      expect(canvas.getObjects()).toHaveLength(0);

      wheel(canvas, { deltaY: -100, ctrlKey: true, offsetX: 416, offsetY: 316 });
      const [a, , , d, e, f] = canvas.viewportTransform;
      expect(layer()?.style.transform).toBe(`matrix(${a * 0.5}, 0, 0, ${d * 0.5}, ${e}, ${f})`);

      const doneButton = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'Done'
      );
      doneButton?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      // The export and the saved JSON hold only what was drawn in the editor.
      expect(onSave).toHaveBeenCalledWith(
        'data:image/png;base64,stub',
        expect.objectContaining({ objects: [] })
      );
      expect(canvas.lastExport).not.toBeNull();

      cleanup();
    });

    it('shows no mark overlay for a screenshot without marks', async () => {
      const { container, cleanup } = await renderCanvas();
      expect(container.querySelector('[data-annotation-mark-layer]')).toBeNull();
      cleanup();
    });

    it('cancels the shape in progress and zooms when a second finger pinches', async () => {
      const { container, canvas, canvasEl, cleanup } = await renderCanvas();

      await selectTool(container, canvas, 'Rectangle');
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });
      expect(canvas.getObjects()).toHaveLength(1);

      const reachedCanvas: string[] = [];
      ['touchstart', 'touchmove', 'touchend'].forEach((type) =>
        canvasEl.addEventListener(type, () => reachedCanvas.push(type))
      );
      const touch = touchDispatcher(canvasEl);

      const start = touch('touchstart', [
        [366, 316],
        [466, 316],
      ]);
      expect(start.defaultPrevented).toBe(true);
      expect(canvas.getObjects()).toHaveLength(0);

      touch('touchmove', [
        [316, 316],
        [516, 316],
      ]);
      expect(canvas.getZoom()).toBeCloseTo(2);

      touch('touchend', []);
      // Fabric never sees the second finger, but the final touchend reaches it so it can
      // release its listeners.
      expect(reachedCanvas).toEqual(['touchend']);
      cleanup();
    });

    it('keeps a pinch anchored when the view resizes between finger moves', async () => {
      const { canvas, canvasEl, cleanup } = await renderCanvas();
      const touch = touchDispatcher(canvasEl);
      touch('touchstart', [
        [300, 300],
        [500, 300],
      ]);
      touch('touchmove', [
        [200, 300],
        [600, 300],
      ]);
      resizeView(1032, 632);
      const afterResize: Vpt = [...canvas.viewportTransform];
      touch('touchmove', [
        [200, 300],
        [600, 300],
      ]);
      expect(canvas.viewportTransform).toEqual(afterResize);
      cleanup();
    });

    it('removes a text box the first finger created when the touch becomes a pinch', async () => {
      const { container, canvas, canvasEl, cleanup } = await renderCanvas();
      const objectsBefore = canvas.getObjects().length;

      await selectTool(container, canvas, 'Text');

      const touch = touchDispatcher(canvasEl);
      touch('touchstart', [[300, 300]]);
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });
      expect(canvas.getObjects()).toHaveLength(objectsBefore + 1);

      const zoom = container.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!;
      touchDispatcher(zoom)(
        'touchstart',
        [
          [300, 300],
          [500, 500],
        ],
        [canvasEl, zoom]
      );
      touch(
        'touchstart',
        [
          [300, 300],
          [500, 500],
          [400, 300],
        ],
        [canvasEl, zoom, canvasEl]
      );
      expect(canvas.getObjects()).toHaveLength(objectsBefore);

      touch('touchend', []);
      cleanup();
    });

    it('keeps a finished annotation when a later pinch starts', async () => {
      const { container, canvas, canvasEl, cleanup } = await renderCanvas();
      const objectsBefore = canvas.getObjects().length;
      await selectTool(container, canvas, 'Text');

      const touch = touchDispatcher(canvasEl);
      touch('touchstart', [[300, 300]]);
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });
      touch('touchend', []);
      expect(canvas.getObjects()).toHaveLength(objectsBefore + 1);

      touch('touchstart', [
        [300, 300],
        [400, 300],
      ]);
      expect(canvas.getObjects()).toHaveLength(objectsBefore + 1);

      touch('touchend', []);
      cleanup();
    });

    it('preserves restored annotations when undo completes before a touch becomes a pinch', async () => {
      const { container, canvas, canvasEl, cleanup } = await renderCanvas();
      await selectTool(container, canvas, 'Text');

      const originalAnnotation = { id: 'original' };
      canvas.add(originalAnnotation);
      canvas.trigger('path:created');

      const undoButton = container.querySelector(
        'button[aria-label="Undo (Ctrl+Z)"]'
      ) as HTMLButtonElement;
      await waitFor(() => undoButton.disabled === false, 'Undo button not enabled');

      let finishRestore!: () => void;
      const restoredAnnotation = { id: 'restored' };
      canvas.loadFromJSON = () =>
        new Promise<void>((resolve) => {
          finishRestore = () => {
            canvas
              .getObjects()
              .slice()
              .forEach((obj) => canvas.remove(obj));
            canvas.add(restoredAnnotation);
            resolve();
          };
        });

      undoButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

      // First finger lands while loadFromJSON is still pending.
      const touch = touchDispatcher(canvasEl);
      touch('touchstart', [[300, 300]]);

      // Undo resolves and replaces the canvas objects with new instances.
      finishRestore();
      await Promise.resolve();
      await Promise.resolve();

      // A text box created during the current touch after restoration should still be canceled.
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });
      expect(canvas.getObjects()).toHaveLength(2);

      // Second finger turns the touch into a pinch.
      touch('touchstart', [
        [300, 300],
        [400, 300],
      ]);
      expect(canvas.getObjects()).toEqual([restoredAnnotation]);

      touch('touchend', []);
      cleanup();
    });

    it('clears a detached in-progress shape when undo resolves mid-drag', async () => {
      const { container, canvas, canvasEl, cleanup } = await renderCanvas();
      await selectTool(container, canvas, 'Rectangle');

      const originalAnnotation = { id: 'original' };
      canvas.add(originalAnnotation);
      canvas.trigger('path:created');

      const undoButton = container.querySelector(
        'button[aria-label="Undo (Ctrl+Z)"]'
      ) as HTMLButtonElement;
      const redoButton = container.querySelector(
        'button[aria-label="Redo (Ctrl+Shift+Z)"]'
      ) as HTMLButtonElement;
      await waitFor(() => undoButton.disabled === false, 'Undo button not enabled');

      let finishRestore!: () => void;
      const restoredAnnotation = { id: 'restored' };
      canvas.loadFromJSON = () =>
        new Promise<void>((resolve) => {
          finishRestore = () => {
            canvas
              .getObjects()
              .slice()
              .forEach((obj) => canvas.remove(obj));
            canvas.add(restoredAnnotation);
            resolve();
          };
        });

      undoButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

      // Start dragging a rectangle before loadFromJSON resolves.
      const touch = touchDispatcher(canvasEl);
      touch('touchstart', [[300, 300]]);
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });
      expect(canvas.getObjects()).toHaveLength(2);

      // Undo resolves and clears the in-progress rectangle.
      finishRestore();
      await waitFor(() => redoButton.disabled === false, 'Redo button not enabled');

      // Finishing the interrupted drag must not commit stale drawing state or clear redo.
      canvas.trigger('mouse:up', { e: {} });
      expect(redoButton.disabled).toBe(false);
      expect(canvas.getObjects()).toEqual([restoredAnnotation]);

      // Turning the touch into a pinch still preserves the restored annotation.
      touch('touchstart', [
        [300, 300],
        [400, 300],
      ]);
      expect(canvas.getObjects()).toEqual([restoredAnnotation]);

      touch('touchend', []);
      cleanup();
    });

    it('ignores a second finger resting outside the canvas or on the zoom controls', async () => {
      const { container, canvas, canvasEl, cleanup } = await renderCanvas();
      const objectsBefore = canvas.getObjects().length;
      await selectTool(container, canvas, 'Text');
      const outside = document.createElement('div');
      document.body.appendChild(outside);
      const zoomButton = container.querySelector(
        'button[aria-label="Zoom in"]'
      ) as HTMLButtonElement;

      const touch = touchDispatcher(canvasEl);
      touch('touchstart', [[300, 300]]);
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });

      const start = touch(
        'touchstart',
        [
          [20, 20],
          [300, 300],
        ],
        [outside, canvasEl]
      );
      expect(start.defaultPrevented).toBe(false);
      expect(canvas.getObjects()).toHaveLength(objectsBefore + 1);

      const onZoom = touch(
        'touchstart',
        [
          [700, 600],
          [300, 300],
        ],
        [zoomButton, canvasEl]
      );
      expect(onZoom.defaultPrevented).toBe(false);
      expect(canvas.getObjects()).toHaveLength(objectsBefore + 1);

      touch('touchend', []);
      outside.remove();
      cleanup();
    });

    it('draws arrows and lines as single objects edited through their endpoints', async () => {
      const { AnnotationArrow, AnnotationLine } = await import('../../src/annotate/line-shapes');
      const { container, canvas, cleanup } = await renderCanvas();
      const undo = () =>
        container.querySelector('button[aria-label="Undo (Ctrl+Z)"]') as HTMLButtonElement;

      for (const [label, Shape] of [
        ['Arrow', AnnotationArrow],
        ['Line', AnnotationLine],
      ] as const) {
        await selectTool(container, canvas, label);
        const before = canvas.getObjects().length;
        canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 20 } });
        canvas.trigger('mouse:move', { e: {}, scenePoint: { x: 110, y: 70 } });
        canvas.trigger('mouse:up', { e: {} });

        const objects = canvas.getObjects();
        expect(objects).toHaveLength(before + 1);
        const shape = objects[objects.length - 1];
        expect(shape).toBeInstanceOf(Shape);
        if (label === 'Line') expect(shape).not.toBeInstanceOf(AnnotationArrow);
        const line = shape as InstanceType<typeof AnnotationLine>;
        expect(line.getEndpoints().map(({ x, y }) => [x, y])).toEqual([
          [10, 20],
          [110, 70],
        ]);
        expect(line.selectable).toBe(true);
        expect(line.hasControls).toBe(true);
        expect(line.hasBorders).toBe(false);
      }
      await waitFor(() => undo().disabled === false, 'Drawing was not saved to history');
      cleanup();
    });

    it('saves moves, resizes and endpoint edits to the undo history', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const undo = container.querySelector(
        'button[aria-label="Undo (Ctrl+Z)"]'
      ) as HTMLButtonElement;
      expect(undo.disabled).toBe(true);

      canvas.trigger('object:modified', { target: {} });
      await waitFor(() => undo.disabled === false, 'Modification was not saved to history');
      cleanup();
    });

    it('loads one history entry at a time and keeps edits made meanwhile out of the history', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const button = (label: string) =>
        container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
      const click = (label: string) =>
        button(label).dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      // The history holds the empty start entry, then one entry per drawing.
      let drawings = 0;
      canvas.toJSON = () => ({ drawings: ++drawings });
      canvas.trigger('path:created');
      canvas.trigger('path:created');
      await waitFor(() => button('Undo (Ctrl+Z)').disabled === false, 'Drawings were not saved');

      const loads: Array<() => void> = [];
      const loaded: unknown[] = [];
      canvas.loadFromJSON = (json: unknown) => {
        loaded.push(json);
        return new Promise<void>((resolve) => loads.push(resolve));
      };
      click('Undo (Ctrl+Z)');
      click('Undo (Ctrl+Z)');
      expect(loads).toHaveLength(1);
      expect(loaded).toEqual([{ drawings: 1 }]);

      // Finishing a move while the canvas still shows the outgoing entry.
      canvas.trigger('object:modified', { target: {} });

      loads[0]();
      await waitFor(() => loads.length === 2, 'The queued undo did not load');
      expect(loaded[1]).toEqual({});
      // The buttons follow the cursor at once, before the load finishes.
      expect(button('Undo (Ctrl+Z)').disabled).toBe(true);
      expect(button('Redo (Ctrl+Shift+Z)').disabled).toBe(false);

      // Redoing twice while the first entry still loads queues only the last request. Both later
      // entries still exist, so the edit made during the first load was not saved.
      click('Redo (Ctrl+Shift+Z)');
      click('Redo (Ctrl+Shift+Z)');
      loads[1]();
      await waitFor(() => loads.length === 3, 'The queued redo did not load');
      loads[2]();
      await waitFor(
        () => button('Redo (Ctrl+Shift+Z)').disabled && !button('Undo (Ctrl+Z)').disabled,
        'Redo did not reach the last entry'
      );
      expect(loaded).toEqual([{ drawings: 1 }, {}, { drawings: 2 }]);
      cleanup();
    });

    it('keeps the screenshot out of the undo history and on the canvas after an undo', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const undo = container.querySelector(
        'button[aria-label="Undo (Ctrl+Z)"]'
      ) as HTMLButtonElement;
      const screenshot = canvas.backgroundImage;
      let drawings = 0;
      canvas.toJSON = () => ({
        backgroundImage: { src: 'data:whole-image' },
        drawings: ++drawings,
      });
      canvas.trigger('path:created');
      canvas.trigger('path:created');
      await waitFor(() => undo.disabled === false, 'Drawings were not saved');

      const loaded: unknown[] = [];
      // Like Fabric, loading an entry without a background clears the one on the canvas.
      canvas.loadFromJSON = (json: unknown) => {
        loaded.push(json);
        canvas.backgroundImage = undefined;
        return Promise.resolve();
      };
      undo.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await waitFor(
        () => loaded.length === 1 && Boolean(canvas.backgroundImage),
        'Undo not loaded'
      );

      expect(loaded).toEqual([{ drawings: 1 }]);
      expect(canvas.backgroundImage).toBe(screenshot);
      cleanup();
    });

    it('selects tools with single keys, but not while a modifier is held', async () => {
      const { container, cleanup } = await renderCanvas();
      const isActive = (label: string) =>
        container
          .querySelector(`button[aria-label="${label}"]`)
          ?.className.includes('text-primary');
      const press = (key: string, init: KeyboardEventInit = {}) =>
        window.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, ...init }));

      press('a');
      await waitFor(() => isActive('Arrow') === true, 'Arrow tool not selected');
      press('n');
      await waitFor(() => isActive('Numbered step') === true, 'Step tool not selected');
      press('r', { ctrlKey: true });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(isActive('Rectangle')).toBe(false);
      cleanup();
    });

    it('numbers step markers in order and saves each to the history', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      await selectTool(container, canvas, 'Numbered step');
      const before = canvas.getObjects().length;
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 20, y: 20 } });
      canvas.trigger('mouse:up', { e: {} });
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 60, y: 20 } });
      canvas.trigger('mouse:up', { e: {} });

      const steps = canvas.getObjects().slice(before) as Array<{ data?: unknown }>;
      expect(steps.map((step) => step.data)).toEqual([
        { type: 'step', number: 1 },
        { type: 'step', number: 2 },
      ]);
      const undo = container.querySelector(
        'button[aria-label="Undo (Ctrl+Z)"]'
      ) as HTMLButtonElement;
      await waitFor(() => undo.disabled === false, 'Step was not saved to history');
      cleanup();
    });

    it('keeps a step marker out of the history when the touch becomes a pinch', async () => {
      const { container, canvas, canvasEl, cleanup } = await renderCanvas();
      await selectTool(container, canvas, 'Numbered step');
      const before = canvas.getObjects().length;
      const undo = container.querySelector(
        'button[aria-label="Undo (Ctrl+Z)"]'
      ) as HTMLButtonElement;
      expect(undo.disabled).toBe(true);

      const touch = touchDispatcher(canvasEl);
      touch('touchstart', [[300, 300]]);
      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 20, y: 20 } });
      expect(canvas.getObjects()).toHaveLength(before + 1);
      touch('touchstart', [
        [300, 300],
        [500, 500],
      ]);
      expect(canvas.getObjects()).toHaveLength(before);
      canvas.trigger('mouse:up', { e: {} });
      touch('touchend', []);

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(undo.disabled).toBe(true);
      cleanup();
    });

    it('keeps Done disabled until earlier drawings are back', async () => {
      let open = () => undefined as void;
      const gate = globalThis as { __fabricEnlivenGate?: Promise<void> };
      gate.__fabricEnlivenGate = new Promise<void>((resolve) => {
        open = resolve;
      });
      try {
        const onSave = mock((_image: string, _annotations: object) => undefined);
        const initial = { objects: [{ type: 'Rect', left: 5, top: 6 }], sceneScale: 0.25 };
        const { container, canvas, cleanup } = await renderCanvas(onSave, undefined, initial);
        const done = Array.from(container.querySelectorAll('button')).find(
          (btn) => btn.textContent?.trim() === 'Done'
        ) as HTMLButtonElement;
        await waitFor(() => done.disabled, 'Done was enabled while drawings loaded');
        done.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        expect(onSave).not.toHaveBeenCalled();

        open();
        await waitFor(() => !done.disabled, 'Done stayed disabled');
        expect(canvas.getObjects()).toHaveLength(1);
        done.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        expect((onSave.mock.calls[0][1] as { objects: unknown[] }).objects).toHaveLength(1);
        cleanup();
      } finally {
        delete gate.__fabricEnlivenGate;
      }
    });

    it('adds earlier drawings back as objects, in the scale they were drawn in', async () => {
      const onSave = mock((_image: string, _annotations: object) => undefined);
      const initial = { objects: [{ type: 'Rect', left: 5, top: 6 }], sceneScale: 0.25 };
      const { container, canvas, cleanup } = await renderCanvas(onSave, undefined, initial);
      await waitFor(() => canvas.getObjects().length === 1, 'Earlier drawings not added');
      expect(canvas.getObjects()[0]).toMatchObject({ left: 5, top: 6 });

      const doneButton = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'Done'
      ) as HTMLButtonElement;
      await waitFor(() => !doneButton.disabled, 'Done stayed disabled');
      doneButton?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      expect(onSave.mock.calls[0][1]).toMatchObject({ sceneScale: 0.25 });
      cleanup();
    });

    it('keeps the current entry and auto-rendering when an undo fails to load', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const button = (label: string) =>
        container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
      canvas.trigger('path:created');
      await waitFor(() => button('Undo (Ctrl+Z)').disabled === false, 'Drawing was not saved');

      const fabricCanvas = canvas as unknown as { renderOnAddRemove: boolean };
      canvas.loadFromJSON = () => {
        // Fabric switches auto-rendering off for the load and only restores it on success.
        fabricCanvas.renderOnAddRemove = false;
        return Promise.reject(new Error('Broken entry'));
      };
      button('Undo (Ctrl+Z)').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

      await waitFor(() => fabricCanvas.renderOnAddRemove, 'Auto-rendering stayed off');
      await waitFor(
        () => !button('Undo (Ctrl+Z)').disabled && button('Redo (Ctrl+Shift+Z)').disabled,
        'The history cursor did not return to the entry on screen'
      );
      cleanup();
    });

    it('saves an edit made during an undo that then fails to load', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const button = (label: string) =>
        container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
      const click = (label: string) =>
        button(label).dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      let edits = 0;
      canvas.toJSON = () => ({ edits: ++edits });
      canvas.trigger('path:created');
      await waitFor(() => !button('Undo (Ctrl+Z)').disabled, 'Drawing was not saved');

      let fail: (error: Error) => void = () => undefined;
      canvas.loadFromJSON = () => new Promise<void>((_resolve, reject) => (fail = reject));
      click('Undo (Ctrl+Z)');
      // The edit stays on screen because the load fails, so it needs its own entry.
      canvas.trigger('object:modified', { target: {} });
      fail(new Error('Broken entry'));
      await waitFor(() => edits === 2, 'The edit was not saved');
      await waitFor(
        () => !button('Undo (Ctrl+Z)').disabled && button('Redo (Ctrl+Shift+Z)').disabled,
        'The history cursor did not settle'
      );

      // Undo now leaves the edit and returns to the drawing, not to the empty start.
      const loaded: unknown[] = [];
      canvas.loadFromJSON = (json: unknown) => {
        loaded.push(json);
        return Promise.resolve();
      };
      click('Undo (Ctrl+Z)');
      expect(loaded).toEqual([{ edits: 1 }]);
      cleanup();
    });

    it('creates text with a contrasting halo in the widget font', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      await selectTool(container, canvas, 'Text');

      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });
      const objects = canvas.getObjects();
      expect(objects[objects.length - 1]).toMatchObject({
        fill: '#ef4444',
        stroke: '#ffffff',
        paintFirst: 'stroke',
        fontWeight: 600,
        fontSize: 20,
      });
      cleanup();
    });

    it('does not start text in the margin around the screenshot', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const objectsBefore = canvas.getObjects().length;
      await selectTool(container, canvas, 'Text');

      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: -5, y: 10 } });
      expect(canvas.getObjects()).toHaveLength(objectsBefore);

      canvas.trigger('mouse:down', { e: {}, scenePoint: { x: 10, y: 10 } });
      expect(canvas.getObjects()).toHaveLength(objectsBefore + 1);
      cleanup();
    });

    it('does not start pan mode when Space is pressed on a focused Zoom in button', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const zoomInButton = container.querySelector(
        'button[aria-label="Zoom in"]'
      ) as HTMLButtonElement;
      expect(zoomInButton.disabled).toBe(false);

      zoomInButton.focus();
      expect(document.activeElement).toBe(zoomInButton);

      const space = new window.KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      zoomInButton.dispatchEvent(space);

      expect(space.defaultPrevented).toBe(false);
      expect(canvas.defaultCursor).toBe('default');
      cleanup();
    });

    it('redoes with Ctrl+Shift+Z, which reports an uppercase key', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const button = (label: string) =>
        container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;

      canvas.trigger('path:created');
      await waitFor(() => !button('Undo (Ctrl+Z)').disabled, 'Undo button not enabled');
      button('Undo (Ctrl+Z)').click();
      await waitFor(() => !button('Redo (Ctrl+Shift+Z)').disabled, 'Redo button not enabled');

      const redo = new window.KeyboardEvent('keydown', {
        key: 'Z',
        ctrlKey: true,
        shiftKey: true,
        cancelable: true,
      });
      window.dispatchEvent(redo);
      expect(redo.defaultPrevented).toBe(true);
      await waitFor(() => button('Redo (Ctrl+Shift+Z)').disabled, 'Ctrl+Shift+Z did not redo');
      expect(button('Undo (Ctrl+Z)').disabled).toBe(false);
      cleanup();
    });

    it('prevents mouse focus on tool buttons so Space starts pan mode', async () => {
      const { container, canvas, cleanup } = await renderCanvas();
      const rectangleButton = container.querySelector(
        'button[aria-label="Rectangle"]'
      ) as HTMLButtonElement;

      const mouseDown = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
      rectangleButton.dispatchEvent(mouseDown);
      expect(mouseDown.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(document.body);

      rectangleButton.click();
      await waitFor(() => canvas.defaultCursor === 'crosshair', 'Rectangle tool not active');

      const space = new window.KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      document.body.dispatchEvent(space);

      expect(space.defaultPrevented).toBe(true);
      expect(canvas.defaultCursor).toBe('grab');
      cleanup();
    });
  });
});
