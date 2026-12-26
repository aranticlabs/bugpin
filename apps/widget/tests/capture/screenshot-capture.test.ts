import { describe, it, expect, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import { resetScrollSupport } from '../../src/capture/scroll-support';

let lastOptions: Record<string, unknown> | undefined;
const toCanvasSpy = mock(async (_element: unknown, options?: Record<string, unknown>) => {
  lastOptions = options;
  return {
    toDataURL: () => 'data:image/png;base64,stub',
  };
});

// Bun keeps module mocks for later test files, so keep the real exports available.
const actualHtmlToImage = await import('html-to-image');
mock.module('html-to-image', () => ({
  ...actualHtmlToImage,
  toCanvas: toCanvasSpy,
}));

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalNavigator = globalThis.navigator;
const originalHTMLElement = globalThis.HTMLElement;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
const originalImage = globalThis.Image;

class FakeStyle {
  background = '';
  minHeight = '';
  minWidth = '';
  display = '';
  visibility = '';

  removeProperty(prop: string) {
    if (prop === 'background') this.background = '';
    if (prop === 'min-height') this.minHeight = '';
    if (prop === 'min-width') this.minWidth = '';
  }
}

class FakeElement {
  tagName: string;
  id?: string;
  style = new FakeStyle();
  scrollWidth = 1200;
  scrollHeight = 900;
  clientWidth = 800;
  clientHeight = 600;
  offsetWidth = 1200;
  offsetHeight = 900;
  private attributes: Map<string, string> = new Map();

  constructor(tagName: string, id?: string) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  querySelectorAll(_selector: string): FakeElement[] {
    return []; // No images by default
  }

  getBoundingClientRect() {
    return { width: 100, height: 100, top: 0, left: 0, right: 100, bottom: 100 };
  }
}

/** How often the capture reads the styles of one element that html-to-image clones. */
function stylesReadByFilter(): number {
  const getComputedStyle = mock(window.getComputedStyle);
  window.getComputedStyle = getComputedStyle;
  (lastOptions?.filter as (node: unknown) => boolean)(new FakeElement('div'));
  return getComputedStyle.mock.calls.length;
}

function setupDom(options?: { selectorElement?: FakeElement | null }) {
  const html = new FakeElement('html');
  html.clientWidth = 800;
  html.clientHeight = 600;
  const body = new FakeElement('body');
  const widget = new FakeElement('div', 'bugpin-widget');
  widget.setAttribute('data-bugpin-exclude', 'true');
  widget.style.visibility = 'visible';
  const selectorElement =
    options && 'selectorElement' in options
      ? options.selectorElement
      : new FakeElement('div', 'target');

  globalThis.HTMLElement = FakeElement as unknown as typeof HTMLElement;

  class FakeCanvas {
    width = 0;
    height = 0;
    getContext() {
      return {
        drawImage: () => undefined,
        clearRect: () => undefined,
        fillRect: () => undefined,
        fillStyle: '',
        scale: () => undefined,
      };
    }
    toDataURL() {
      return 'data:image/png;base64,stub';
    }
  }

  globalThis.document = {
    documentElement: html,
    body,
    querySelector: (selector: string) => (selector === '#target' ? selectorElement : null),
    querySelectorAll: (selector: string) => (selector === '[data-bugpin-exclude]' ? [widget] : []),
    getElementById: (id: string) => (id === 'bugpin-widget' ? widget : null),
    createElement: (tag: string) => (tag === 'canvas' ? new FakeCanvas() : new FakeElement('div')),
    fonts: { ready: Promise.resolve() },
  } as unknown as Document;
  globalThis.window = {
    innerWidth: 800,
    innerHeight: 600,
    scrollX: 0,
    scrollY: 0,
    devicePixelRatio: 2,
    getComputedStyle: () => ({ backgroundColor: 'rgb(1, 2, 3)', background: 'rgb(1, 2, 3)' }),
  } as unknown as typeof globalThis.window;

  return { html, body, widget, selectorElement };
}

beforeEach(() => {
  lastOptions = undefined;
  toCanvasSpy.mockClear();
});

afterEach(() => {
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  globalThis.navigator = originalNavigator;
  globalThis.HTMLElement = originalHTMLElement;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  globalThis.Image = originalImage;
  resetScrollSupport();
});

describe('captureScreenshot', () => {
  for (const state of ['pending', 'decoding', 'load-decoding', 'loaded', 'error'] as const) {
    it(`continues capture and cleans up image listeners when an image is ${state}`, async () => {
      const { html, widget } = setupDom();
      // Track only the image wait timer; timers left by other test files may still fire.
      const imageWaitTimers: unknown[] = [];
      globalThis.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        const id = originalSetTimeout(handler, timeout, ...args);
        if (timeout === 3000) imageWaitTimers.push(id);
        return id;
      }) as unknown as typeof setTimeout;
      const clearTimeoutSpy = mock(originalClearTimeout);
      globalThis.clearTimeout = clearTimeoutSpy as typeof clearTimeout;
      const events = new EventTarget();
      const image = Object.assign(new FakeElement('img'), {
        complete: state === 'decoding',
        loading: 'lazy',
        decode: mock(() =>
          state.includes('decoding') ? new Promise<void>(() => {}) : Promise.resolve()
        ),
        addEventListener: mock((type: string, listener: EventListener) => {
          events.addEventListener(type, listener);
          if (type === 'error' && state !== 'pending') {
            queueMicrotask(() =>
              events.dispatchEvent(new Event(state === 'error' ? 'error' : 'load'))
            );
          }
        }),
        removeEventListener: mock((type: string, listener: EventListener) =>
          events.removeEventListener(type, listener)
        ),
      });
      html.querySelectorAll = (selector: string) => (selector === 'img' ? [image] : []);
      const { captureScreenshot } = await import('../../src/capture/screenshot');

      expect(await captureScreenshot({ method: 'visible' })).toBe('data:image/png;base64,stub');
      expect(widget.style.visibility).toBe('visible');
      expect(image.loading).toBe('lazy');
      expect(imageWaitTimers).toHaveLength(1);
      expect(clearTimeoutSpy.mock.calls.filter(([id]) => id === imageWaitTimers[0])).toHaveLength(
        1
      );
      expect(image.removeEventListener).toHaveBeenCalledWith('load', expect.any(Function));
      expect(image.removeEventListener).toHaveBeenCalledWith('error', expect.any(Function));
      const decodeCalls = image.decode.mock.calls.length;
      events.dispatchEvent(new Event('load'));
      expect(image.decode.mock.calls.length).toBe(decodeCalls);
    });
  }

  describe('waiting for native lazy images', () => {
    // A pending image that loads as soon as the capture starts listening.
    function lazyImage(top = 6000) {
      const events = new EventTarget();
      const rect = { top, bottom: top + 100, left: 0, right: 100, width: 100, height: 100 };
      return Object.assign(new FakeElement('img'), {
        complete: false,
        loading: 'lazy',
        isConnected: true,
        getAttribute: (name: string): string | null =>
          name === 'width' || name === 'height' ? '100' : null,
        getBoundingClientRect: () => rect,
        decode: mock(async () => {}),
        addEventListener: mock((type: string, listener: EventListener) => {
          events.addEventListener(type, listener);
          if (type === 'load') queueMicrotask(() => events.dispatchEvent(new Event('load')));
        }),
        removeEventListener: (type: string, listener: EventListener) =>
          events.removeEventListener(type, listener),
      });
    }

    it('skips only pending, reserved images well below the scrolled viewport or without a box', async () => {
      const { html } = setupDom();
      Object.assign(window, { scrollY: 8000 });
      const below = lazyImage();
      const hidden = Object.assign(lazyImage(), {
        checkVisibility: () => false,
        getClientRects: () => [],
      });
      Object.assign(hidden.getBoundingClientRect(), { top: 0, width: 0, height: 0 });
      const eager = Object.assign(lazyImage(), { loading: 'eager' });
      const loaded = Object.assign(lazyImage(), { complete: true });
      const unsized = Object.assign(lazyImage(), { getAttribute: () => null });
      const resized = lazyImage();
      resized.getBoundingClientRect().height = 50;
      const zero = lazyImage();
      Object.assign(zero.getBoundingClientRect(), { width: 0, height: 0 });
      const unknown = Object.assign(lazyImage(), {
        getBoundingClientRect: () => {
          throw new Error('unavailable');
        },
      });
      const waited = [
        lazyImage(-2000),
        lazyImage(599),
        lazyImage(650),
        lazyImage(NaN),
        eager,
        loaded,
        unsized,
        resized,
        zero,
        unknown,
      ];
      html.querySelectorAll = (selector) => (selector === 'img' ? [below, hidden, ...waited] : []);
      const { captureScreenshot } = await import('../../src/capture/screenshot');

      await captureScreenshot();

      for (const image of [below, hidden]) {
        expect(image.addEventListener).not.toHaveBeenCalled();
        expect(image.decode).not.toHaveBeenCalled();
        expect(image.loading).toBe('lazy');
      }
      for (const image of waited) expect(image.decode).toHaveBeenCalledTimes(1);
    });

    it('keeps waiting for images inside a panned capture, full page or element', async () => {
      const { html, selectorElement } = setupDom();
      const image = lazyImage();
      html.querySelectorAll = (selector) => (selector === 'img' ? [image] : []);
      selectorElement!.querySelectorAll = html.querySelectorAll;
      const { captureScreenshot } = await import('../../src/capture/screenshot');

      await captureScreenshot({ viewportOffset: { x: 0, y: 5900 } });
      await captureScreenshot({ method: 'fullpage' });
      await captureScreenshot({ method: 'element', selector: '#target' });

      expect(image.decode).toHaveBeenCalledTimes(3);
    });

    it('uses the remaining image timeout when a deferred image moves into view', async () => {
      const { html } = setupDom();
      const { captureScreenshot } = await import('../../src/capture/screenshot');
      const first = lazyImage(10);
      const deferred = lazyImage();
      html.querySelectorAll = (selector) => (selector === 'img' ? [first, deferred] : []);
      const now = spyOn(performance, 'now').mockReturnValue(0);
      const timers = spyOn(globalThis, 'setTimeout');
      try {
        first.decode.mockImplementation(async () => {
          now.mockReturnValue(2500);
          deferred.getBoundingClientRect().top = 50;
        });

        await captureScreenshot();

        expect(timers.mock.calls.map(([, timeout]) => timeout)).toEqual([3000, 500]);
      } finally {
        timers.mockRestore();
        now.mockRestore();
      }
    });

    for (const change of ['layout', 'scroll']) {
      it(`rechecks deferred images after a ${change} change during another decode`, async () => {
        const { html } = setupDom();
        const first = lazyImage(10);
        const deferred = lazyImage();
        let alreadyWaiting = false;
        first.decode.mockImplementation(async () => {
          alreadyWaiting = deferred.addEventListener.mock.calls.length > 0;
          if (change === 'layout') deferred.getBoundingClientRect().top = 50;
          else Object.assign(window, { scrollY: 300 });
        });
        html.querySelectorAll = (selector) => (selector === 'img' ? [deferred, first] : []);
        const { captureScreenshot } = await import('../../src/capture/screenshot');

        await captureScreenshot({
          beforeRender: () => expect(deferred.decode).toHaveBeenCalledTimes(1),
        });
        expect(alreadyWaiting).toBe(false);
        expect(first.decode).toHaveBeenCalledTimes(1);
      });
    }
  });

  it('uses Screen Capture API when enabled', async () => {
    let trackStopped = false;
    const track = {
      stop: () => {
        trackStopped = true;
      },
    };
    const stream = { getTracks: () => [track] };

    const video = {
      videoWidth: 640,
      videoHeight: 480,
      set onloadedmetadata(handler: () => void) {
        queueMicrotask(handler);
      },
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => undefined }),
      toDataURL: () => 'data:image/png;base64,screen',
    };

    globalThis.document = {
      createElement: (tag: string) => (tag === 'video' ? video : canvas),
    } as unknown as Document;
    globalThis.navigator = {
      mediaDevices: {
        getDisplayMedia: async () => stream,
      },
    } as unknown as Navigator;
    globalThis.setTimeout = ((handler: () => void, ms = 0) => {
      if (ms <= 100) handler();
      return 0 as unknown as number;
    }) as typeof setTimeout;

    const { captureScreenshot } = await import('../../src/capture/screenshot');
    const result = await captureScreenshot({ method: 'visible', useScreenCaptureAPI: true });

    expect(result).toBe('data:image/png;base64,screen');
    expect(trackStopped).toBe(true);
  });

  it('downscales Screen Capture API frames when pixelRatioOverride is set', async () => {
    const track = { stop: mock() };
    const stream = { getTracks: () => [track] };
    const video = {
      videoWidth: 1600,
      videoHeight: 1200,
      set onloadedmetadata(handler: () => void) {
        queueMicrotask(handler);
      },
    };
    const drawImage = mock();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toDataURL: () => 'data:image/png;base64,scaled',
    };

    globalThis.window = { devicePixelRatio: 2 } as unknown as Window & typeof globalThis;
    globalThis.document = {
      createElement: (tag: string) => (tag === 'video' ? video : canvas),
    } as unknown as Document;
    globalThis.navigator = {
      mediaDevices: {
        getDisplayMedia: async () => stream,
      },
    } as unknown as Navigator;
    globalThis.setTimeout = ((handler: () => void, ms = 0) => {
      if (ms <= 100) handler();
      return 0 as unknown as number;
    }) as typeof setTimeout;

    const { captureScreenshot } = await import('../../src/capture/screenshot');
    const result = await captureScreenshot({
      method: 'visible',
      useScreenCaptureAPI: true,
      pixelRatioOverride: 1,
    });

    expect(result).toBe('data:image/png;base64,scaled');
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(600);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 800, 600);
  });

  it('runs beforeRender once images have loaded and before the page is rendered', async () => {
    const { html } = setupDom();
    const events = new EventTarget();
    const image = Object.assign(new FakeElement('img'), {
      complete: false,
      decode: () => Promise.resolve(),
      addEventListener: (type: string, listener: EventListener) =>
        events.addEventListener(type, listener),
      removeEventListener: (type: string, listener: EventListener) =>
        events.removeEventListener(type, listener),
    });
    html.querySelectorAll = (selector: string) => (selector === 'img' ? [image] : []);
    const order: string[] = [];
    toCanvasSpy.mockImplementationOnce(async (_element, options) => {
      order.push('render');
      lastOptions = options;
      return { toDataURL: () => 'data:image/png;base64,stub' };
    });
    const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

    const pending = captureScreenshotWithArea({
      method: 'visible',
      beforeRender: () => order.push('beforeRender'),
    });
    await new Promise((resolve) => originalSetTimeout(resolve, 0));
    order.push('image loaded');
    events.dispatchEvent(new Event('load'));
    await pending;

    expect(order).toEqual(['image loaded', 'beforeRender', 'render']);
  });

  it('runs beforeRender after the scroll-support probe that renders the page', async () => {
    setupDom();
    resetScrollSupport();
    // The probe decodes an image of its own; a failed probe is not kept, so rendering probes again.
    const probes = { started: 0, done: 0 };
    globalThis.Image = class {
      src = '';
      decode() {
        probes.started += 1;
        return new Promise<void>((resolve) =>
          originalSetTimeout(() => {
            probes.done += 1;
            resolve();
          }, 5)
        );
      }
    } as unknown as typeof Image;
    let atMeasure = { started: 0, done: 0 };
    const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

    await captureScreenshotWithArea({
      method: 'visible',
      beforeRender: () => (atMeasure = { ...probes }),
    });

    expect(probes.started).toBe(2);
    expect(atMeasure).toEqual(probes);
  });

  it('grabs the frame from an open screen capture session without a new picker', async () => {
    let pickerOpened = false;
    globalThis.navigator = {
      mediaDevices: {
        getDisplayMedia: async () => {
          pickerOpened = true;
          throw new Error('unexpected');
        },
      },
    } as unknown as Navigator;
    const session = { grabFrame: async () => 'data:image/png;base64,session', stop: mock() };

    const { captureScreenshot } = await import('../../src/capture/screenshot');
    const result = await captureScreenshot({
      useScreenCaptureAPI: true,
      screenCaptureSession: session,
    });

    expect(result).toBe('data:image/png;base64,session');
    expect(pickerOpened).toBe(false);
    expect(session.stop).not.toHaveBeenCalled();
  });

  it('falls back to DOM capture when sharing was stopped before the frame grab', async () => {
    const track = { readyState: 'live', stop: () => undefined };
    const stream = { getTracks: () => [track] };
    const video = {
      videoWidth: 640,
      videoHeight: 480,
      set onloadedmetadata(handler: () => void) {
        queueMicrotask(handler);
      },
    };
    setupDom();
    const fakeDocument = globalThis.document as unknown as Record<string, unknown>;
    const createElement = fakeDocument.createElement as (tag: string) => unknown;
    fakeDocument.createElement = (tag: string) => (tag === 'video' ? video : createElement(tag));
    globalThis.navigator = {
      mediaDevices: { getDisplayMedia: async () => stream },
    } as unknown as Navigator;
    globalThis.setTimeout = ((handler: () => void, ms = 0) => {
      if (ms <= 100) handler();
      return 0 as unknown as number;
    }) as typeof setTimeout;

    const { captureScreenshot, openScreenCaptureSession } =
      await import('../../src/capture/screenshot');
    const session = await openScreenCaptureSession();
    track.readyState = 'ended';

    await expect(session.grabFrame()).rejects.toThrow('Screen sharing was stopped');
    const result = await captureScreenshot({
      useScreenCaptureAPI: true,
      screenCaptureSession: session,
    });
    expect(result).toBe('data:image/png;base64,stub');
    expect(toCanvasSpy).toHaveBeenCalled();
  });

  it('falls back to DOM capture when the shared tab has no decoded frame yet', async () => {
    const track = { readyState: 'live', stop: () => undefined };
    const stream = { getTracks: () => [track] };
    const video = {
      readyState: 1,
      videoWidth: 640,
      videoHeight: 480,
      set onloadedmetadata(handler: () => void) {
        queueMicrotask(handler);
      },
    };
    setupDom();
    const fakeDocument = globalThis.document as unknown as Record<string, unknown>;
    const createElement = fakeDocument.createElement as (tag: string) => unknown;
    fakeDocument.createElement = (tag: string) => (tag === 'video' ? video : createElement(tag));
    globalThis.navigator = {
      mediaDevices: { getDisplayMedia: async () => stream },
    } as unknown as Navigator;
    globalThis.setTimeout = ((handler: () => void, ms = 0) => {
      if (ms <= 100) handler();
      return 0 as unknown as number;
    }) as typeof setTimeout;

    const { captureScreenshot, openScreenCaptureSession } =
      await import('../../src/capture/screenshot');
    const session = await openScreenCaptureSession();

    await expect(session.grabFrame()).rejects.toThrow('Screen sharing has no frame yet');
    const result = await captureScreenshot({
      useScreenCaptureAPI: true,
      screenCaptureSession: session,
    });
    expect(result).toBe('data:image/png;base64,stub');
    expect(toCanvasSpy).toHaveBeenCalled();
  });

  for (const failure of ['error', 'ended', 'timeout'] as const) {
    it(`stops sharing and rejects when the shared video ${failure === 'timeout' ? 'never loads' : `fires ${failure}`}`, async () => {
      const stop = mock();
      const track: { stop: () => void; onended?: () => void } = { stop };
      const stream = { getTracks: () => [track] };
      const video: { onerror?: () => void } = {};
      let expire: (() => void) | undefined;
      globalThis.document = {
        createElement: () => video,
      } as unknown as Document;
      globalThis.navigator = {
        mediaDevices: { getDisplayMedia: async () => stream },
      } as unknown as Navigator;
      globalThis.setTimeout = ((handler: () => void) => {
        expire = handler;
        return 0 as unknown as number;
      }) as typeof setTimeout;

      const { openScreenCaptureSession } = await import('../../src/capture/screenshot');
      const opening = openScreenCaptureSession();
      await Promise.resolve();
      await Promise.resolve();
      if (failure === 'error') video.onerror?.();
      else if (failure === 'ended') track.onended?.();
      else expire?.();

      await expect(opening).rejects.toThrow('Screen sharing could not start');
      expect(stop).toHaveBeenCalledTimes(1);
    });
  }

  it('captures visible viewport and restores visibility', async () => {
    const { html, widget } = setupDom();
    const { captureScreenshot } = await import('../../src/capture/screenshot');

    const result = await captureScreenshot({ method: 'visible' });

    expect(result).toBe('data:image/png;base64,stub');
    expect(toCanvasSpy).toHaveBeenCalled();
    // Widget visibility should be restored
    expect(widget.style.visibility).toBe('visible');
    // Should capture documentElement (true document root including fixed elements)
    expect(toCanvasSpy).toHaveBeenCalledWith(html, expect.any(Object));
    expect(lastOptions?.width).toBe(800);
    expect(lastOptions?.height).toBe(600);

    const filter = lastOptions?.filter as (node: unknown) => boolean;
    const scriptNode = new FakeElement('script');
    expect(filter(scriptNode)).toBe(false);
    // Widget should be excluded via data-bugpin-exclude attribute
    expect(filter(widget)).toBe(false);
  });

  it('reports the viewport as the captured area of a visible capture', async () => {
    setupDom();
    const { captureScreenshot, captureScreenshotWithArea } =
      await import('../../src/capture/screenshot');

    expect(await captureScreenshotWithArea({ method: 'visible' })).toEqual({
      dataUrl: 'data:image/png;base64,stub',
      area: { left: 0, top: 0, width: 800, height: 600 },
      windowScroll: { x: 0, y: 0 },
      shift: { x: 0, y: 0 },
      pixelRatio: 2,
    });
    // Existing callers still receive only the data URL.
    expect(await captureScreenshot({ method: 'visible' })).toBe('data:image/png;base64,stub');
  });

  it('shifts the area by a window scroll during the asset waits', async () => {
    setupDom();
    const view = window as unknown as { scrollX: number; scrollY: number };
    view.scrollY = 100;
    // Scroll anchoring moves the window from 100 to 160 while a font loads.
    const fakeDocument = globalThis.document as unknown as { fonts: object };
    fakeDocument.fonts = {
      get ready() {
        view.scrollY = 160;
        return Promise.resolve();
      },
    };
    let measuredScroll = 0;
    const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

    const result = await captureScreenshotWithArea({
      method: 'visible',
      beforeRender: () => (measuredScroll = view.scrollY),
    });

    expect(measuredScroll).toBe(160);
    // The image shows the page at 100: what is measured at y lies at y + 60 in the image.
    expect(result.area).toEqual({ left: 0, top: -60, width: 800, height: 600 });
    expect(result.windowScroll).toEqual({ x: 0, y: 100 });
    expect(result.shift).toEqual({ x: 0, y: -60 });
  });

  it('starts a visible capture at the viewport offset and keeps the window scroll', async () => {
    setupDom();
    (window as unknown as { scrollY: number }).scrollY = 100;
    const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

    const result = await captureScreenshotWithArea({
      method: 'visible',
      viewportOffset: { x: 300, y: 50 },
    });

    expect(result.area).toEqual({ left: 300, top: 50, width: 800, height: 600 });
    expect(result.windowScroll).toEqual({ x: 0, y: 100 });
    expect(result.shift).toEqual({ x: 0, y: 0 });
  });

  it('keeps a negative viewport offset inside the page origin without scroll support', async () => {
    setupDom();
    globalThis.Image = class {
      decode = async () => {
        throw new Error('unsupported');
      };
    } as unknown as typeof Image;
    resetScrollSupport();
    const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

    // The crop cannot reach left of the render's origin, so only the vertical offset applies.
    const result = await captureScreenshotWithArea({
      method: 'visible',
      viewportOffset: { x: -459, y: 50 },
    });

    expect(result.area).toEqual({ left: 0, top: 50, width: 800, height: 600 });
    expect([lastOptions?.width, lastOptions?.height]).toEqual([800, 650]);
  });

  it('reports a full-page area and shift for a window scroll during the asset waits', async () => {
    setupDom();
    const view = window as unknown as { scrollY: number };
    view.scrollY = 100;
    const fakeDocument = globalThis.document as unknown as { fonts: object };
    fakeDocument.fonts = {
      get ready() {
        view.scrollY = 160;
        return Promise.resolve();
      },
    };
    const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

    const result = await captureScreenshotWithArea({ method: 'fullpage' });

    expect(result.area.top).toBe(-160);
    expect(result.shift).toEqual({ x: 0, y: -60 });
  });

  it('renders only the viewport when the browser can show scroll positions', async () => {
    setupDom();
    Object.assign(globalThis.window, { scrollX: 40, scrollY: 300 });
    const fakeDocument = globalThis.document as unknown as Record<string, unknown>;
    const createElement = fakeDocument.createElement as (tag: string) => object;
    // The probe reads a black pixel when scrolling works.
    fakeDocument.createElement = (tag: string) =>
      Object.assign(createElement(tag), {
        getContext: () => ({
          drawImage: () => undefined,
          getImageData: () => ({ data: [0, 0, 0, 255] }),
        }),
      });
    globalThis.Image = class {
      src = '';
      decode = async () => {};
    } as unknown as typeof Image;
    resetScrollSupport();
    const { captureScreenshot } = await import('../../src/capture/screenshot');

    await captureScreenshot({ method: 'visible' });

    expect([lastOptions?.width, lastOptions?.height]).toEqual([800, 600]);
    // Both the scrollbars and the scroll positions measure the elements being cloned.
    expect(stylesReadByFilter()).toBe(2);
  });

  it('renders from the page origin and crops without scroll support', async () => {
    setupDom();
    Object.assign(globalThis.window, { scrollX: 40, scrollY: 300 });
    globalThis.Image = class {
      decode = async () => {
        throw new Error('unsupported');
      };
    } as unknown as typeof Image;
    resetScrollSupport();
    const { captureScreenshot } = await import('../../src/capture/screenshot');

    await captureScreenshot({ method: 'visible' });

    expect([lastOptions?.width, lastOptions?.height]).toEqual([840, 900]);
    // Scroll positions are not measured, so the clone stays unscrolled.
    expect(stylesReadByFilter()).toBe(1);
  });

  describe('scrolled area of an unscrolled window', () => {
    /** An element scrolled 120px down inside the page, with the browser's probe result. */
    function setupScrolledArea(supported: boolean) {
      const { html } = setupDom();
      const area = Object.assign(new FakeElement('div'), {
        scrollTop: 120,
        scrollLeft: 0,
        clientWidth: 400,
        clientHeight: 300,
      });
      const fakeDocument = globalThis.document as unknown as Record<string, unknown>;
      const querySelectorAll = fakeDocument.querySelectorAll as (selector: string) => unknown[];
      fakeDocument.querySelectorAll = (selector: string) =>
        selector === '*' ? [area] : querySelectorAll(selector);
      const createElement = fakeDocument.createElement as (tag: string) => object;
      const drawn: number[][] = [];
      fakeDocument.createElement = (tag: string) =>
        Object.assign(createElement(tag), {
          getContext: () => ({
            fillRect: () => undefined,
            drawImage: (_image: unknown, ...rectangles: number[]) => drawn.push(rectangles),
            // The probe reads a black pixel when scrolling works.
            getImageData: () => ({ data: supported ? [0, 0, 0, 255] : [255, 255, 255, 255] }),
          }),
        });
      const getComputedStyle = window.getComputedStyle;
      window.getComputedStyle = ((element: Element) =>
        (element as unknown) === area
          ? { overflowX: 'visible', overflowY: 'auto' }
          : getComputedStyle(element)) as typeof window.getComputedStyle;
      globalThis.Image = class {
        src = '';
        decode = async () => {};
      } as unknown as typeof Image;
      resetScrollSupport();
      return { html, area, drawn };
    }

    it('captures the area by itself without scroll support', async () => {
      const { area, drawn } = setupScrolledArea(false);
      const { captureScreenshot } = await import('../../src/capture/screenshot');

      await captureScreenshot({ method: 'visible' });

      expect(toCanvasSpy.mock.calls[0]?.[0]).toBe(area);
      // Rendered from the area's origin down to the end of its visible rows.
      expect([lastOptions?.width, lastOptions?.height]).toEqual([400, 420]);
      // Cropped to the visible rows, in device pixels.
      expect(drawn[drawn.length - 1]?.slice(0, 4)).toEqual([0, 240, 800, 600]);
    });

    it('captures the area by itself for a moved visual viewport of an unscrolled window', async () => {
      const { area } = setupScrolledArea(false);
      area.getBoundingClientRect = () => ({
        width: 404,
        height: 304,
        top: 80,
        left: 50,
        right: 454,
        bottom: 384,
      });
      const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

      const result = await captureScreenshotWithArea({
        method: 'visible',
        viewportOffset: { x: 300, y: 50 },
      });

      expect(toCanvasSpy.mock.calls[0]?.[0]).toBe(area);
      expect(result.area).toEqual({ left: 50, top: 80, width: 400, height: 300 });
    });

    it('reports the area it captured, so marks can be placed on its image', async () => {
      const { area } = setupScrolledArea(false);
      area.getBoundingClientRect = () => ({
        width: 404,
        height: 304,
        top: 80,
        left: 50,
        right: 454,
        bottom: 384,
      });
      const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

      const result = await captureScreenshotWithArea({ method: 'visible' });

      expect(result).toEqual({
        dataUrl: 'data:image/png;base64,stub',
        area: { left: 50, top: 80, width: 400, height: 300 },
        windowScroll: { x: 0, y: 0 },
        shift: { x: 0, y: 0 },
        // The ratio the container was rendered at, which retries reduce from.
        pixelRatio: 2,
      });
    });

    it('shifts the area by a scroll of the area during the asset waits', async () => {
      const { area, drawn } = setupScrolledArea(false);
      area.getBoundingClientRect = () => ({
        width: 404,
        height: 304,
        top: 80,
        left: 50,
        right: 454,
        bottom: 384,
      });
      // The area scrolls from 120 to 180 while a font loads.
      const fakeDocument = globalThis.document as unknown as { fonts: object };
      fakeDocument.fonts = {
        get ready() {
          area.scrollTop = 180;
          return Promise.resolve();
        },
      };
      const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

      const result = await captureScreenshotWithArea({ method: 'visible' });

      // The image still shows the area at 120, which is 60px above where the live page is now.
      expect(drawn[drawn.length - 1]?.slice(0, 4)).toEqual([0, 240, 800, 600]);
      expect(result.area).toEqual({ left: 50, top: 20, width: 400, height: 300 });
      expect(result.shift).toEqual({ x: 0, y: -60 });
    });

    it('reads the area where it is when rendering, after the asset waits', async () => {
      const { area } = setupScrolledArea(false);
      let top = 80;
      area.getBoundingClientRect = () => ({
        width: 404,
        height: 304,
        top,
        left: 50,
        right: 454,
        bottom: top + 304,
      });
      // A font that loads during the wait moves the area down by 40px.
      const fakeDocument = globalThis.document as unknown as { fonts: object };
      fakeDocument.fonts = {
        get ready() {
          top = 120;
          return Promise.resolve();
        },
      };
      let measuredTop = 0;
      const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

      const result = await captureScreenshotWithArea({
        method: 'visible',
        beforeRender: () => (measuredTop = top),
      });

      expect(measuredTop).toBe(120);
      expect(result.area).toEqual({ left: 50, top: 120, width: 400, height: 300 });
    });

    it('captures the whole viewport with scroll support', async () => {
      const { html } = setupScrolledArea(true);
      const { captureScreenshot } = await import('../../src/capture/screenshot');

      await captureScreenshot({ method: 'visible' });

      expect(toCanvasSpy.mock.calls[0]?.[0]).toBe(html);
      expect([lastOptions?.width, lastOptions?.height]).toEqual([800, 600]);
    });

    it('captures the page when the window is scrolled', async () => {
      const { html } = setupScrolledArea(false);
      Object.assign(globalThis.window, { scrollY: 50 });
      const { captureScreenshot } = await import('../../src/capture/screenshot');

      await captureScreenshot({ method: 'visible' });

      expect(toCanvasSpy.mock.calls[0]?.[0]).toBe(html);
    });

    it('captures the page when the body is what scrolls', async () => {
      const { html, area } = setupScrolledArea(false);
      const fakeDocument = globalThis.document as unknown as Record<string, unknown>;
      const body = Object.assign(fakeDocument.body as FakeElement, { scrollTop: 300 });
      fakeDocument.querySelectorAll = (selector: string) => (selector === '*' ? [body, area] : []);
      const getComputedStyle = window.getComputedStyle;
      window.getComputedStyle = ((element: Element) =>
        (element as unknown) === body
          ? { overflowX: 'visible', overflowY: 'auto' }
          : getComputedStyle(element)) as typeof window.getComputedStyle;
      const { captureScreenshot } = await import('../../src/capture/screenshot');

      await captureScreenshot({ method: 'visible' });

      expect(toCanvasSpy.mock.calls[0]?.[0]).toBe(html);
    });
  });

  it('reads the viewport size from the body in quirks mode', async () => {
    const { body } = setupDom();
    Object.assign(globalThis.document, { compatMode: 'BackCompat' });
    body.clientWidth = 640;
    body.clientHeight = 480;
    const { captureScreenshot } = await import('../../src/capture/screenshot');

    await captureScreenshot({ method: 'visible' });

    expect([lastOptions?.width, lastOptions?.height]).toEqual([640, 480]);
  });

  it('captures a specific element when selector matches', async () => {
    const selectorElement = new FakeElement('div', 'target');
    setupDom({ selectorElement });
    const { captureScreenshot } = await import('../../src/capture/screenshot');

    await captureScreenshot({ method: 'element', selector: '#target' });
    expect(toCanvasSpy).toHaveBeenCalledWith(selectorElement, expect.any(Object));
  });

  it('reports where the element is when it renders, after the scroll-support probe', async () => {
    const selectorElement = new FakeElement('div', 'target');
    setupDom({ selectorElement });
    let top = 100;
    selectorElement.getBoundingClientRect = () =>
      ({ left: 10, top, width: 200, height: 50, right: 210, bottom: top + 50 }) as DOMRect;
    resetScrollSupport();
    // The page scrolls while the probe decodes its image, moving the element up by 30px.
    globalThis.Image = class {
      src = '';
      decode() {
        top = 70;
        return Promise.resolve();
      }
    } as unknown as typeof Image;
    const { captureScreenshotWithArea } = await import('../../src/capture/screenshot');

    const result = await captureScreenshotWithArea({ method: 'element', selector: '#target' });

    expect(result.area).toEqual({ left: 10, top: 70, width: 200, height: 50 });
    expect(result.shift).toEqual({ x: 0, y: -30 });
  });

  it('throws for missing or invalid element selector', async () => {
    setupDom({ selectorElement: null });
    const { captureScreenshot } = await import('../../src/capture/screenshot');

    await expect(captureScreenshot({ method: 'element' })).rejects.toThrow('Selector required');
    await expect(captureScreenshot({ method: 'element', selector: '#missing' })).rejects.toThrow(
      'Element not found: #missing'
    );
  });
});
