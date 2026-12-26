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

export interface VisualViewportBox extends Box {
  scale: number;
}

/**
 * What the reporter sees, in viewport CSS pixels. On a phone, panning and pinch-zoom move it
 * inside the layout viewport, which element boxes and pointer events are measured in.
 */
export function visualViewportBox(): VisualViewportBox {
  const visual = window.visualViewport;
  if (!visual) {
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight, scale: 1 };
  }
  const { offsetLeft: left, offsetTop: top, width, height, scale } = visual;
  // A desktop browser can report sub-pixel offsets and a scale just off 1 for an unmoved one.
  const moved = Math.abs(left) > 1 || Math.abs(top) > 1 || Math.abs(scale - 1) > 0.01;
  return moved ? { left, top, width, height, scale } : { left: 0, top: 0, width, height, scale: 1 };
}

/**
 * How far the visible capture moves from the window's scroll position to show what the reporter
 * sees. On each axis where the visual viewport lies outside the viewport box, the capture starts
 * at the visual viewport instead, so a panned page wider than the screen is captured where it was.
 */
export function visualViewportOffset(): { x: number; y: number } {
  const { width, height } = viewportBox();
  const visual = visualViewportBox();
  // A pixel of tolerance, as the visual viewport reports fractional sizes. A right-to-left page
  // can show it at a negative offset.
  const outside = (start: number, size: number, box: number) =>
    start < -1 || start + size > box + 1;
  return {
    x: outside(visual.left, visual.width, width) ? visual.left : 0,
    y: outside(visual.top, visual.height, height) ? visual.top : 0,
  };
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
  const slot = element as HTMLSlotElement;
  if (typeof slot.assignedElements === 'function') return slot.assignedElements({ flatten: true });
  return Array.from((element.shadowRoot ?? element).children);
}

/** Whether a box starts a stacking context of its own without a z-index */
function stacksWithoutZIndex(style: CSSStyleDeclaration): boolean {
  return (
    style.position === 'fixed' ||
    style.position === 'sticky' ||
    parseFloat(style.opacity) < 1 ||
    style.isolation === 'isolate' ||
    (style.mixBlendMode || 'normal') !== 'normal' ||
    isSet(style.clipPath) ||
    establishesFixedContainingBlock(style)
  );
}

/**
 * Where a box paints: for each stacking context from the outermost, its layer there and its tree
 * order. Lexical order of these keys is paint order, and a box paints above its ancestors.
 */
type PaintKey = number[];

function paintsAbove(a: PaintKey, b: PaintKey): boolean {
  for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return a.length > b.length;
}

interface PaintSearch {
  x: number;
  y: number;
  order: number;
  hit?: { element: Element; key: PaintKey };
}

function containsPoint(element: Element, { x, y }: PaintSearch): boolean {
  const rect = element.getBoundingClientRect();
  return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
}

/**
 * Visits a box and its flat-tree descendants and keeps the topmost box at the point. `context` is
 * the key of the enclosing stacking context. `flow` is the key flow content paints under: that
 * context's, or the nearest positioned ancestor's in it, which paints its flow content as one unit.
 */
function searchPaint(
  search: PaintSearch,
  element: Element,
  parentDisplay: string,
  context: PaintKey,
  flow: PaintKey
): void {
  // A missed leaf needs no style or paint key. Slots and shadow hosts can still have
  // overflowing descendants even when they have no element children of their own.
  const leaf =
    !element.firstElementChild && !element.shadowRoot && !('assignedElements' in element);
  if (leaf && !containsPoint(element, search)) return;

  const style = getComputedStyle(element);
  if (style.display === 'none' || element.matches('[data-bugpin-exclude],[inert]')) return;
  const positioned = style.position !== 'static';
  // z-index applies to positioned boxes and to flex and grid items.
  const zIndex =
    positioned || /flex|grid/.test(parentDisplay) ? parseInt(style.zIndex, 10) : Number.NaN;
  const stacks = !isNaN(zIndex) || stacksWithoutZIndex(style);
  const ownsLayer = positioned || stacks;
  // Negative z-index paints below the flow, positioned boxes and stacking contexts without a
  // z-index above it, and positive z-index above those.
  const layer = isNaN(zIndex) ? (ownsLayer ? 1 : 0) : zIndex < 0 ? zIndex : zIndex + 1;
  const key = [...(ownsLayer ? context : flow), layer, search.order++];
  const inside = leaf || containsPoint(element, search);
  if (
    inside &&
    style.visibility === 'visible' &&
    style.pointerEvents !== 'none' &&
    (!search.hit || paintsAbove(key, search.hit.key))
  ) {
    search.hit = { element, key };
  }
  if (leaf) return;
  // Content an overflow container clips, such as scrolled-out rows, is not under the point.
  if (!inside && !(isVisibleOverflow(style.overflowX) && isVisibleOverflow(style.overflowY))) {
    return;
  }
  // A box without one of its own leaves its children in its parent's flex or grid layout.
  const display = style.display === 'contents' ? parentDisplay : style.display;
  for (const child of flatChildren(element)) {
    searchPaint(search, child, display, stacks ? key : context, ownsLayer ? key : flow);
  }
}

/**
 * The topmost element of `root`'s flat tree at a point, found by geometry rather than by the
 * browser's hit testing, which skips inert content. It follows open shadow roots and slots, skips
 * excluded and inert subtrees, hidden and `pointer-events: none` boxes and clipped overflow, and
 * orders boxes by the stacking contexts, z-index layers and tree order they paint in.
 */
export function elementInTreeAtPoint(root: Element, x: number, y: number): Element | undefined {
  const search: PaintSearch = { x, y, order: 0 };
  searchPaint(search, root, '', [], []);
  return search.hit?.element;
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
