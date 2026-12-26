import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { toSvg } from 'html-to-image';
import { installDom } from '../helpers/dom';
import { withCaptureClone } from '../../src/capture/capture-clone';
import { matchLiveRendering } from '../../src/capture/clone-rendering';
import { recordScrollPositions, type ScrollState } from '../../src/capture/scroll-positions';

// DOM globals used by this test or by html-to-image that installDom does not provide.
const EXTRA_DOM_GLOBALS = [
  'XMLSerializer',
  'DOMParser',
  'Element',
  'HTMLCanvasElement',
  'HTMLIFrameElement',
  'HTMLImageElement',
  'HTMLInputElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLVideoElement',
  'SVGElement',
  'SVGImageElement',
] as const;

const globals = globalThis as Record<string, unknown>;
const savedGlobals = new Map(
  EXTRA_DOM_GLOBALS.map((name) => [name, { present: name in globals, value: globals[name] }])
);
let restoreDom: () => void;

beforeEach(() => {
  restoreDom = installDom();
  const windowGlobals = window as unknown as Record<string, unknown>;
  for (const name of EXTRA_DOM_GLOBALS) {
    globals[name] = windowGlobals[name];
  }
  // jsdom does not implement SVGImageElement.
  globals.SVGImageElement ??= class SVGImageElement {};
});

afterEach(() => {
  restoreDom();
  for (const [name, saved] of savedGlobals) {
    if (saved.present) {
      globals[name] = saved.value;
    } else {
      delete globals[name];
    }
  }
});

const WINDOW: ScrollState = { x: 0, y: 167, width: 900, height: 600 };

function byId(root: ParentNode, id: string): HTMLElement {
  return root.querySelector<HTMLElement>(`#${id}`)!;
}

/** jsdom has no layout, so tests describe how far a live box is scrolled. */
function setScroll(element: Element, x: number, y: number): void {
  const values = { scrollLeft: x, scrollTop: y, clientWidth: 300, clientHeight: 200 };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(element, name, { value, configurable: true });
  }
}

/** Mirrors html-to-image: clone the root and copy the computed properties used here. */
function cloneLikeHtmlToImage(live: HTMLElement): HTMLElement {
  const clone = live.cloneNode(true) as HTMLElement;
  const liveElements = [live, ...Array.from(live.querySelectorAll<HTMLElement>('*'))];
  const cloneElements = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>('*'))];
  liveElements.forEach((element, index) => {
    const computed = window.getComputedStyle(element);
    const target = cloneElements[index].style;
    target.overflowX = computed.overflowX;
    target.overflowY = computed.overflowY;
  });
  return clone;
}

function applyTo(viewport: ScrollState | null, root = document.documentElement): HTMLElement {
  const recorder = recordScrollPositions(root, viewport);
  const include = recorder.observe(() => true);
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
    include(element);
  }
  const clone = cloneLikeHtmlToImage(root);
  recorder.match(clone)();
  return clone;
}

/** A marker's style declaration. jsdom does not parse the `all` shorthand, so it is read as text. */
function declaration(marker: Element, name: string): string {
  const style = marker.getAttribute('style') ?? '';
  return style.match(new RegExp(`(?:^|;)${name}:([^;]+?) !important`))?.[1] ?? '';
}

/**
 * The position and visible size a clone is scrolled to by its markers, or null without them.
 * The left and width come from the marker that snaps the x axis, the rest from the y axis one.
 */
function markerOf(element: Element): string[] | null {
  const markers = Array.from(element.querySelectorAll(':scope > bugpin-scroll-marker'));
  if (!markers.length) return null;
  const snaps = (align: string) =>
    markers.find((marker) => declaration(marker, 'scroll-snap-align') === align);
  const x = snaps('none start');
  const y = snaps('start none');
  if (markers.length !== 2 || !x || !y) throw new Error('Expected one marker per axis');
  return [
    declaration(x, 'left'),
    declaration(y, 'top'),
    declaration(x, 'width'),
    declaration(y, 'height'),
  ];
}

const BOX = 'overflow-x: auto; overflow-y: auto';

describe('recordScrollPositions', () => {
  it('keeps the filter result and records only included elements', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"></div>`;
    setScroll(byId(document, 'box'), 0, 50);
    const recorder = recordScrollPositions(document.documentElement, null);

    expect(recorder.observe(() => false)(byId(document, 'box'))).toBe(false);

    const clone = cloneLikeHtmlToImage(document.documentElement);
    recorder.match(clone)();
    expect(markerOf(byId(clone, 'box'))).toBeNull();
  });

  it('skips matching unscrolled boxes and still applies the viewport scroll', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"></div>`;
    const recorder = recordScrollPositions(document.documentElement, WINDOW);
    recorder.observe(() => true)(byId(document, 'box'));
    const clone = cloneLikeHtmlToImage(document.documentElement);
    const scan = spyOn(clone, 'querySelectorAll');

    const scroll = recorder.match(clone);

    expect(scan).not.toHaveBeenCalled();
    scroll();
    expect(markerOf(clone)?.[1]).toBe('167px');
    expect(markerOf(byId(clone, 'box'))).toBeNull();
  });

  it('scrolls the root clone to the window position', () => {
    document.body.innerHTML = '<p>Content</p>';

    const clone = applyTo(WINDOW);

    expect(markerOf(clone)).toEqual(['0px', '167px', '900px', '600px']);
    expect(clone.style.overflow).toBe('hidden');
    expect(clone.style.position).toBe('relative');
    expect(clone.style.getPropertyValue('scroll-snap-type')).toBe('both mandatory');
    expect(document.documentElement.getAttribute('style')).toBeNull();
    expect(document.documentElement.children).toHaveLength(2);
  });

  it('scrolls the root clone horizontally', () => {
    const clone = applyTo({ ...WINDOW, x: 300, y: 0 });

    expect(markerOf(clone)).toEqual(['300px', '0px', '900px', '600px']);
  });

  // Chromium ignores a snap area on one axis unless it overlaps the unscrolled box on the other,
  // which a single marker at a position beyond one visible width and height does not.
  it('reaches each marker across the other axis from the unscrolled position', () => {
    const clone = applyTo({ ...WINDOW, x: 1000, y: 700 });
    const [x, y] = Array.from(clone.querySelectorAll(':scope > bugpin-scroll-marker'));

    expect(['left', 'top', 'width', 'height'].map((name) => declaration(x, name))).toEqual([
      '1000px',
      '0px',
      '900px',
      '1300px',
    ]);
    expect(['left', 'top', 'width', 'height'].map((name) => declaration(y, name))).toEqual([
      '0px',
      '700px',
      '1900px',
      '600px',
    ]);
  });

  it('reaches a marker back to 0 from a negative position', () => {
    document.body.innerHTML = `<div id="chat" style="${BOX}"></div>`;
    setScroll(byId(document, 'chat'), 0, -180);
    const x = byId(applyTo(null), 'chat').querySelector(':scope > bugpin-scroll-marker');

    expect(x && ['top', 'height'].map((name) => declaration(x, name))).toEqual(['-180px', '380px']);
  });

  it('names the snap axes for the writing mode of the scrolled box', () => {
    document.documentElement.style.writingMode = 'vertical-rl';
    const clone = applyTo({ ...WINDOW, x: 300, y: 100 });
    const aligns = Array.from(clone.querySelectorAll(':scope > bugpin-scroll-marker')).map(
      (marker) => [declaration(marker, 'left'), declaration(marker, 'scroll-snap-align')]
    );

    expect(aligns).toEqual([
      ['300px', 'start none'],
      ['0px', 'none start'],
    ]);
  });

  it('leaves the clone unchanged when nothing is scrolled', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"></div>`;
    setScroll(byId(document, 'box'), 0, 0);

    const clone = applyTo({ ...WINDOW, y: 0 });

    expect(markerOf(clone)).toBeNull();
    expect(markerOf(byId(clone, 'box'))).toBeNull();
    expect(clone.getAttribute('style') ?? '').not.toContain('scroll-snap');
  });

  it.each(['auto', 'scroll', 'hidden'])('scrolls a box with overflow %s', (overflow) => {
    document.body.innerHTML = `<div id="box" style="overflow-x: ${overflow}; overflow-y: ${overflow}"></div>`;
    setScroll(byId(document, 'box'), 20, 50);

    const box = byId(applyTo(null), 'box');

    expect(markerOf(box)).toEqual(['20px', '50px', '300px', '200px']);
    expect(box.style.position).toBe('relative');
    expect(byId(document, 'box').children).toHaveLength(0);
  });

  it.each([
    ['applies to the viewport', 'visible', 'visible !important'],
    ['belongs to the body', 'hidden', 'hidden'],
  ])('keeps the overflow of a scroll-locked body that %s', (_name, rootOverflow, expected) => {
    document.documentElement.setAttribute(
      'style',
      `overflow-x: ${rootOverflow}; overflow-y: ${rootOverflow}`
    );
    document.body.setAttribute('style', 'overflow-x: hidden; overflow-y: hidden');

    const clone = applyTo(WINDOW);

    const body = clone.querySelector<HTMLElement>(':scope > body')!;
    const priority = body.style.getPropertyPriority('overflow-y');
    expect(`${body.style.overflowY}${priority ? ` !${priority}` : ''}`).toBe(expected);
  });

  it('does not scroll a box that holds content positioned outside it', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"><span id="badge" style="position: absolute"></span></div>`;
    setScroll(byId(document, 'box'), 0, 50);
    Object.defineProperty(byId(document, 'badge'), 'offsetParent', { value: document.body });

    expect(markerOf(byId(applyTo(null), 'box'))).toBeNull();
  });

  it('scrolls a box whose positioned content is not rendered', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"><div id="menu" style="position: absolute; display: none"></div></div>`;
    setScroll(byId(document, 'box'), 0, 50);
    Object.defineProperty(byId(document, 'menu'), 'offsetParent', { value: null });

    expect(markerOf(byId(applyTo(null), 'box'))).toEqual(['0px', '50px', '300px', '200px']);
  });

  it('scrolls a box whose positioned content is placed inside it', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"><div id="holder" style="position: relative"><span id="badge" style="position: absolute"></span></div></div>`;
    setScroll(byId(document, 'box'), 0, 50);
    Object.defineProperty(byId(document, 'badge'), 'offsetParent', {
      value: byId(document, 'holder'),
    });

    expect(markerOf(byId(applyTo(null), 'box'))).toEqual(['0px', '50px', '300px', '200px']);
  });

  it('keeps the positioning of an already positioned box', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}; position: absolute"></div>`;
    setScroll(byId(document, 'box'), 0, 50);
    const recorder = recordScrollPositions(document.documentElement, null);
    recorder.observe(() => true)(byId(document, 'box'));
    const clone = cloneLikeHtmlToImage(document.documentElement);
    byId(clone, 'box').style.position = 'absolute';

    recorder.match(clone)();

    expect(byId(clone, 'box').style.position).toBe('absolute');
  });

  it('removes the snap areas and scroll padding of the page', () => {
    document.body.innerHTML = '<section id="slide"></section>';

    const clone = applyTo(WINDOW);
    const slide = byId(clone, 'slide').style;

    expect(slide.getPropertyValue('scroll-snap-align')).toBe('none');
    expect(slide.getPropertyPriority('scroll-snap-align')).toBe('important');
    for (const name of ['scroll-snap-type', 'scroll-padding', 'scroll-behavior']) {
      expect(clone.style.getPropertyPriority(name)).toBe('important');
    }
  });

  it('sizes the root clone to the viewport whatever the page minimum size is', () => {
    const recorder = recordScrollPositions(document.documentElement, WINDOW);
    const clone = cloneLikeHtmlToImage(document.documentElement);
    clone.style.minHeight = '1400px';
    clone.style.minWidth = '1500px';

    recorder.match(clone)();

    const { width, height, minWidth, minHeight } = clone.style;
    expect([width, height, minWidth, minHeight]).toEqual(['900px', '600px', '0px', '0px']);
    expect(clone.style.getPropertyPriority('height')).toBe('important');
  });

  it('does not let the unused offsets of a static box move it', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}; top: 72px; left: 40px"></div>`;
    setScroll(byId(document, 'box'), 0, 5);
    const recorder = recordScrollPositions(document.documentElement, null);
    recorder.observe(() => true)(byId(document, 'box'));
    const clone = cloneLikeHtmlToImage(document.documentElement);

    recorder.match(clone)();

    const { top, right, bottom, left } = byId(clone, 'box').style;
    expect([top, right, bottom, left]).toEqual(['auto', 'auto', 'auto', 'auto']);
    expect(byId(document, 'box').style.top).toBe('72px');
  });

  it.each([
    ['block', 'auto'],
    ['flex', '-1'],
  ])('handles the z-index of a static box in a %s parent', (display, expected) => {
    document.body.innerHTML = `<div id="parent" style="display: ${display}"><div id="box" style="${BOX}; z-index: -1"></div></div>`;
    setScroll(byId(document, 'box'), 0, 5);
    const recorder = recordScrollPositions(document.documentElement, null);
    recorder.observe(() => true)(byId(document, 'box'));
    const clone = cloneLikeHtmlToImage(document.documentElement);

    recorder.match(clone)();

    expect(byId(clone, 'box').style.zIndex).toBe(expected);
  });

  it('matches a scrolled box inside an unscrolled container', () => {
    document.body.innerHTML = `<div id="outer" style="${BOX}"><div id="inner" style="${BOX}"></div></div>`;
    setScroll(byId(document, 'inner'), 0, 20);

    const clone = applyTo(null);

    expect(markerOf(byId(clone, 'outer'))).toBeNull();
    expect(markerOf(byId(clone, 'inner'))?.[1]).toBe('20px');
  });

  it('keeps the markers of nested scrolled boxes', () => {
    document.body.innerHTML = `<div id="outer" style="${BOX}"><div id="inner" style="${BOX}"></div></div>`;
    setScroll(byId(document, 'outer'), 0, 10);
    setScroll(byId(document, 'inner'), 0, 20);

    const clone = applyTo(WINDOW);

    expect(markerOf(clone)?.[1]).toBe('167px');
    expect(markerOf(byId(clone, 'outer'))?.[1]).toBe('10px');
    expect(markerOf(byId(clone, 'inner'))?.[1]).toBe('20px');
  });

  it('keeps a reverse scroll position', () => {
    document.body.innerHTML = `<div id="chat" style="${BOX}"></div>`;
    setScroll(byId(document, 'chat'), 0, -180);

    expect(markerOf(byId(applyTo(null), 'chat'))?.[1]).toBe('-180px');
  });

  it.each([
    ['scroll', 'local'],
    ['fixed, scroll', 'fixed, local'],
  ])('lets a %s background of the root element scroll with the page', (before, after) => {
    const recorder = recordScrollPositions(document.documentElement, WINDOW);
    const clone = cloneLikeHtmlToImage(document.documentElement);
    clone.style.backgroundAttachment = before;

    recorder.match(clone)();

    expect(clone.style.backgroundAttachment).toBe(after);
  });

  it('replaces a scrolled textarea with a box showing the same text', () => {
    document.body.innerHTML =
      '<textarea id="notes" class="field" style="overflow-x: visible; overflow-y: visible">one\ntwo</textarea>';
    setScroll(byId(document, 'notes'), 0, 40);

    const box = applyTo(null).querySelector<HTMLElement>('.field')!;

    expect(box.localName).toBe('bugpin-textarea');
    expect(box.textContent).toContain('one\ntwo');
    expect(box.style.overflow).toBe('hidden');
    expect(markerOf(box)?.[1]).toBe('40px');
    expect(byId(document, 'notes').localName).toBe('textarea');
  });

  it.each(['input', 'select', 'iframe', 'img', 'canvas', 'video'])(
    'leaves a %s out without losing the boxes after it',
    (tag) => {
      document.body.innerHTML = `<${tag} id="field" style="${BOX}"></${tag}><div id="box" style="${BOX}"></div>`;
      setScroll(byId(document, 'box'), 0, 25);

      const clone = applyTo(null);

      expect(markerOf(byId(clone, 'box'))?.[1]).toBe('25px');
    }
  );

  it('ignores markup that only exists in the clone', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"></div>`;
    setScroll(byId(document, 'box'), 0, 25);
    const recorder = recordScrollPositions(document.documentElement, null);
    recorder.observe(() => true)(byId(document, 'box'));
    const clone = cloneLikeHtmlToImage(document.documentElement);
    // Browsers give inline SVG a hidden overflow, and html-to-image adds its own for symbols.
    const svg = document.createElement('svg');
    svg.setAttribute('style', 'overflow-x: hidden; overflow-y: hidden');
    clone.querySelector('body')!.prepend(svg);

    recorder.match(clone)();

    expect(markerOf(byId(clone, 'box'))?.[1]).toBe('25px');
  });

  it('does not add a marker to elements that cannot show one', () => {
    document.body.innerHTML = `<input id="field" style="${BOX}">`;
    setScroll(byId(document, 'field'), 30, 0);

    const clone = applyTo(null);

    expect(byId(clone, 'field').localName).toBe('input');
    expect(byId(clone, 'field').style.getPropertyValue('scroll-snap-type')).toBe('');
  });

  it('stops at the first clone that does not match', () => {
    document.body.innerHTML = ['a', 'b', 'c']
      .map((id) => `<div id="${id}" class="${id}" style="${BOX}"></div>`)
      .join('');
    const recorder = recordScrollPositions(document.documentElement, null);
    const include = recorder.observe(() => true);
    for (const id of ['a', 'b', 'c']) {
      setScroll(byId(document, id), 0, 5);
      include(byId(document, id));
    }
    const clone = cloneLikeHtmlToImage(document.documentElement);
    byId(clone, 'b').className = 'other';

    recorder.match(clone)();

    expect(['a', 'b', 'c'].map((id) => markerOf(byId(clone, id)) !== null)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('still scrolls the window when measuring an inner box fails', () => {
    document.body.innerHTML = `<div id="box" style="${BOX}"></div>`;
    Object.defineProperty(byId(document, 'box'), 'scrollTop', {
      get() {
        throw new Error('layout unavailable');
      },
      configurable: true,
    });

    const clone = applyTo(WINDOW);

    expect(markerOf(clone)?.[1]).toBe('167px');
    expect(markerOf(byId(clone, 'box'))).toBeNull();
  });

  it('pairs clones in html-to-image order across shadow DOM and inline SVG', async () => {
    // jsdom only reports declared properties, so overflow is declared for html-to-image to copy it.
    document.body.innerHTML =
      '<x-host></x-host>' +
      `<svg style="${BOX}"><g style="${BOX}"></g></svg>` +
      `<div id="after" style="${BOX}">after</div>`;
    const host = document.querySelector('x-host')!;
    host.attachShadow({ mode: 'open' }).innerHTML =
      `<div id="in-shadow" style="${BOX}">shadow</div>`;
    setScroll(host.shadowRoot!.getElementById('in-shadow')!, 0, 11);
    setScroll(byId(document, 'after'), 0, 22);
    const root = document.documentElement;
    const recorder = recordScrollPositions(root, null);
    let prepared: HTMLElement | null = null;

    await withCaptureClone(
      root,
      (_svg, cloneRoot) => {
        recorder.match(cloneRoot)();
        prepared = cloneRoot as HTMLElement;
      },
      (style) =>
        toSvg(root, {
          skipFonts: true,
          width: 300,
          height: 300,
          style,
          filter: recorder.observe(() => true),
        })
    );

    const clone = prepared as unknown as HTMLElement;
    expect(markerOf(byId(clone, 'in-shadow'))?.[1]).toBe('11px');
    expect(markerOf(byId(clone, 'after'))?.[1]).toBe('22px');
    expect(byId(document, 'after').children).toHaveLength(0);
  });
});

describe('matchLiveRendering', () => {
  it('makes the root clone a block formatting context', () => {
    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    clone.style.display = 'block';

    matchLiveRendering(document.documentElement, clone);

    expect(clone.style.display).toBe('flow-root');
  });

  it('keeps the display of other capture roots', () => {
    const clone = document.createElement('div');
    clone.style.display = 'block';

    matchLiveRendering(document.body, clone);

    expect(clone.style.display).toBe('block');
  });

  it('decodes images before the clone is drawn', () => {
    const clone = document.createElement('div');
    clone.innerHTML = '<img decoding="async"><img>';

    matchLiveRendering(document.body, clone);

    expect(
      Array.from(clone.querySelectorAll('img'), (image) => image.getAttribute('decoding'))
    ).toEqual(['sync', null]);
  });
});
