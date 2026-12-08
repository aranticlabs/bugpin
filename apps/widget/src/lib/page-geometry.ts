import type { PageMarkRect } from '@shared/page-marks';

export type Axis = 'x' | 'y';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface StyledElement {
  element: Element;
  style: CSSStyleDeclaration;
}

export type WheelTarget = Element | 'viewport' | 'blocked';

const isVisibleOverflow = (overflow: string) => overflow === '' || overflow === 'visible';
const isUserScrollable = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
const overflowOn = (style: CSSStyleDeclaration, axis: Axis) =>
  axis === 'x' ? style.overflowX : style.overflowY;

function isSet(value: string | undefined): boolean {
  return !!value && value !== 'none';
}

export function parentInFlatTree(element: Element, openShadowOnly = false): Element | null {
  if (element.assignedSlot) return element.assignedSlot;
  if (element.parentElement) return element.parentElement;
  const parent = element.parentNode;
  if (!parent || !('host' in parent)) return null;
  const shadow = parent as ShadowRoot;
  return openShadowOnly && shadow.mode !== 'open' ? null : shadow.host;
}

export function closestAcrossShadow(element: Element, selector: string): Element | null {
  for (
    let ancestor: Element | null = element;
    ancestor;
    ancestor = parentInFlatTree(ancestor, true)
  ) {
    if (ancestor.matches(selector)) return ancestor;
  }
  return null;
}

export function getViewportElement(): HTMLElement {
  // In quirks mode the body reports the viewport size and the root reports the page size.
  return document.compatMode === 'BackCompat' && document.body
    ? document.body
    : document.documentElement;
}

/** The viewport in CSS pixels, measured like the visible capture measures it. */
export function viewportBox(): Box {
  const { clientWidth, clientHeight } = getViewportElement();
  return { left: 0, top: 0, width: clientWidth, height: clientHeight };
}

/**
 * Normalizes a viewport rect to 0..1 coordinates of `area`, the captured part of the viewport.
 * A rect outside the area is clamped to its nearest edge.
 */
export function normalizeRectToArea(rect: Box, area: Box): PageMarkRect {
  const normalizeEdge = (edge: number, origin: number, size: number) =>
    size > 0 ? Math.max(0, Math.min(edge - origin, size)) / size : 0;
  const x = normalizeEdge(rect.left, area.left, area.width);
  const y = normalizeEdge(rect.top, area.top, area.height);
  const right = normalizeEdge(rect.left + rect.width, area.left, area.width);
  const bottom = normalizeEdge(rect.top + rect.height, area.top, area.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

export function normalizeViewportRect(rect: Box): PageMarkRect {
  return normalizeRectToArea(rect, viewportBox());
}

function establishesFixedContainingBlock(style: CSSStyleDeclaration): boolean {
  return (
    isSet(style.transform) ||
    isSet(style.perspective) ||
    isSet(style.filter) ||
    isSet(style.getPropertyValue('backdrop-filter')) ||
    /\b(transform|perspective|filter)\b/.test(style.willChange ?? '') ||
    /\b(paint|layout|strict|content)\b/.test(style.contain ?? '')
  );
}

function containsBox(position: string, ancestor: CSSStyleDeclaration): boolean {
  if (position === 'fixed') return establishesFixedContainingBlock(ancestor);
  if (position === 'absolute') {
    const ancestorPosition = ancestor.position;
    return (
      (ancestorPosition !== '' && ancestorPosition !== 'static') ||
      establishesFixedContainingBlock(ancestor)
    );
  }
  return true;
}

// Walks the containing-block chain rather than the DOM chain, because only those
// ancestors clip a box or carry it along when they scroll. Shadow roots and slots
// are crossed through the flat tree.
function* containingAncestors(element: Element): Generator<StyledElement> {
  let position = getComputedStyle(element).position;
  for (
    let ancestor = parentInFlatTree(element);
    ancestor && ancestor !== document.documentElement;
    ancestor = parentInFlatTree(ancestor)
  ) {
    const style = getComputedStyle(ancestor);
    if (!containsBox(position, style)) continue;
    yield { element: ancestor, style };
    position = style.position;
  }
}

// With a visible root overflow, the body's overflow applies to the viewport instead.
function bodyScrollsViewport(): boolean {
  const root = getComputedStyle(document.documentElement);
  return isVisibleOverflow(root.overflowX) && isVisibleOverflow(root.overflowY);
}

function scrollsOn({ element, style }: StyledElement, axis: Axis): boolean {
  if (element === document.body && bodyScrollsViewport()) return false;
  return isUserScrollable(overflowOn(style, axis));
}

function clipsContent({ element, style }: StyledElement): boolean {
  if (element === document.body && bodyScrollsViewport()) return false;
  return !isVisibleOverflow(style.overflowX) || !isVisibleOverflow(style.overflowY);
}

function hasOverflow(element: Element, axis: Axis): boolean {
  return axis === 'x'
    ? element.scrollWidth > element.clientWidth
    : element.scrollHeight > element.clientHeight;
}

function canScroll(element: Element, axis: Axis, delta: number): boolean {
  if (axis === 'x') {
    return delta < 0
      ? element.scrollLeft > 0
      : element.scrollLeft + element.clientWidth < element.scrollWidth;
  }
  return delta < 0
    ? element.scrollTop > 0
    : element.scrollTop + element.clientHeight < element.scrollHeight;
}

/** Elements whose overflow clips `element`, innermost first, including the element itself. */
export function clippingContainersOf(element: Element): Element[] {
  const self = { element, style: getComputedStyle(element) };
  const containers = clipsContent(self) ? [element] : [];
  for (const ancestor of containingAncestors(element)) {
    if (clipsContent(ancestor)) containers.push(ancestor.element);
  }
  return containers;
}

/** The padding box in viewport coordinates, which is the area overflow clips to. */
export function clientBox(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left + element.clientLeft,
    top: rect.top + element.clientTop,
    width: element.clientWidth,
    height: element.clientHeight,
  };
}

/** How far a point lies outside a box, or 0 when it is inside. */
export function distanceOutside(box: Box, x: number, y: number): number {
  return Math.max(
    box.left - x,
    x - (box.left + box.width),
    box.top - y,
    y - (box.top + box.height),
    0
  );
}

export function expandBox(box: Box, by: number): Box {
  return {
    left: box.left - by,
    top: box.top - by,
    width: box.width + by * 2,
    height: box.height + by * 2,
  };
}

/** The innermost page element at a point, looking into open shadow roots. */
export function pageElementAtPoint(x: number, y: number): Element | undefined {
  let element = document.elementFromPoint?.(x, y) ?? null;
  while (element?.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint?.(x, y);
    if (!inner || inner === element) break;
    element = inner;
  }
  if (!element || element === document.documentElement) return undefined;
  if (element === document.body && bodyScrollsViewport()) return undefined;
  return element;
}

/** Children as rendered: an open shadow root's, or the flattened elements a slot shows */
function flatChildren(element: Element): Element[] {
  if (element.localName === 'slot') {
    return (element as HTMLSlotElement).assignedElements({ flatten: true });
  }
  return Array.from((element.shadowRoot ?? element).children);
}

/** Positioned boxes paint by z-index above the normal flow, negative z-index below it. */
function paintLayer(style: CSSStyleDeclaration): number {
  if (style.position === 'static') return 0;
  const zIndex = parseInt(style.zIndex, 10) || 0;
  return zIndex < 0 ? zIndex : zIndex + 1;
}

function topmostAt(
  element: Element,
  style: CSSStyleDeclaration,
  x: number,
  y: number
): Element | undefined {
  if (style.display === 'none' || element.matches('[data-bugpin-exclude],[inert]')) {
    return undefined;
  }
  const rect = element.getBoundingClientRect();
  const inside = x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  // Content an overflow container clips, such as scrolled-out rows, is not under the point.
  if (inside || (isVisibleOverflow(style.overflowX) && isVisibleOverflow(style.overflowY))) {
    // Later siblings paint above earlier ones; the sort is stable, so the layer decides first.
    const children = flatChildren(element)
      .map((child) => ({ child, style: getComputedStyle(child) }))
      .reverse()
      .sort((a, b) => paintLayer(b.style) - paintLayer(a.style));
    for (const candidate of children) {
      const hit = topmostAt(candidate.child, candidate.style, x, y);
      if (hit) return hit;
    }
  }
  return inside && style.visibility === 'visible' && style.pointerEvents !== 'none'
    ? element
    : undefined;
}

/**
 * The topmost element of `root`'s flat tree at a point, found by geometry rather than by the
 * browser's hit testing, which skips inert content. It follows open shadow roots and slots, skips
 * excluded and inert subtrees, hidden and `pointer-events: none` boxes and clipped overflow, and
 * approximates paint order by z-index and document order between siblings.
 */
export function elementInTreeAtPoint(root: Element, x: number, y: number): Element | undefined {
  return topmostAt(root, getComputedStyle(root), x, y);
}

/**
 * Resolves which scroller a wheel delta on one axis belongs to, following the
 * browser's chaining rules: the innermost container that can still move, unless an
 * exhausted container stops chaining with `overscroll-behavior`.
 */
export function wheelTarget(start: Element | undefined, axis: Axis, delta: number): WheelTarget {
  if (!start) return 'viewport';
  const chain = [{ element: start, style: getComputedStyle(start) }, ...containingAncestors(start)];
  for (const candidate of chain) {
    if (!scrollsOn(candidate, axis)) continue;
    if (canScroll(candidate.element, axis, delta)) return candidate.element;
    const overscroll =
      axis === 'x' ? candidate.style.overscrollBehaviorX : candidate.style.overscrollBehaviorY;
    if (overscroll && overscroll !== 'auto' && hasOverflow(candidate.element, axis)) {
      return 'blocked';
    }
  }
  return 'viewport';
}

/** Whether the user, not only script, can scroll the viewport on an axis. */
export function viewportScrolls(axis: Axis): boolean {
  const root = getComputedStyle(document.documentElement);
  const source = bodyScrollsViewport() ? getComputedStyle(document.body) : root;
  const overflow = overflowOn(source, axis);
  return overflow !== 'hidden' && overflow !== 'clip';
}
