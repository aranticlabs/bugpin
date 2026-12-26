import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  closestAcrossShadow,
  clippingContainersOf,
  elementInTreeAtPoint,
  normalizeRectToArea,
  normalizeViewportRect,
  pageElementAtPoint,
  viewportBox,
  viewportScrolls,
  visualViewportBox,
  visualViewportOffset,
  wheelTarget,
  type Box,
} from '../../src/lib/page-geometry';
import { installDom } from '../helpers/dom';
import type { PageMarkRect } from '@shared/page-marks';

let restoreDom: (() => void) | null = null;

function element(style: string, parent: Element = document.body): HTMLElement {
  const node = document.createElement('div');
  node.setAttribute('style', style);
  parent.append(node);
  return node;
}

function scrollable(
  node: HTMLElement,
  size: Partial<Record<'clientWidth' | 'clientHeight' | 'scrollWidth' | 'scrollHeight', number>>
): HTMLElement {
  Object.entries(size).forEach(([key, value]) =>
    Object.defineProperty(node, key, { configurable: true, value })
  );
  return node;
}

beforeEach(() => {
  restoreDom = installDom();
});

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
});

describe('clippingContainersOf', () => {
  it('lists every overflow container from the element outward', () => {
    const outer = element('overflow-y: auto');
    const card = element('overflow-x: hidden; overflow-y: hidden', outer);
    const label = element('overflow-x: hidden; overflow-y: hidden', card);

    expect(clippingContainersOf(label)).toEqual([label, card, outer]);
  });

  it('skips containers a fixed element escapes', () => {
    const pane = element('overflow-y: auto');
    const toolbar = element('position: fixed', pane);
    const button = element('', toolbar);

    expect(clippingContainersOf(button)).toEqual([]);
  });

  it('keeps containers a transformed ancestor brings into a fixed element', () => {
    const pane = element('overflow-y: auto; transform: translateZ(0)');
    const toolbar = element('position: fixed', pane);

    expect(clippingContainersOf(toolbar)).toEqual([pane]);
  });

  it('skips static containers an absolute element escapes', () => {
    const positioned = element('position: relative; overflow-y: auto');
    const clipped = element('overflow-y: hidden', positioned);
    const menu = element('position: absolute', clipped);

    expect(clippingContainersOf(menu)).toEqual([positioned]);
  });

  it('crosses shadow roots to reach containers in the page', () => {
    const pane = element('overflow-y: auto');
    const host = element('', pane);
    const inner = document.createElement('div');
    host.attachShadow({ mode: 'open' }).append(inner);

    expect(clippingContainersOf(inner)).toEqual([pane]);
  });

  it('ignores the body when its overflow belongs to the viewport', () => {
    document.body.setAttribute('style', 'overflow-y: auto');
    const node = element('');

    expect(clippingContainersOf(node)).toEqual([]);
  });
});

describe('wheelTarget', () => {
  it('routes each axis to the innermost container that can move on it', () => {
    const page = scrollable(element('overflow-y: auto'), { clientHeight: 400, scrollHeight: 900 });
    const table = scrollable(element('overflow-x: auto', page), {
      clientWidth: 300,
      scrollWidth: 900,
    });
    const cell = element('', table);

    expect(wheelTarget(cell, 'x', 2)).toBe(table);
    expect(wheelTarget(cell, 'y', 40)).toBe(page);
  });

  it('chains past an exhausted container', () => {
    const outer = scrollable(element('overflow-y: auto'), { clientHeight: 400, scrollHeight: 900 });
    const inner = scrollable(element('overflow-y: auto', outer), {
      clientHeight: 100,
      scrollHeight: 300,
    });
    inner.scrollTop = 200;

    expect(wheelTarget(inner, 'y', 40)).toBe(outer);
    expect(wheelTarget(inner, 'y', -40)).toBe(inner);
  });

  it('stops chaining at an exhausted container with contained overscroll', () => {
    const inner = scrollable(element('overflow-y: auto; overscroll-behavior-y: contain'), {
      clientHeight: 100,
      scrollHeight: 300,
    });
    inner.scrollTop = 200;

    expect(wheelTarget(inner, 'y', 40)).toBe('blocked');
  });

  it('falls back to the viewport without a scrollable container', () => {
    expect(wheelTarget(element(''), 'y', 40)).toBe('viewport');
    expect(wheelTarget(undefined, 'y', 40)).toBe('viewport');
  });
});

describe('pageElementAtPoint', () => {
  it('looks into open shadow roots', () => {
    const host = element('');
    const shadow = host.attachShadow({ mode: 'open' });
    const inner = document.createElement('div');
    shadow.append(inner);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => host });
    Object.defineProperty(shadow, 'elementFromPoint', { configurable: true, value: () => inner });

    expect(pageElementAtPoint(5, 5)).toBe(inner);
  });

  it('treats the root and a viewport-scrolling body as no element', () => {
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => document.body,
    });

    expect(pageElementAtPoint(5, 5)).toBeUndefined();
  });
});

describe('elementInTreeAtPoint', () => {
  /** jsdom does no layout, so each element gets its box here. */
  function boxed(style: string, box: Box, parent: Element | ShadowRoot): HTMLElement {
    const node = document.createElement('div');
    node.setAttribute('style', style);
    parent.append(node);
    node.getBoundingClientRect = () =>
      ({
        ...box,
        right: box.left + box.width,
        bottom: box.top + box.height,
      }) as DOMRect;
    return node;
  }
  const full = { left: 0, top: 0, width: 200, height: 200 };

  it('finds the deepest element whose box holds the point, or the root itself', () => {
    const root = boxed('', full, document.body);
    const card = boxed('', { left: 10, top: 10, width: 100, height: 100 }, root);
    const label = boxed('', { left: 20, top: 20, width: 20, height: 20 }, card);

    expect(elementInTreeAtPoint(root, 25, 25)).toBe(label);
    expect(elementInTreeAtPoint(root, 80, 80)).toBe(card);
    expect(elementInTreeAtPoint(root, 150, 150)).toBe(root);
    expect(elementInTreeAtPoint(root, 300, 300)).toBeUndefined();
  });

  it('skips style reads for missed leaves and keeps the later hit at a shared edge', () => {
    const root = boxed('', full, document.body);
    boxed('', full, root);
    const missed = boxed('position: relative; z-index: 1', { ...full, width: 50 }, root);
    missed.textContent = 'Choose';
    const hit = boxed('', { ...full, left: 50, width: 150 }, root);
    const style = spyOn(globalThis, 'getComputedStyle');
    try {
      expect(elementInTreeAtPoint(root, 50, 5)).toBe(hit);
      expect(style).not.toHaveBeenCalledWith(missed);
    } finally {
      style.mockRestore();
    }
  });

  it('takes the sibling painted on top', () => {
    const root = boxed('', full, document.body);
    const raised = boxed('position: relative; z-index: 2', full, root);
    const positioned = boxed('position: absolute', full, root);
    const later = boxed('', full, root);
    boxed('position: absolute; z-index: -1', full, root);

    expect(elementInTreeAtPoint(root, 5, 5)).toBe(raised);
    raised.remove();
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(positioned);
    positioned.remove();
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(later);
  });

  it('keeps an overlay of an earlier subtree above later content in the flow', () => {
    const root = boxed('', full, document.body);
    const fieldA = boxed('', { left: 0, top: 0, width: 200, height: 40 }, root);
    boxed('', { left: 0, top: 0, width: 200, height: 40 }, fieldA);
    const dropdown = boxed(
      'position: absolute; z-index: 50',
      { left: 0, top: 40, width: 100, height: 90 },
      fieldA
    );
    const option = boxed('', { left: 0, top: 70, width: 100, height: 30 }, dropdown);
    const badge = boxed('position: relative', { left: 80, top: 70, width: 20, height: 20 }, option);
    const fieldB = boxed('', { left: 0, top: 40, width: 200, height: 120 }, root);
    const input = boxed('', { left: 0, top: 40, width: 200, height: 60 }, fieldB);

    expect(elementInTreeAtPoint(root, 10, 80)).toBe(option);
    expect(elementInTreeAtPoint(root, 85, 75)).toBe(badge);
    expect(elementInTreeAtPoint(root, 10, 50)).toBe(dropdown);
    expect(elementInTreeAtPoint(root, 150, 50)).toBe(input);
    expect(elementInTreeAtPoint(root, 150, 120)).toBe(fieldB);
  });

  it('paints a negative z-index below the flow but above its stacking context', () => {
    // A modal dialog is fixed in the top layer, so it starts a stacking context.
    const root = boxed('position: fixed', full, document.body);
    const field = boxed('', full, root);
    const behind = boxed('position: relative; z-index: -1', full, field);
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(field);

    // With no flow content over it, it is still above its stacking context's own box.
    root.append(behind);
    field.remove();
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(behind);
  });

  it('paints the flow content of a positioned box with it, above later flow content', () => {
    const root = boxed('', full, document.body);
    const card = boxed('position: relative', full, root);
    const text = boxed('', full, card);
    boxed('', full, root);

    expect(elementInTreeAtPoint(root, 5, 5)).toBe(text);
  });

  it.each([
    ['position: absolute'],
    ['position: sticky'],
    ['position: relative; z-index: 0'],
    ['opacity: 0.5'],
  ])('keeps an earlier %s child above later flow content of a positioned box', (overlay) => {
    const root = boxed('position: fixed', full, document.body);
    const wrapper = boxed('position: relative', full, root);
    const icon = boxed(overlay, { left: 0, top: 0, width: 40, height: 40 }, wrapper);
    const input = boxed('', full, wrapper);

    expect(elementInTreeAtPoint(root, 5, 5)).toBe(icon);
    expect(elementInTreeAtPoint(root, 50, 50)).toBe(input);
  });

  it('keeps z-index on flex items behind a display: contents wrapper', () => {
    const root = boxed('display: flex', full, document.body);
    const contents = boxed('display: contents', full, root);
    const item = boxed('z-index: 2', full, contents);
    boxed('', full, root);

    expect(elementInTreeAtPoint(root, 5, 5)).toBe(item);
  });

  it('confines z-index to the stacking context a box really starts', () => {
    const root = boxed('', full, document.body);
    const faded = boxed('opacity: 0.5', full, root);
    const popup = boxed('position: absolute; z-index: 100', full, faded);
    const raised = boxed('position: relative; z-index: 1', full, root);
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(raised);

    // Without opacity the box starts no stacking context, so the popup's z-index counts in the root.
    faded.style.opacity = '1';
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(popup);
  });

  it('applies z-index to flex items without a position', () => {
    const root = boxed('display: flex', full, document.body);
    const item = boxed('z-index: 2', full, root);
    boxed('', full, root);
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(item);

    root.style.display = 'block';
    expect(elementInTreeAtPoint(root, 5, 5)).not.toBe(item);
  });

  it('skips boxes the browser would not hit, but not their hit-testable children', () => {
    const root = boxed('', full, document.body);
    const excluded = boxed('', full, root);
    excluded.setAttribute('data-bugpin-exclude', '');
    const inert = boxed('', full, root);
    inert.setAttribute('inert', '');
    boxed('display: none', full, root);
    const hidden = boxed('visibility: hidden', full, root);
    const passive = boxed('pointer-events: none', full, root);
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(root);

    const clickable = boxed('pointer-events: auto', full, passive);
    const shown = boxed('visibility: visible', full, hidden);
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(clickable);
    clickable.remove();
    expect(elementInTreeAtPoint(root, 5, 5)).toBe(shown);
    expect(elementInTreeAtPoint(excluded, 5, 5)).toBeUndefined();
  });

  it('follows overflow that shows, and skips overflow that is clipped', () => {
    const root = boxed('', full, document.body);
    const list = boxed('overflow-y: auto', { left: 0, top: 100, width: 200, height: 100 }, root);
    const scrolledOut = boxed('', { left: 0, top: 20, width: 200, height: 40 }, list);
    expect(elementInTreeAtPoint(root, 5, 30)).toBe(root);

    list.style.overflowY = 'visible';
    expect(elementInTreeAtPoint(root, 5, 30)).toBe(scrolledOut);
  });

  it('finds overflow in an open shadow root even when its host has no light children', () => {
    const root = boxed('', full, document.body);
    const host = boxed('overflow: visible', { ...full, width: 50 }, root);
    const badge = boxed('', full, host.attachShadow({ mode: 'open' }));

    expect(elementInTreeAtPoint(root, 100, 5)).toBe(badge);
  });

  it('looks into open shadow roots and finds slotted elements', () => {
    const root = boxed('', full, document.body);
    const host = boxed('', full, root);
    const slotted = boxed('', { left: 0, top: 0, width: 50, height: 50 }, host);
    const shadow = host.attachShadow({ mode: 'open' });
    const wrapper = boxed('', full, shadow);
    wrapper.append(document.createElement('slot'));
    const badge = boxed('', { left: 150, top: 150, width: 20, height: 20 }, wrapper);

    expect(elementInTreeAtPoint(root, 10, 10)).toBe(slotted);
    expect(elementInTreeAtPoint(root, 155, 155)).toBe(badge);
    expect(elementInTreeAtPoint(root, 100, 100)).toBe(wrapper);
  });
});

describe('closestAcrossShadow', () => {
  it('matches self, crosses slots and open hosts, and returns null for a missing ancestor', () => {
    const privateArea = element('');
    privateArea.setAttribute('data-bugpin-private', '');
    const host = element('', privateArea);
    const slotted = element('', host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<div data-bugpin-exclude><slot></slot></div>';
    expect(closestAcrossShadow(slotted, 'div')).toBe(slotted);
    expect(closestAcrossShadow(slotted, '[data-bugpin-private]')).toBe(privateArea);
    expect(closestAcrossShadow(slotted, '[data-bugpin-exclude]')).toBe(shadow.firstElementChild);
    expect(closestAcrossShadow(slotted, '[contenteditable]')).toBeNull();
  });
});

function visualViewport(value: Partial<VisualViewport> | undefined): void {
  Object.defineProperty(window, 'visualViewport', { configurable: true, value });
}

// Values measured in Chromium mobile emulation of a 412 x 915 phone.
describe('visualViewportOffset', () => {
  beforeEach(() => scrollable(document.documentElement, { clientWidth: 412, clientHeight: 915 }));

  it('moves the capture to a panned visual viewport on a page wider than the screen', () => {
    visualViewport({ offsetLeft: 459, offsetTop: 458, width: 412, height: 915, scale: 1 });
    expect(visualViewportOffset()).toEqual({ x: 459, y: 458 });
  });

  it('keeps the capture where the viewport box contains a pinch-zoomed visual viewport', () => {
    visualViewport({ offsetLeft: 143, offsetTop: 82, width: 214.55, height: 476.5, scale: 1.92 });
    expect(visualViewportOffset()).toEqual({ x: 0, y: 0 });
  });

  it('moves the capture to a visual viewport that is panned and pinch-zoomed', () => {
    visualViewport({ offsetLeft: 542, offsetTop: 640, width: 251.67, height: 558.94, scale: 1.64 });
    expect(visualViewportOffset()).toEqual({ x: 542, y: 640 });
  });

  it('moves the capture only on the axis where the visual viewport leaves the box', () => {
    visualViewport({ offsetLeft: 100, offsetTop: 461, width: 206, height: 457.5, scale: 2 });
    expect(visualViewportOffset()).toEqual({ x: 0, y: 461 });
  });

  it('moves the capture to a visual viewport at a negative offset, as on a right-to-left page', () => {
    visualViewport({ offsetLeft: -459, offsetTop: 0, width: 412, height: 915, scale: 1 });
    expect(visualViewportOffset()).toEqual({ x: -459, y: 0 });
  });

  it('keeps the capture for a desktop viewport and fractional visual viewport sizes', () => {
    visualViewport({ offsetLeft: -0.4, offsetTop: 0, width: 412, height: 915, scale: 1 });
    expect(visualViewportOffset()).toEqual({ x: 0, y: 0 });

    visualViewport({ offsetLeft: 0, offsetTop: 0, width: 412.6, height: 915.4, scale: 1 });
    expect(visualViewportOffset()).toEqual({ x: 0, y: 0 });
  });

  it('keeps the capture without a visual viewport', () => {
    visualViewport(undefined);
    expect(visualViewportOffset()).toEqual({ x: 0, y: 0 });
  });
});

describe('visualViewportBox', () => {
  it('reads the visual viewport in viewport CSS pixels', () => {
    visualViewport({ offsetLeft: 542, offsetTop: 640, width: 251.5, height: 559, scale: 1.64 });
    expect(visualViewportBox()).toEqual({
      left: 542,
      top: 640,
      width: 251.5,
      height: 559,
      scale: 1.64,
    });
  });

  it('reads a visual viewport a pixel or less from the origin at scale 1 as unmoved', () => {
    visualViewport({ offsetLeft: 0.4, offsetTop: -0.6, width: 1279.6, height: 720, scale: 1.004 });
    expect(visualViewportBox()).toEqual({ left: 0, top: 0, width: 1279.6, height: 720, scale: 1 });
  });

  it('falls back to the window without a visual viewport', () => {
    visualViewport(undefined);
    Object.defineProperties(window, { innerWidth: { value: 815 }, innerHeight: { value: 615 } });
    expect(visualViewportBox()).toEqual({ left: 0, top: 0, width: 815, height: 615, scale: 1 });
  });
});

describe('normalizeViewportRect', () => {
  it('uses the viewport client box with classic scrollbars', () => {
    Object.defineProperties(window, { innerWidth: { value: 815 }, innerHeight: { value: 615 } });
    scrollable(document.documentElement, { clientWidth: 800, clientHeight: 600 });
    expect(normalizeViewportRect({ left: 200, top: 150, width: 400, height: 300 })).toEqual({
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });
  });

  it('keeps layout coordinates aligned with capture when the root has CSS zoom', () => {
    document.documentElement.style.zoom = '1.5';
    scrollable(document.documentElement, { clientWidth: 1200, clientHeight: 900 });
    expect(normalizeViewportRect({ left: 300, top: 225, width: 600, height: 450 })).toEqual({
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });
  });

  it('uses the body client box in quirks mode', () => {
    Object.defineProperty(document, 'compatMode', { value: 'BackCompat' });
    scrollable(document.documentElement, { clientWidth: 1600, clientHeight: 1200 });
    scrollable(document.body, { clientWidth: 800, clientHeight: 600 });
    expect(normalizeViewportRect({ left: 200, top: 150, width: 400, height: 300 })).toEqual({
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });
  });

  it('clamps both edges before computing the normalized size', () => {
    scrollable(document.documentElement, { clientWidth: 800, clientHeight: 600 });
    const rect = normalizeViewportRect({ left: -200, top: 450, width: 700, height: 300 });
    expect(rect).toEqual({ x: 0, y: 0.75, width: 0.625, height: 0.25 });
    expect(rect.x + rect.width).toBeLessThanOrEqual(1);
    expect(rect.y + rect.height).toBeLessThanOrEqual(1);
    expect(normalizeViewportRect({ left: 900, top: -50, width: 1, height: 1 })).toEqual({
      x: 1,
      y: 0,
      width: 0,
      height: 0,
    });
  });

  it('returns finite zero coordinates when the viewport has no size', () => {
    scrollable(document.documentElement, { clientWidth: 0, clientHeight: 0 });
    expect(normalizeViewportRect({ left: 20, top: -10, width: 100, height: 50 })).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });
});

function expectRect(actual: PageMarkRect, expected: PageMarkRect): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(actual[key]).toBeCloseTo(expected[key], 10);
  }
}

describe('normalizeRectToArea', () => {
  it('equals normalizeViewportRect for a whole-viewport capture', () => {
    scrollable(document.documentElement, { clientWidth: 800, clientHeight: 600 });
    for (const rect of [
      { left: 200, top: 150, width: 400, height: 300 },
      { left: -200, top: 450, width: 700, height: 300 },
      { left: 790, top: 590, width: 40, height: 40 },
    ]) {
      expect(normalizeRectToArea(rect, viewportBox())).toEqual(normalizeViewportRect(rect));
    }
  });

  it('is relative to the origin and size of a captured area', () => {
    const area = { left: 50, top: 80, width: 400, height: 300 };
    expectRect(normalizeRectToArea({ left: 150, top: 155, width: 100, height: 30 }, area), {
      x: 0.25,
      y: 0.25,
      width: 0.25,
      height: 0.1,
    });
  });

  it('clamps a rect outside the captured area to its nearest edge', () => {
    const area = { left: 50, top: 80, width: 400, height: 300 };
    expect(normalizeRectToArea({ left: 0, top: 0, width: 20, height: 20 }, area)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    expectRect(normalizeRectToArea({ left: 500, top: 100, width: 50, height: 30 }, area), {
      x: 1,
      y: 20 / 300,
      width: 0,
      height: 0.1,
    });
  });
});

describe('viewportScrolls', () => {
  it('follows the overflow that applies to the viewport', () => {
    expect(viewportScrolls('y')).toBe(true);
    document.body.setAttribute('style', 'overflow-y: hidden');
    expect(viewportScrolls('y')).toBe(false);
    document.documentElement.setAttribute('style', 'overflow-y: auto');
    expect(viewportScrolls('y')).toBe(true);
  });
});
