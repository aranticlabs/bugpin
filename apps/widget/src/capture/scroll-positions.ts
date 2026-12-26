import type { CloneRoot } from './capture-clone';

/** How far a box is scrolled, and the size of the area it shows. */
export interface ScrollState {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A live box that can be scrolled, measured when html-to-image clones it. */
interface ScrollSnapshot {
  localName: string;
  classNames: string[];
  overflowX: string;
  overflowY: string;
  // Null when the box is not scrolled or its scroll position cannot be reproduced.
  scroll: ScrollState | null;
}

export interface ScrollPositionRecorder {
  /** Wraps html-to-image's `filter` option to measure scrolled boxes as they are cloned. */
  observe(include: (node: HTMLElement) => boolean): (node: HTMLElement) => boolean;
  /**
   * Pairs the clones with the measurements while their styles still match the live
   * page, and returns the function that scrolls them.
   */
  match(cloneRoot: CloneRoot): () => void;
}

// Boxes that cannot hold a marker element. They are left out on both the live and the
// cloned side, which includes canvases and videos that become images and same-origin
// iframes that become their body.
const UNSCROLLABLE_TAGS = new Set(['canvas', 'iframe', 'img', 'input', 'select', 'video']);

function isScrollableOverflow(value: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'hidden' || value === 'overlay';
}

// Firefox reports a textarea's overflow as visible although it scrolls.
function isScrollable(localName: string, style: CSSStyleDeclaration): boolean {
  if (UNSCROLLABLE_TAGS.has(localName)) return false;
  return (
    localName === 'textarea' ||
    isScrollableOverflow(style.overflowX) ||
    isScrollableOverflow(style.overflowY)
  );
}

function isStatic(position: string): boolean {
  return !position || position === 'static';
}

// The parent in the composed tree, which crosses shadow roots.
function parentOf(element: Element): Element | null {
  const parent = element.parentNode;
  if (parent && parent.nodeType === parent.DOCUMENT_FRAGMENT_NODE) {
    return (parent as ShadowRoot).host ?? null;
  }
  return element.parentElement;
}

/** Whether the overflow of the live body applies to the viewport instead of the body. */
function bodyOverflowAppliesToViewport(root: HTMLElement): boolean {
  const { documentElement, body } = root.ownerDocument;
  if (root !== documentElement || !body) return false;
  const style = window.getComputedStyle(documentElement);
  return style.overflowX === 'visible' && style.overflowY === 'visible';
}

function snapshotOf(element: HTMLElement, style: CSSStyleDeclaration): ScrollSnapshot {
  const { scrollingElement } = element.ownerDocument;
  const { scrollLeft: x, scrollTop: y, clientWidth: width, clientHeight: height } = element;
  // The scrolling element reports the window's scroll position, which the root covers.
  const scrolled = element !== scrollingElement && Boolean(x || y);

  return {
    localName: element.localName,
    classNames: Array.from(element.classList),
    overflowX: style.overflowX,
    overflowY: style.overflowY,
    scroll: scrolled ? { x, y, width, height } : null,
  };
}

function matchesSnapshot(clone: HTMLElement, snapshot: ScrollSnapshot): boolean {
  // Generated class names for pseudo-element styles make live classes a subset.
  return (
    clone.localName === snapshot.localName &&
    clone.style.overflowX === snapshot.overflowX &&
    clone.style.overflowY === snapshot.overflowY &&
    snapshot.classNames.every((className) => clone.classList.contains(className))
  );
}

// The page's stylesheets are part of the image. Inline `!important` declarations are
// the only ones that none of their rules can override.
function force(element: HTMLElement, declarations: Record<string, string>): void {
  for (const [name, value] of Object.entries(declarations)) {
    element.style.setProperty(name, value, 'important');
  }
}

// A textarea cannot hold the marker element, so a box with its styles and text replaces
// it. The custom tag name keeps the page's element selectors from matching the box.
function asBox(clone: HTMLElement): HTMLElement {
  if (clone.localName !== 'textarea') return clone;
  const box = clone.ownerDocument.createElement('bugpin-textarea');
  box.setAttribute('style', clone.getAttribute('style') ?? '');
  box.className = clone.className;
  box.textContent = clone.textContent;
  if (!isScrollableOverflow(box.style.overflowY)) box.style.overflow = 'hidden';
  clone.replaceWith(box);
  return box;
}

/**
 * Scroll a clone without script. The serialized SVG is rendered as a static image,
 * where a mandatory scroll snap container still snaps during layout. The only snap
 * areas left are invisible markers at the wanted position. Each is as large as the
 * visible area, so the position is always within the scrollable range.
 */
function scrollClone(clone: HTMLElement, { x, y, width, height }: ScrollState): void {
  // Not every browser lists the snap properties among the copied styles, so the page's
  // own snap areas are reset everywhere.
  for (const descendant of Array.from(clone.querySelectorAll<HTMLElement>('*'))) {
    descendant.style?.setProperty('scroll-snap-align', 'none', 'important');
  }

  force(clone, {
    'scroll-snap-type': 'both mandatory',
    'scroll-padding': '0px',
    'scroll-behavior': 'auto',
  });

  // The marker is positioned relative to the scrolled box.
  const style = clone.style;
  if (isStatic(style.position)) {
    style.position = 'relative';
    // Offsets have no effect on a static box, but would move a relative one.
    force(clone, { top: 'auto', right: 'auto', bottom: 'auto', left: 'auto' });
    // A z-index has no effect on a static box unless it is a flex or grid item.
    if (!/flex|grid/.test(clone.parentElement?.style.display ?? '')) style.zIndex = 'auto';
  }

  // A snap area only snaps an axis while it overlaps the unscrolled box on the other axis, so
  // each axis gets a marker that reaches across the other one, from 0 to the wanted position.
  // The alignment names the block axis first, which is horizontal in vertical writing modes.
  const vertical = /^(vertical|sideways)/.test(style.writingMode);
  const markers: [number, number, number, number, boolean][] = [
    [x, Math.min(0, y), width, Math.abs(y) + height, !vertical],
    [Math.min(0, x), y, Math.abs(x) + width, height, vertical],
  ];
  for (const [left, top, markerWidth, markerHeight, inline] of markers) {
    const marker = clone.ownerDocument.createElement('bugpin-scroll-marker');
    marker.setAttribute(
      'style',
      [
        'all:initial',
        'display:block',
        'position:absolute',
        `left:${left}px`,
        `top:${top}px`,
        `width:${markerWidth}px`,
        `height:${markerHeight}px`,
        'visibility:hidden',
        `scroll-snap-align:${inline ? 'none start' : 'start none'}`,
      ]
        .map((declaration) => `${declaration} !important`)
        .join(';')
    );
    clone.appendChild(marker);
  }
}

/**
 * Turn the root clone into a viewport scrolled to the window's position. When the
 * live body's overflow applies to the viewport, its clone would otherwise become a
 * scroll container of its own, which sticky elements would stick to.
 */
function scrollRoot(root: HTMLElement, scroll: ScrollState, bodyOverflowOnViewport: boolean): void {
  // A minimum or maximum size of the page would change how far the box can scroll.
  force(root, {
    overflow: 'hidden',
    'box-sizing': 'border-box',
    width: `${scroll.width}px`,
    height: `${scroll.height}px`,
    'min-width': '0px',
    'min-height': '0px',
    'max-width': 'none',
    'max-height': 'none',
  });
  // A background of the root element scrolls with the page, not with its box.
  const style = root.style;
  if (style.backgroundAttachment) {
    style.backgroundAttachment = style.backgroundAttachment.replace(/\bscroll\b/g, 'local');
  }
  const body = root.querySelector<HTMLElement>(':scope > body');
  if (bodyOverflowOnViewport && body) {
    force(body, { 'overflow-x': 'visible', 'overflow-y': 'visible' });
  }
  scrollClone(root, scroll);
}

/**
 * Record the scrolled boxes of an html-to-image capture of `root`, so its clone
 * shows them scrolled like the live page. `viewport` is the window's scroll
 * position when the capture shows only the viewport. Inside a scrolled clone the
 * browser places sticky elements itself, and fixed elements stay relative to the
 * image, which has the size of the viewport.
 *
 * Boxes are measured through html-to-image's `filter` option, which it calls in
 * the order in which it clones. Clones are paired with measurements in that
 * order, and pairing stops at the first clone that does not match. Only the
 * detached clone is changed, never the live page.
 */
export function recordScrollPositions(
  root: HTMLElement,
  viewport: ScrollState | null
): ScrollPositionRecorder {
  const snapshots: ScrollSnapshot[] = [];
  // Scrolled boxes that become positioned to hold their marker.
  const unpositioned = new Map<Element, ScrollSnapshot>();
  let reliable = true;
  let bodyOverflowOnViewport = false;
  try {
    bodyOverflowOnViewport = bodyOverflowAppliesToViewport(root);
  } catch {
    // The body clone then keeps its own overflow.
  }

  // A box that became positioned would contain absolutely positioned descendants that
  // the page places relative to an element outside it, so such a box is not scrolled.
  const keepUnscrolled = (element: HTMLElement) => {
    const container = element.offsetParent;
    // Without an offset parent the element is not rendered, so it cannot end up misplaced.
    if (!container) return;
    for (let ancestor = parentOf(element); ancestor; ancestor = parentOf(ancestor)) {
      const snapshot = unpositioned.get(ancestor);
      if (snapshot) {
        snapshot.scroll = null;
        unpositioned.delete(ancestor);
      }
      if (ancestor === container) break;
    }
  };

  const record = (node: Node) => {
    // Clones of other documents, such as same-origin iframes, are left as they are.
    if (!reliable || node.ownerDocument !== root.ownerDocument || !(node instanceof HTMLElement)) {
      return;
    }
    try {
      const style = window.getComputedStyle(node);
      if (style.position === 'absolute' && unpositioned.size) keepUnscrolled(node);
      if (!isScrollable(node.localName, style)) return;
      const snapshot = snapshotOf(node, style);
      snapshots.push(snapshot);
      if (snapshot.scroll && isStatic(style.position)) unpositioned.set(node, snapshot);
    } catch {
      // Without a complete record the clones cannot be matched, so they are left unscrolled.
      reliable = false;
    }
  };

  return {
    observe: (include) => (node) => {
      const included = include(node);
      if (included) record(node);
      return included;
    },
    match: (cloneRoot) => {
      const scrolled: [HTMLElement, ScrollState][] = [];
      const applyScroll = () => {
        // Outer boxes come first: scrolling one resets the snap areas inside it.
        if (viewport && (viewport.x || viewport.y)) {
          scrollRoot(cloneRoot as HTMLElement, viewport, bodyOverflowOnViewport);
        }
        for (const [clone, scroll] of scrolled) scrollClone(asBox(clone), scroll);
      };

      // The viewport can still need scrolling when there are no inner boxes to match.
      if (!reliable || !snapshots.some(({ scroll }) => scroll !== null)) return applyScroll;

      // html-to-image copies SVG content without cloning it node by node, so it was never
      // measured. The clone root itself sits in an SVG wrapper that does not count.
      const isSvgContent = (element: Element) => {
        const svg = element.closest('svg');
        return !!svg && cloneRoot.contains(svg);
      };
      // Elements of other realms come from iframe documents, which were not measured.
      const clones = Array.from(cloneRoot.querySelectorAll('*')).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          !isSvgContent(element) &&
          isScrollable(element.localName, element.style)
      );
      const count = Math.min(clones.length, snapshots.length);
      for (let index = 0; index < count; index += 1) {
        const { scroll } = snapshots[index];
        if (!matchesSnapshot(clones[index], snapshots[index])) break;
        if (scroll) scrolled.push([clones[index], scroll]);
      }

      return applyScroll;
    },
  };
}
