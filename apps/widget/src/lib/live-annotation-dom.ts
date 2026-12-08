import { closestAcrossShadow, elementInTreeAtPoint } from './page-geometry';

/** Marks the pass UI that takes pointer input: the bar, the pins and the note input. */
const LIVE_ANNOTATION_UI_ATTRIBUTE = 'data-live-annotation-ui';

const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';
const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'Spacebar',
]);

function isElementNode(node: EventTarget): node is Element {
  return (node as Node).nodeType === 1;
}

export function isLiveAnnotationUiEvent(event: Event): boolean {
  return event
    .composedPath()
    .some((node) => isElementNode(node) && node.hasAttribute(LIVE_ANNOTATION_UI_ATTRIBUTE));
}

/** Controls the browser itself activates with Space instead of scrolling the page */
const NATIVE_SPACE_CONTROL_SELECTOR = 'button, summary';

/** Controls whose script may activate them with Space; the browser does nothing for them */
const ARIA_SPACE_CONTROL_SELECTOR = [
  '[role="button"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
].join(', ');

/**
 * Whether a key goes into text the reporter is editing: a form field, or content that is
 * actually editable. `contenteditable="false"` is not, and the nearest such attribute decides.
 */
export function isTextEntryTarget(event: Event): boolean {
  const target = event.composedPath()[0];
  if (!target || !isElementNode(target)) return false;
  if (target.closest('input, textarea, select')) return true;
  const { isContentEditable } = target as Partial<HTMLElement>;
  if (typeof isContentEditable === 'boolean') return isContentEditable;
  const editable = target.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable')?.toLowerCase() !== 'false';
}

function isSpace(event: KeyboardEvent): boolean {
  return event.key === ' ' || event.key === 'Spacebar';
}

/** The kind of control Space was pressed on, if any */
function spaceControl(event: KeyboardEvent): 'native' | 'aria' | null {
  const target = event.composedPath()[0];
  if (!target || !isElementNode(target)) return null;
  if (target.closest(NATIVE_SPACE_CONTROL_SELECTOR)) return 'native';
  return target.closest(ARIA_SPACE_CONTROL_SELECTOR) ? 'aria' : null;
}

/**
 * A key that would scroll the page. Space on a focused control is left to it: a native control
 * activates, and an ARIA control is left to the page's script first (see `isUnhandledAriaSpace`).
 */
export function isScrollKey(event: KeyboardEvent): boolean {
  if (!SCROLL_KEYS.has(event.key)) return false;
  return !isSpace(event) || spaceControl(event) === null;
}

/**
 * Space on an ARIA control that the page's script left unhandled, once it had its turn. The
 * browser would scroll the page for it.
 */
export function isUnhandledAriaSpace(event: KeyboardEvent): boolean {
  return isSpace(event) && !event.defaultPrevented && spaceControl(event) === 'aria';
}

const MODAL_SELECTOR = 'dialog:modal';
const WIDGET_SELECTOR = '[data-bugpin-exclude]';

/**
 * The open shadow roots under `root`, its own included when it is an element, nested ones too,
 * skipping the widget's own subtrees.
 */
export function hostShadowRoots(root: Document | ShadowRoot | Element = document): ShadowRoot[] {
  const roots: ShadowRoot[] = [];
  const elements = Array.from(root.querySelectorAll('*'));
  if (isElementNode(root)) elements.unshift(root);
  for (const element of elements) {
    const shadow = element.shadowRoot;
    if (!shadow || element.matches(WIDGET_SELECTOR)) continue;
    roots.push(shadow, ...hostShadowRoots(shadow));
  }
  return roots;
}

/** The modal dialogs under `root` that are not the widget's own, such as the pass layer's dialog */
function modalsIn(root: Document | ShadowRoot): Element[] {
  return Array.from(root.querySelectorAll(MODAL_SELECTOR)).filter(
    (dialog) => !dialog.closest(WIDGET_SELECTOR)
  );
}

function hasModalIn(root: Document | ShadowRoot): boolean {
  return modalsIn(root).length > 0;
}

/**
 * Whether the host page shows a `<dialog>` opened with `showModal()`, which makes the rest inert.
 * Open shadow roots of the page count as well. The widget's own dialogs, in its shadow root or
 * marked as excluded, never count as the host's. A caller that already has the shadow roots
 * passes them in.
 */
export function hasHostModal(shadowRoots?: readonly ShadowRoot[]): boolean {
  try {
    return hasModalIn(document) || (shadowRoots ?? hostShadowRoots()).some(hasModalIn);
  } catch {
    // Engines without :modal support have no way to report a modal dialog.
    return false;
  }
}

/**
 * The host element at a point while the pass layer is a modal dialog of its own. That dialog makes
 * the host page inert, so the browser's hit testing finds nothing there, and the host's modal
 * dialogs are searched by geometry instead, the last one in the document first.
 */
export function hostModalElementAtPoint(x: number, y: number): Element | undefined {
  let dialogs: Element[] = [];
  try {
    dialogs = modalsIn(document);
    if (!dialogs.length) dialogs = hostShadowRoots().flatMap(modalsIn);
  } catch {
    // Engines without :modal support have no way to report a modal dialog.
  }
  for (const dialog of dialogs.reverse()) {
    const element = elementInTreeAtPoint(dialog, x, y);
    if (element) return element;
  }
  return undefined;
}

/** Where a mouse, pointer or touch event happened, in viewport CSS pixels. */
export function eventPoint(event: Event): { x: number; y: number } | null {
  const mouse = event as Partial<MouseEvent>;
  if (typeof mouse.clientX === 'number' && typeof mouse.clientY === 'number') {
    return { x: mouse.clientX, y: mouse.clientY };
  }
  const touch = (event as Partial<TouchEvent>).changedTouches?.[0];
  return touch ? { x: touch.clientX, y: touch.clientY } : null;
}

/**
 * The bar control under a point, found by its bounding rect. A host modal dialog makes the pass bar
 * inert, so the browser no longer targets it and only the position tells that it was pressed.
 */
export function controlAtPoint(
  container: Element | null,
  x: number,
  y: number
): HTMLButtonElement | null {
  if (!container) return null;
  for (const control of Array.from(container.querySelectorAll('button'))) {
    const rect = control.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return control;
  }
  return null;
}

/**
 * The URL a click would navigate this page to, or null when it stays on the page or opens
 * another browsing context (new tab, download, modifier keys).
 */
export function navigationTarget(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const origin = event.composedPath()[0];
  if (!origin || !isElementNode(origin)) return null;
  const link = closestAcrossShadow(origin, 'a[href], area[href], a[*|href]');
  if (!link || link.hasAttribute('download')) return null;
  // SVG links expose href as an SVGAnimatedString, so the attribute is read instead.
  const href = link.getAttribute('href') ?? link.getAttributeNS(XLINK_NAMESPACE, 'href');
  if (href === null) return null;
  // Without a target of its own, an HTML link opens where the document's <base target> says.
  // SVG links have no such fallback.
  const baseTarget =
    link.namespaceURI === XHTML_NAMESPACE
      ? document.querySelector('base[target]')?.getAttribute('target')
      : undefined;
  const target = (link.getAttribute('target') ?? baseTarget)?.trim().toLowerCase();
  if (target && target !== '_self' && target !== '_top' && target !== '_parent') return null;
  let url: URL;
  try {
    url = new URL(href, link.baseURI || window.location.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url.href === window.location.href ? null : url.href;
}

/** The path of a pass URL, shown when the reporter has to go back to it. */
export function passPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}
