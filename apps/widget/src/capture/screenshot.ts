import { toCanvas } from 'html-to-image';
import { getViewportElement, type Box } from '../lib/page-geometry';
import { withCaptureClone } from './capture-clone';
import { prepareClone } from './clone-preparation';
import { copiedStyleProperties, recordCustomProperties } from './clone-styles';
import { recordFrames } from './frames';
import { MAX_PIXEL_RATIO } from './pixel-ratio';
import { recordScrollPositions, type ScrollState } from './scroll-positions';
import { canRenderScrollPositions } from './scroll-support';
import { isScrollOverflow, recordScrollbars } from './scrollbars';

type ToCanvasOptions = NonNullable<Parameters<typeof toCanvas>[1]>;

export type CaptureMethod = 'visible' | 'fullpage' | 'element';

export interface CaptureOptions {
  method?: CaptureMethod;
  selector?: string;
  useScreenCaptureAPI?: boolean;
  cacheBust?: boolean;
  // When set, overrides the device pixel ratio used for capture. Lets callers
  // trade resolution for a smaller output, e.g. to fit a server size budget.
  // Still clamped to safe canvas/pixel limits.
  pixelRatioOverride?: number;
  // An already shared tab stream to grab the frame from instead of opening a
  // new picker. The caller stays responsible for stopping it.
  screenCaptureSession?: ScreenCaptureSession | null;
  // Runs after the capture's last wait, right before the page is cloned or the frame is
  // grabbed. A caller that measures the page here measures the layout the image shows.
  beforeRender?: () => void;
  // Moves a visible capture this far from the window's scroll position, in viewport CSS pixels,
  // such as to the visual viewport of a panned phone screen. `area` starts at this offset.
  viewportOffset?: { x: number; y: number };
}

// Guardrails to prevent crashes
const IMAGE_WAIT_TIMEOUT_MS = 3000;
const MAX_CANVAS_DIMENSION = 16384;
const MAX_TOTAL_PIXELS = 40_000_000;
// HTMLMediaElement.HAVE_CURRENT_DATA
const HAVE_CURRENT_DATA = 2;
const METADATA_TIMEOUT_MS = 10_000;

// Data attribute used to exclude elements from capture
const EXCLUDE_ATTRIBUTE = 'data-bugpin-exclude';

/**
 * Wait for fonts to be ready
 */
async function waitForFonts(): Promise<void> {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }
}

// A native lazy image may never start loading. Only skip it when the browser
// confirms it has no box, or its reserved box is safely below the capture.
// Images above the crop can move the content we are about to capture.
function canSkipImageWait(img: HTMLImageElement, waitThroughY: number): boolean {
  if (img.complete || img.loading !== 'lazy') return false;
  try {
    const { top, width, height } = img.getBoundingClientRect();
    if (width === 0 && height === 0) {
      return img.isConnected && img.checkVisibility?.() === false && !img.getClientRects().length;
    }
    return (
      Number.isFinite(top) &&
      top > waitThroughY &&
      width > 0 &&
      height > 0 &&
      width === Number(img.getAttribute('width')) &&
      height === Number(img.getAttribute('height'))
    );
  } catch {
    // Unavailable geometry is not evidence that an image is offscreen.
    return false;
  }
}

function waitForImage(img: HTMLImageElement, timeout: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      img.removeEventListener('load', onLoad);
      img.removeEventListener('error', finish);
      resolve();
    };
    const onLoad = async () => {
      try {
        await img.decode?.();
      } catch {
        // Failed images must not block capture.
      } finally {
        finish();
      }
    };
    const timer = setTimeout(finish, timeout);
    if (img.complete) {
      void onLoad();
    } else {
      img.addEventListener('load', onLoad, { once: true });
      img.addEventListener('error', finish, { once: true });
    }
  });
}

/** Recheck skipped images after other loads can move or reveal them, within the same timeout. */
async function waitForImages(
  element: HTMLElement,
  viewport?: { scrollY: number; waitThroughY: number }
): Promise<void> {
  let images: NodeListOf<HTMLImageElement> | HTMLImageElement[] = element.querySelectorAll('img');
  if (!images.length) return;
  const deadline = performance.now() + IMAGE_WAIT_TIMEOUT_MS;
  let timeout = IMAGE_WAIT_TIMEOUT_MS;

  while (timeout > 0) {
    const deferred: HTMLImageElement[] = [];
    const promises: Promise<void>[] = [];
    // The capture keeps the original scroll position. If the window has moved,
    // a live bounding rect alone can no longer tell us what the clone will show.
    const stable = viewport && viewport.scrollY === (window.scrollY || window.pageYOffset || 0);
    for (const img of images) {
      if (stable && canSkipImageWait(img, viewport.waitThroughY)) {
        deferred.push(img);
      } else {
        promises.push(waitForImage(img, timeout));
      }
    }
    if (!promises.length) return;
    await Promise.all(promises);
    if (!deferred.length) return;
    images = deferred;
    timeout = deadline - performance.now();
  }
}

/**
 * Calculate safe pixel ratio that won't exceed limits
 * Throws if dimensions exceed limits even at DPR 1
 * @param width - Width in CSS pixels (will be rounded up)
 * @param height - Height in CSS pixels (will be rounded up)
 * @param mode - Capture mode for context-specific error messages
 */
function getSafePixelRatio(
  width: number,
  height: number,
  mode: CaptureMethod = 'visible',
  override?: number
): number {
  // Round up to handle float dimensions from getBoundingClientRect
  const w = Math.ceil(width);
  const h = Math.ceil(height);

  // First check if dimensions are impossible even at DPR 1
  if (w > MAX_CANVAS_DIMENSION || h > MAX_CANVAS_DIMENSION) {
    if (mode === 'fullpage') {
      throw new Error(
        `Full page dimensions (${w}x${h}) exceed maximum canvas size (${MAX_CANVAS_DIMENSION}px). ` +
          `This page is too large for full page capture. Use visible viewport mode instead.`
      );
    }
    throw new Error(
      `Screenshot dimensions (${w}x${h}) exceed maximum canvas size (${MAX_CANVAS_DIMENSION}px). ` +
        `Try capturing a smaller element or use visible viewport mode.`
    );
  }

  if (w * h > MAX_TOTAL_PIXELS) {
    if (mode === 'fullpage') {
      throw new Error(
        `Full page total pixels (${w * h}) exceed maximum (${MAX_TOTAL_PIXELS}). ` +
          `This page is too large for full page capture. Use visible viewport mode instead.`
      );
    }
    throw new Error(
      `Screenshot total pixels (${w * h}) exceed maximum (${MAX_TOTAL_PIXELS}). ` +
        `Try capturing a smaller element or use visible viewport mode.`
    );
  }

  const baseDpr =
    typeof override === 'number' && override > 0 ? override : window.devicePixelRatio || 1;
  let dpr = Math.min(baseDpr, MAX_PIXEL_RATIO);

  // Check if output would exceed limits and reduce DPR if needed
  let outputWidth = w * dpr;
  let outputHeight = h * dpr;
  let totalPixels = outputWidth * outputHeight;

  while (
    dpr > 1 &&
    (outputWidth > MAX_CANVAS_DIMENSION ||
      outputHeight > MAX_CANVAS_DIMENSION ||
      totalPixels > MAX_TOTAL_PIXELS)
  ) {
    dpr -= 0.5;
    outputWidth = w * dpr;
    outputHeight = h * dpr;
    totalPixels = outputWidth * outputHeight;
  }

  return Math.max(1, dpr);
}

/**
 * Filter function to exclude BugPin elements from capture
 * Excludes: SCRIPT tags, elements with data-bugpin-exclude attribute
 */
function shouldIncludeNode(node: Node): boolean {
  if (node instanceof HTMLElement) {
    // Exclude script tags
    if (node.tagName === 'SCRIPT') {
      return false;
    }
    // Exclude any element marked with the exclude attribute
    if (node.hasAttribute(EXCLUDE_ATTRIBUTE)) {
      return false;
    }
  }
  return true;
}

/**
 * Render `element` with html-to-image. BugPin's clone is prepared right before
 * serialization: its scrollbars and scroll positions match the live page and its
 * attribute names are valid XML. `viewport` is the window's scroll position when
 * the image shows only the viewport. `beforeRender` runs after the last wait, right
 * before the page is recorded and cloned.
 */
async function renderToCanvas(
  element: HTMLElement,
  options: ToCanvasOptions,
  viewport: ScrollState | null,
  beforeRender: (() => void) | undefined
): Promise<HTMLCanvasElement> {
  // A browser that cannot show scroll positions keeps the clone as html-to-image built it.
  const scrollSupport = await canRenderScrollPositions();
  beforeRender?.();
  const positions = scrollSupport ? recordScrollPositions(element, viewport) : null;
  // html-to-image applies explicit width or height to the root clone itself.
  const rootSizeLocked = options.width !== undefined || options.height !== undefined;
  const scrollbars = recordScrollbars(element, rootSizeLocked);
  const filter = scrollbars.observe(options.filter ?? (() => true));
  const styleProperties = copiedStyleProperties();
  const customProperties = recordCustomProperties(element);
  const frames = recordFrames(element, styleProperties);
  const measured = customProperties.observe(positions ? positions.observe(filter) : filter);
  return withCaptureClone(
    element,
    (svg, cloneRoot) =>
      prepareClone(element, { customProperties, positions, scrollbars, frames }, svg, cloneRoot),
    (style) =>
      toCanvas(element, {
        ...options,
        style,
        includeStyleProperties: styleProperties.length ? styleProperties : undefined,
        filter: frames.observe(measured),
      })
  );
}

function boxOf(rect: DOMRect): Box {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/** Where a scrolled area's image starts: it is rendered from its border box origin. */
function areaOrigin(area: HTMLElement): { left: number; top: number } {
  const { left, top } = area.getBoundingClientRect();
  return { left, top };
}

/**
 * The first element of an unscrolled window that scrolls on its own, or null. A
 * scrolled root or body scrolls the page, which is then captured as a whole.
 */
function findScrolledArea(): HTMLElement | null {
  for (const el of document.querySelectorAll('*')) {
    if (!(el instanceof HTMLElement)) continue;
    const { overflowX, overflowY } = window.getComputedStyle(el);
    if (!isScrollOverflow(overflowX) && !isScrollOverflow(overflowY)) continue;
    const scrolledY = el.scrollHeight > el.clientHeight && el.scrollTop > 0;
    const scrolledX = el.scrollWidth > el.clientWidth && el.scrollLeft > 0;
    if (!scrolledY && !scrolledX) continue;
    return el === document.documentElement || el === document.body ? null : el;
  }
  return null;
}

/**
 * Get the background color for the screenshot.
 *
 * Falls back through three layers:
 *   1. `body` background — explicit author CSS.
 *   2. `html` background — explicit author CSS.
 *   3. UA-painted background inferred from `color-scheme` + the system
 *      `prefers-color-scheme` media query. Pages that opt into dark mode via
 *      `color-scheme: dark` (or `light dark` while the system prefers dark)
 *      get a UA dark background that is never exposed through
 *      `getComputedStyle`, so the screenshot has to infer it; otherwise white
 *      text on a white canvas renders as invisible.
 */
function getBackgroundColor(): string {
  const bodyBg = window.getComputedStyle(document.body).backgroundColor;
  const htmlBg = window.getComputedStyle(document.documentElement).backgroundColor;

  const isTransparent = (color: string) =>
    !color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)';

  if (!isTransparent(bodyBg)) return bodyBg;
  if (!isTransparent(htmlBg)) return htmlBg;

  const rootColorScheme = window.getComputedStyle(document.documentElement).colorScheme || '';
  const allowsDark = /\bdark\b/.test(rootColorScheme);
  const allowsLight = /\blight\b/.test(rootColorScheme);
  const prefersDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;

  if (allowsDark && !allowsLight) return '#1c1c1e';
  if (allowsDark && allowsLight && prefersDark) return '#1c1c1e';
  return '#ffffff';
}

// 1x1 transparent PNG used as fallback for cross-origin images that fail to fetch.
// Avoids slow CORS fetch timeouts during screenshot capture.
const TRANSPARENT_PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIABQABNjN9GQAAAAlwSFlzAAAWJQAAFiUBSVIk8AAAAA0lEQVQI12P4z8BQDwAEgAF/QualzQAAAABJRU5ErkJggg==';

export interface FontSkipResult {
  skip: boolean;
  reason?: string;
}

const FONT_FAMILY_DECLARATION = /font-family\s*:/i;

/**
 * Detect whether the page would crash html-to-image's font-embedding pipeline.
 * Returns a skip signal so the caller can pass `skipFonts: true` to `toCanvas`
 * and bypass the crash entirely.
 *
 * Two known triggers:
 *   1. Cross-origin stylesheet — `cssRules` access throws a SecurityError.
 *   2. `@font-face` rule whose `style.fontFamily` is falsy even though
 *      `cssText` contains the declaration.
 *
 * Short-circuits on first match and never throws.
 */
export function shouldSkipFontEmbedding(): FontSkipResult {
  try {
    for (const sheet of document.styleSheets) {
      let rules: CSSRuleList | null = null;
      try {
        rules = sheet.cssRules;
      } catch {
        if (sheet.href) {
          return { skip: true, reason: 'cross-origin stylesheet' };
        }
        return { skip: true, reason: 'unreadable stylesheet' };
      }

      if (!rules) continue;
      try {
        for (let i = 0; i < rules.length; i += 1) {
          const rule = rules[i];
          if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
          const fontFaceRule = rule as CSSFontFaceRule;
          const fontFamily = fontFaceRule.style?.fontFamily;
          if (!fontFamily && FONT_FAMILY_DECLARATION.test(fontFaceRule.cssText)) {
            return {
              skip: true,
              reason: 'browser exposes empty fontFamily on @font-face rule',
            };
          }
        }
      } catch {
        return { skip: true, reason: 'unreadable stylesheet' };
      }
    }
  } catch {
    return { skip: true, reason: 'unreadable stylesheet' };
  }

  return { skip: false };
}

/**
 * Build capture options adapted to the current page. Pages without
 * font-embedding hazards get full font embedding for pixel-perfect screenshots.
 * Pages that match a known crash signature skip font embedding so capture
 * still works with system fallback fonts.
 */
function getCaptureDefaults(): ToCanvasOptions {
  const result = shouldSkipFontEmbedding();
  if (result.skip) {
    console.log(`[BugPin] Skipping font embedding: ${result.reason ?? 'unknown reason'}`);
  }
  return {
    skipFonts: result.skip,
    imagePlaceholder: TRANSPARENT_PIXEL,
    // Prevent html-to-image from rejecting when a cloned <img> fails to render.
    // This handles the case where fetch() succeeds (200) but returns non-image
    // content (e.g. HTML error page from a CORS redirect), producing an invalid
    // data URL that triggers img.onerror.
    onImageErrorHandler: () => {},
  };
}

/**
 * Check whether the Screen Capture API is available in this context.
 * Requires HTTPS, browser support for getDisplayMedia, and a host policy that
 * does not restrict display-capture. Same-origin capture is allowed by default.
 */
function isScreenCaptureAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );
}

export interface ScreenCaptureSession {
  grabFrame: (pixelRatioOverride?: number) => Promise<string>;
  stop: () => void;
}

/**
 * Ask the user to share the current tab and keep the stream open, so frames can
 * be grabbed later (for example after a countdown) without another picker.
 * Hosts that restrict display capture must allow the page with:
 *   Permissions-Policy: display-capture=(self)
 */
export async function openScreenCaptureSession(): Promise<ScreenCaptureSession> {
  if (!isScreenCaptureAvailable()) {
    throw new Error(
      'Screen Capture API is not available. The page must be served over HTTPS, ' +
        'supported by the browser, and allowed by the host permissions policy.'
    );
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      displaySurface: 'browser',
    } as MediaTrackConstraints,
    audio: false,
    // Chrome/Edge 94+: pre-selects the current tab so the user only needs to
    // click Share rather than hunt for their tab in the picker. Firefox and
    // Safari ignore this option gracefully.
    preferCurrentTab: true,
  } as DisplayMediaStreamOptions & { preferCurrentTab?: boolean });

  const stop = () => stream.getTracks().forEach((track) => track.stop());

  try {
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    video.autoplay = true;

    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error('Screen sharing could not start'));
      video.onloadedmetadata = () => resolve();
      video.onerror = fail;
      for (const track of stream.getTracks()) track.onended = fail;
      timer = setTimeout(fail, METADATA_TIMEOUT_MS);
    }).finally(() => clearTimeout(timer));
    // A detached video only keeps decoding new frames while it is playing.
    await Promise.resolve(video.play?.()).catch(() => undefined);

    return {
      grabFrame: async (pixelRatioOverride?: number) => {
        if (stream.getTracks().every((track) => track.readyState === 'ended')) {
          throw new Error('Screen sharing was stopped');
        }
        // Drawing a video without decoded frame data yields a blank image, so let the
        // caller fall back to DOM capture instead.
        if (video.readyState < HAVE_CURRENT_DATA || video.videoWidth === 0) {
          throw new Error('Screen sharing has no frame yet');
        }
        const dpr = Math.max(1, (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1);
        const scale =
          typeof pixelRatioOverride === 'number' && pixelRatioOverride > 0
            ? Math.min(1, pixelRatioOverride / dpr)
            : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Failed to get canvas context');
        }

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
      },
      stop,
    };
  } catch (error) {
    stop();
    throw error;
  }
}

async function captureWithScreenCaptureAPI(pixelRatioOverride?: number): Promise<string> {
  const session = await openScreenCaptureSession();
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return await session.grabFrame(pixelRatioOverride);
  } finally {
    session.stop();
  }
}

/** A tab frame shows the whole window, classic scrollbars included. */
function tabFrameArea(): Box {
  const view = typeof window === 'undefined' ? undefined : window;
  return { left: 0, top: 0, width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 };
}

export interface CapturedScreenshot {
  dataUrl: string;
  /**
   * The captured part of the page in viewport CSS pixels, as the page is laid out when
   * `beforeRender` runs; the image shows exactly this box.
   */
  area: Box;
  /** The window scroll offset the image shows, for captures of the visible page */
  windowScroll?: { x: number; y: number };
  /**
   * How far `area` moved between the start of the capture and `beforeRender`, from scrolling
   * during the asset waits. A box measured before the capture started lies at its position plus
   * this shift in the coordinates of `area`.
   */
  shift?: { x: number; y: number };
  /** The pixel ratio a DOM capture rendered at. A tab frame has none. */
  pixelRatio?: number;
}

/**
 * Capture screenshot of the current page using html-to-image
 * @param options Capture options
 * @returns Base64 data URL of the screenshot
 */
export async function captureScreenshot(options: CaptureOptions = {}): Promise<string> {
  return (await captureScreenshotWithArea(options)).dataUrl;
}

/** Like `captureScreenshot`, and also reports which part of the page the image shows. */
export async function captureScreenshotWithArea(
  options: CaptureOptions = {}
): Promise<CapturedScreenshot> {
  const {
    method = 'visible',
    selector,
    useScreenCaptureAPI = false,
    cacheBust,
    pixelRatioOverride,
    screenCaptureSession,
    beforeRender,
    viewportOffset,
  } = options;

  // Use Screen Capture API if enabled, fall back to html-to-image on failure
  if (useScreenCaptureAPI) {
    try {
      beforeRender?.();
      const dataUrl = screenCaptureSession
        ? await screenCaptureSession.grabFrame(pixelRatioOverride)
        : await captureWithScreenCaptureAPI(pixelRatioOverride);
      return { dataUrl, area: tabFrameArea() };
    } catch (error) {
      console.warn(
        '[BugPin] Screen Capture API unavailable, falling back to DOM capture.',
        'Ensure the page is served over HTTPS and the browser has screen recording permission.',
        `(${error instanceof Error ? error.message : error})`
      );
    }
  }

  // Get the element to capture
  let element: HTMLElement;

  switch (method) {
    case 'element':
      if (!selector) {
        throw new Error('Selector required for element capture');
      }
      const found = document.querySelector(selector);
      if (!found || !(found instanceof HTMLElement)) {
        throw new Error(`Element not found: ${selector}`);
      }
      element = found;
      break;

    case 'fullpage':
    case 'visible':
    default:
      // Use documentElement to capture the true document root including fixed elements
      element = document.documentElement;
      break;
  }

  // Snapshot scroll position and viewport size IMMEDIATELY at trigger time
  // This prevents race conditions if user scrolls during font/image loading
  let scrollX = window.scrollX || window.pageXOffset || 0;
  let scrollY = window.scrollY || window.pageYOffset || 0;
  const viewportElement = getViewportElement();
  let viewportWidth = viewportElement.clientWidth;
  let viewportHeight = viewportElement.clientHeight;
  const triggerScroll = { x: scrollX, y: scrollY };
  const scrollSupport = method === 'visible' && (await canRenderScrollPositions());
  // The image starts at the offset, while the window scroll stays the window's. Without scroll
  // support, the image is cropped from a render that starts at the page's origin, so it cannot
  // start left of or above it.
  const wanted = (method === 'visible' && viewportOffset) || { x: 0, y: 0 };
  const offset = scrollSupport ? wanted : { x: Math.max(0, wanted.x), y: Math.max(0, wanted.y) };
  scrollX += offset.x;
  scrollY += offset.y;
  let visibleArea: Box = {
    left: offset.x,
    top: offset.y,
    width: viewportWidth,
    height: viewportHeight,
  };

  // Without scroll support, a scrolled area of an unscrolled window is captured by itself.
  const scrolledArea =
    method === 'visible' && !scrollSupport && !triggerScroll.x && !triggerScroll.y
      ? findScrolledArea()
      : null;
  if (scrolledArea) {
    element = scrolledArea;
    scrollX = scrolledArea.scrollLeft;
    scrollY = scrolledArea.scrollTop;
    viewportWidth = scrolledArea.clientWidth;
    viewportHeight = scrolledArea.clientHeight;
    visibleArea = { ...areaOrigin(scrolledArea), width: viewportWidth, height: viewportHeight };
  }
  // The image keeps the scroll offsets taken above, while `beforeRender` measures the page as it
  // is right before rendering. Scrolling or a moved area during the asset waits therefore shifts
  // the area by the change, so it stays in the coordinates of that measurement.
  let windowScroll = triggerScroll;
  let pageScroll = triggerScroll;
  const startArea = visibleArea;
  let shift = { x: 0, y: 0 };
  /** An element capture's box, read when its render starts and again right before it renders */
  let elementArea: Box | null = null;
  const renderReady = () => {
    const liveX = window.scrollX || window.pageXOffset || 0;
    const liveY = window.scrollY || window.pageYOffset || 0;
    if (scrolledArea) {
      const origin = areaOrigin(scrolledArea);
      visibleArea = {
        ...visibleArea,
        left: origin.left + scrollX - scrolledArea.scrollLeft,
        top: origin.top + scrollY - scrolledArea.scrollTop,
      };
      // The image shows the area by itself, so the window is wherever it is now.
      windowScroll = { x: liveX, y: liveY };
    } else if (method === 'visible') {
      visibleArea = { ...visibleArea, left: scrollX - liveX, top: scrollY - liveY };
    } else if (method === 'fullpage') {
      pageScroll = { x: liveX, y: liveY };
    }
    if (method === 'element' && elementArea) {
      const before = elementArea;
      elementArea = boxOf(element.getBoundingClientRect());
      shift = { x: elementArea.left - before.left, y: elementArea.top - before.top };
    } else {
      shift =
        method === 'fullpage'
          ? { x: triggerScroll.x - liveX, y: triggerScroll.y - liveY }
          : { x: visibleArea.left - startArea.left, y: visibleArea.top - startArea.top };
    }
    beforeRender?.();
  };

  // Hide all BugPin elements before capture (use visibility to avoid layout shift)
  const bugpinElements = document.querySelectorAll(`[${EXCLUDE_ATTRIBUTE}]`);
  const originalVisibilities: Map<Element, string> = new Map();
  bugpinElements.forEach((el) => {
    if (el instanceof HTMLElement) {
      originalVisibilities.set(el, el.style.visibility);
      el.style.visibility = 'hidden';
    }
  });

  try {
    // Wait for fonts and images to be ready
    await waitForFonts();
    // Keep an extra viewport below both the live screen and the requested crop
    // for nearby images. The scrolled-area fallback has its own coordinate system.
    const imageViewport =
      method === 'visible' && !scrolledArea && viewportHeight > 0 && viewportWidth > 0
        ? { scrollY: triggerScroll.y, waitThroughY: Math.max(0, offset.y) + 2 * viewportHeight }
        : undefined;
    await waitForImages(element, imageViewport);

    // For visible mode: render the viewport scrolled like the live page
    if (method === 'visible') {
      const dpr = getSafePixelRatio(viewportWidth, viewportHeight, 'visible', pixelRatioOverride);
      const bgColor = getBackgroundColor();

      const toCanvasOptions: Parameters<typeof toCanvas>[1] = {
        ...getCaptureDefaults(),
        cacheBust: cacheBust ?? false,
        pixelRatio: dpr,
        width: viewportWidth,
        height: viewportHeight,
        backgroundColor: bgColor,
        filter: shouldIncludeNode,
      };

      if (scrollSupport) {
        // The window measures in screen pixels, the clone in pixels scaled by the root's zoom.
        const zoom = parseFloat(window.getComputedStyle(document.documentElement).zoom) || 1;
        const viewport = {
          x: scrollX / zoom,
          y: scrollY / zoom,
          width: viewportWidth / zoom,
          height: viewportHeight / zoom,
        };
        const canvas = await renderToCanvas(element, toCanvasOptions, viewport, renderReady);
        return {
          dataUrl: canvas.toDataURL('image/png'),
          area: visibleArea,
          windowScroll,
          shift,
          pixelRatio: dpr,
        };
      }

      // Without scroll support, render from the origin and crop to the visible area.
      const fullCanvas = await renderToCanvas(
        element,
        { ...toCanvasOptions, width: scrollX + viewportWidth, height: scrollY + viewportHeight },
        null,
        renderReady
      );

      const croppedCanvas = document.createElement('canvas');
      croppedCanvas.width = viewportWidth * dpr;
      croppedCanvas.height = viewportHeight * dpr;

      const ctx = croppedCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('Failed to get canvas context');
      }

      // Fill background first
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, croppedCanvas.width, croppedCanvas.height);

      // Draw the viewport portion (source coordinates are in device pixels)
      ctx.drawImage(
        fullCanvas,
        scrollX * dpr, // source x
        scrollY * dpr, // source y
        viewportWidth * dpr, // source width
        viewportHeight * dpr, // source height
        0, // dest x
        0, // dest y
        viewportWidth * dpr, // dest width
        viewportHeight * dpr // dest height
      );

      return {
        dataUrl: croppedCanvas.toDataURL('image/png'),
        area: visibleArea,
        windowScroll,
        shift,
        pixelRatio: dpr,
      };
    }

    // For fullpage mode: capture the entire document
    if (method === 'fullpage') {
      const fullWidth = Math.max(
        document.body.scrollWidth,
        document.documentElement.scrollWidth,
        document.body.offsetWidth,
        document.documentElement.offsetWidth
      );
      const fullHeight = Math.max(
        document.body.scrollHeight,
        document.documentElement.scrollHeight,
        document.body.offsetHeight,
        document.documentElement.offsetHeight
      );

      const dpr = getSafePixelRatio(fullWidth, fullHeight, 'fullpage', pixelRatioOverride);
      const bgColor = getBackgroundColor();

      const toCanvasOptions: Parameters<typeof toCanvas>[1] = {
        ...getCaptureDefaults(),
        cacheBust: cacheBust ?? true, // Default on for fullpage (more likely to have stale images)
        pixelRatio: dpr,
        width: fullWidth,
        height: fullHeight,
        backgroundColor: bgColor,
        filter: shouldIncludeNode,
      };

      const canvas = await renderToCanvas(element, toCanvasOptions, null, renderReady);
      return {
        dataUrl: canvas.toDataURL('image/png'),
        area: { left: -pageScroll.x, top: -pageScroll.y, width: fullWidth, height: fullHeight },
        shift,
        pixelRatio: dpr,
      };
    }

    // For element mode: capture the specific element
    const rect = element.getBoundingClientRect();
    elementArea = boxOf(rect);
    const dpr = getSafePixelRatio(rect.width, rect.height, 'element', pixelRatioOverride);
    const bgColor = getBackgroundColor();

    const toCanvasOptions: Parameters<typeof toCanvas>[1] = {
      ...getCaptureDefaults(),
      cacheBust: cacheBust ?? false, // Default off for element mode
      pixelRatio: dpr,
      backgroundColor: bgColor,
      filter: shouldIncludeNode,
    };

    const canvas = await renderToCanvas(element, toCanvasOptions, null, renderReady);
    return { dataUrl: canvas.toDataURL('image/png'), area: elementArea, shift, pixelRatio: dpr };
  } finally {
    // Restore visibility of all BugPin elements
    bugpinElements.forEach((el) => {
      if (el instanceof HTMLElement) {
        el.style.visibility = originalVisibilities.get(el) || '';
      }
    });
  }
}
