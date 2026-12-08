import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import {
  captureLiveAnnotation,
  measureMarks,
  reattachMarks,
  snapshotPage,
  toPageMarks,
  type LiveMark,
} from '../../src/capture/live-annotation';
import type { captureScreenshotWithArea, CaptureOptions } from '../../src/capture/screenshot';
import { normalizeViewportRect, type Box } from '../../src/lib/page-geometry';
import { installDom } from '../helpers/dom';

let restoreDom: (() => void) | null = null;

function placeAt(element: Element, box: Box): Element {
  element.getBoundingClientRect = () =>
    ({ ...box, right: box.left + box.width, bottom: box.top + box.height }) as DOMRect;
  return element;
}

function viewport(width: number, height: number): void {
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    value: width,
  });
  Object.defineProperty(document.documentElement, 'clientHeight', {
    configurable: true,
    value: height,
  });
}

function captureReturning(area: Box) {
  return mock(async (_options?: CaptureOptions) => ({
    dataUrl: 'data:image/png;base64,clean',
    area,
  })) as unknown as typeof captureScreenshotWithArea & {
    mock: { calls: Array<[CaptureOptions]> };
  };
}

beforeEach(() => {
  restoreDom = installDom('https://shop.example.com/checkout?step=2');
  viewport(800, 600);
});

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
});

describe('measureMarks', () => {
  it('re-measures connected elements and keeps the last rect of detached ones', () => {
    const connected = placeAt(document.body.appendChild(document.createElement('button')), {
      left: 30,
      top: 40,
      width: 80,
      height: 20,
    });
    const detached = placeAt(document.createElement('span'), {
      left: 0,
      top: 0,
      width: 1,
      height: 1,
    });
    const marks: LiveMark[] = [
      { rect: { left: 0, top: 0, width: 10, height: 10 }, target: connected },
      { rect: { left: 5, top: 5, width: 10, height: 10 }, target: detached },
      { rect: { left: 9, top: 9, width: 10, height: 10 } },
    ];

    expect(measureMarks(marks).map((mark) => mark.rect)).toEqual([
      { left: 30, top: 40, width: 80, height: 20 },
      { left: 5, top: 5, width: 10, height: 10 },
      { left: 9, top: 9, width: 10, height: 10 },
    ]);
  });
});

describe('marks on elements that are not rendered', () => {
  it('keep their last rect instead of moving to 0,0', () => {
    // A menu item hidden when its menu closed is connected but has no box.
    const hidden = placeAt(document.body.appendChild(document.createElement('a')), {
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
    const stored = { left: 40, top: 60, width: 120, height: 30 };
    const marks: LiveMark[] = [{ rect: stored, target: hidden }];

    expect(measureMarks(marks)[0].rect).toEqual(stored);
    expect(reattachMarks(marks)[0]).toMatchObject({ rect: stored, target: hidden });
  });
});

describe('reattachMarks', () => {
  it('uses the live element, else the selector, else the stored rect', () => {
    document.body.innerHTML = '<button id="live">Live</button><span data-testid="total">$12</span>';
    const live = placeAt(document.getElementById('live') as Element, {
      left: 1,
      top: 2,
      width: 3,
      height: 4,
    });
    const requeried = placeAt(document.querySelector('[data-testid="total"]') as Element, {
      left: 100,
      top: 200,
      width: 50,
      height: 20,
    });
    const stored = { left: 7, top: 8, width: 9, height: 10 };
    const marks: LiveMark[] = [
      { rect: stored, target: live, element: { selector: '#live', tag: 'button' } },
      {
        rect: stored,
        target: document.createElement('span'),
        element: { selector: '[data-testid="total"]', tag: 'span' },
      },
      { rect: stored, element: { selector: '#gone', tag: 'div' } },
    ];

    const result = reattachMarks(marks);

    expect(result[0]).toMatchObject({
      target: live,
      rect: { left: 1, top: 2, width: 3, height: 4 },
    });
    expect(result[1].target).toBe(requeried);
    expect(result[1].rect).toEqual({ left: 100, top: 200, width: 50, height: 20 });
    expect(result[2].rect).toEqual(stored);
    expect(result[2].target).toBeUndefined();
  });
});

describe('snapshotPage', () => {
  it('redacts the pass URL and cuts it to the URL limit', () => {
    const page = snapshotPage(
      `https://shop.example.com/account?email=jane@example.com&pad=${'x'.repeat(3000)}`
    );

    expect(page.url).toContain('[bugpin:redacted-email]');
    expect(page.url).not.toContain('jane@example.com');
    expect(page.url.length).toBe(PAGE_MARK_LIMITS.maxUrlLength);
    expect(page).toMatchObject({ viewportWidth: 800, viewportHeight: 600 });
    expect(page.devicePixelRatio).toBeGreaterThan(0);
  });
});

describe('toPageMarks', () => {
  it('numbers marks from 1 and keeps notes and element metadata', () => {
    const element = { selector: '#buy', tag: 'button' };
    const marks = toPageMarks(
      [
        { rect: { left: 0, top: 0, width: 400, height: 300 }, note: 'Broken', element },
        { rect: { left: 400, top: 300, width: 400, height: 300 } },
      ],
      { left: 0, top: 0, width: 800, height: 600 }
    );

    expect(marks).toEqual([
      { number: 1, note: 'Broken', element, rect: { x: 0, y: 0, width: 0.5, height: 0.5 } },
      { number: 2, rect: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } },
    ]);
  });
});

describe('captureLiveAnnotation', () => {
  it('measures the marks right before the capture renders', async () => {
    const target = document.body.appendChild(document.createElement('button'));
    placeAt(target, { left: 10, top: 100, width: 50, height: 20 });
    const area = { left: 0, top: 0, width: 800, height: 600 };
    // An image loads while the capture waits for it and pushes the marked element down.
    const capture = mock(async (options?: CaptureOptions) => {
      await Promise.resolve();
      placeAt(target, { left: 10, top: 300, width: 50, height: 20 });
      options?.beforeRender?.();
      return { dataUrl: 'data:image/png;base64,clean', area };
    }) as unknown as typeof captureScreenshotWithArea;

    const { pageMarks } = await captureLiveAnnotation(
      [{ rect: { left: 10, top: 100, width: 50, height: 20 }, target }],
      window.location.href,
      { capture }
    );

    expect(pageMarks.marks[0].rect.y).toBeCloseTo(300 / 600, 10);
  });

  it('describes the scroll offset the image shows', async () => {
    const capture = mock(async (options?: CaptureOptions) => {
      options?.beforeRender?.();
      return {
        dataUrl: 'data:image/png;base64,clean',
        area: { left: 0, top: -60, width: 800, height: 600 },
        windowScroll: { x: 0, y: 100 },
      };
    }) as unknown as typeof captureScreenshotWithArea;

    const { pageMarks } = await captureLiveAnnotation(
      [{ rect: { left: 0, top: 0, width: 800, height: 60 } }],
      window.location.href,
      { capture }
    );

    expect(pageMarks.page).toMatchObject({ scrollX: 0, scrollY: 100 });
    expect(pageMarks.marks[0].rect.y).toBeCloseTo(60 / 600, 10);
  });

  it('moves boxes with a scroll during the capture and measures elements again', async () => {
    const target = document.body.appendChild(document.createElement('button'));
    placeAt(target, { left: 10, top: 100, width: 50, height: 20 });
    // The window scrolls by 60px during the waits: the element moves up, the image does not.
    const capture = mock(async (options?: CaptureOptions) => {
      placeAt(target, { left: 10, top: 40, width: 50, height: 20 });
      options?.beforeRender?.();
      return {
        dataUrl: 'data:image/png;base64,clean',
        area: { left: 0, top: -60, width: 800, height: 600 },
        windowScroll: { x: 0, y: 100 },
        shift: { x: 0, y: -60 },
      };
    }) as unknown as typeof captureScreenshotWithArea;

    const { pageMarks } = await captureLiveAnnotation(
      [
        { rect: { left: 10, top: 100, width: 50, height: 20 }, target },
        { rect: { left: 200, top: 100, width: 50, height: 20 } },
      ],
      window.location.href,
      { capture }
    );

    // Both lie at y=100 in the image, as they did when the capture started.
    expect(pageMarks.marks.map((mark) => mark.rect.y * 600)).toEqual([100, 100]);
  });

  it('moves the kept rect of an element that is not rendered with a scroll during the capture', async () => {
    const hidden = placeAt(document.body.appendChild(document.createElement('a')), {
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
    const capture = mock(async (options?: CaptureOptions) => {
      options?.beforeRender?.();
      return {
        dataUrl: 'data:image/png;base64,clean',
        area: { left: 0, top: -60, width: 800, height: 600 },
        windowScroll: { x: 0, y: 100 },
        shift: { x: 0, y: -60 },
      };
    }) as unknown as typeof captureScreenshotWithArea;

    const { pageMarks } = await captureLiveAnnotation(
      [{ rect: { left: 10, top: 100, width: 50, height: 20 }, target: hidden }],
      window.location.href,
      { capture }
    );

    expect(pageMarks.marks[0].rect.y * 600).toBe(100);
  });

  it('always takes a visible DOM capture at the page resolution', async () => {
    const capture = captureReturning({ left: 0, top: 0, width: 800, height: 600 });
    const marks: LiveMark[] = [{ rect: { left: 10, top: 10, width: 10, height: 10 } }];

    await captureLiveAnnotation(marks, window.location.href, { capture });

    expect(capture.mock.calls[0][0]).toEqual({
      method: 'visible',
      useScreenCaptureAPI: false,
      viewportOffset: { x: 0, y: 0 },
      beforeRender: expect.any(Function),
    });
  });

  it('captures where a phone shows a panned page wider than the screen', async () => {
    // Values measured in Chromium mobile emulation: the visual viewport moved, the window did not.
    viewport(412, 915);
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { offsetLeft: 459, offsetTop: 458, width: 412, height: 915, scale: 1 },
    });
    const area = { left: 459, top: 458, width: 412, height: 915 };
    const capture = captureReturning(area);
    const marks: LiveMark[] = [{ rect: { left: 600, top: 900, width: 160, height: 60 } }];

    const { pageMarks } = await captureLiveAnnotation(marks, window.location.href, { capture });

    expect(capture.mock.calls[0][0].viewportOffset).toEqual({ x: 459, y: 458 });
    const [{ rect }] = pageMarks.marks;
    expect(rect.x * 412 + 459).toBeCloseTo(600);
    expect(rect.y * 915 + 458).toBeCloseTo(900);
    expect(rect.width * 412).toBeCloseTo(160);
    expect(rect.height * 915).toBeCloseTo(60);
    // The page state keeps the window's scroll offset and viewport size.
    expect(pageMarks.page).toMatchObject({
      scrollX: 0,
      scrollY: 0,
      viewportWidth: 412,
      viewportHeight: 915,
    });
  });

  it('matches normalizeViewportRect for a whole-viewport capture', async () => {
    const rects = [
      { left: 120, top: 90, width: 200, height: 60 },
      { left: -40, top: 580, width: 100, height: 100 },
    ];
    const { pageMarks } = await captureLiveAnnotation(
      rects.map((rect) => ({ rect })),
      window.location.href,
      { capture: captureReturning({ left: 0, top: 0, width: 800, height: 600 }) }
    );

    expect(pageMarks.marks.map((mark) => mark.rect)).toEqual(rects.map(normalizeViewportRect));
    expect(pageMarks.page.url).toBe('https://shop.example.com/checkout?step=2');
  });

  it('places marks on the image of a scrolled container that was captured by itself', async () => {
    // The container's image shows its client box at (50, 80) with a size of 400 x 300.
    const area = { left: 50, top: 80, width: 400, height: 300 };
    const inside = placeAt(document.body.appendChild(document.createElement('li')), {
      left: 150,
      top: 155,
      width: 100,
      height: 30,
    });
    const element = { selector: 'li', tag: 'li' };
    const { pageMarks } = await captureLiveAnnotation(
      [
        { rect: { left: 0, top: 0, width: 1, height: 1 }, target: inside, element },
        {
          rect: { left: 600, top: 20, width: 80, height: 40 },
          note: 'Header badge',
          element: { selector: '#badge', tag: 'span' },
        },
      ],
      window.location.href,
      { capture: captureReturning(area) }
    );

    const [first, second] = pageMarks.marks;
    // The element sits 100px right of and 75px below the container's origin.
    expect(first.rect.x).toBeCloseTo(0.25, 10);
    expect(first.rect.y).toBeCloseTo(0.25, 10);
    expect(first.rect.width).toBeCloseTo(0.25, 10);
    expect(first.rect.height).toBeCloseTo(0.1, 10);
    // Outside the captured container: kept, clamped to the nearest image edge.
    expect(second).toEqual({
      number: 2,
      note: 'Header badge',
      element: { selector: '#badge', tag: 'span' },
      rect: { x: 1, y: 0, width: 0, height: 0 },
    });
    // The page state stays the window's.
    expect(pageMarks.page).toMatchObject({ scrollX: 0, scrollY: 0, viewportWidth: 800 });
  });
});
