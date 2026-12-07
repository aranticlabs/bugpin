import { closestAcrossShadow } from './page-geometry';

/** Marks the pass UI that takes pointer input: the bar, the pins and the note input. */
const LIVE_ANNOTATION_UI_ATTRIBUTE = 'data-live-annotation-ui';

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

export function isScrollKey(event: KeyboardEvent): boolean {
  return SCROLL_KEYS.has(event.key);
}

/** Whether the host page shows a `<dialog>` opened with `showModal()`, which makes the rest inert. */
export function hasHostModal(): boolean {
  try {
    return document.querySelector('dialog:modal') !== null;
  } catch {
    // Engines without :modal support have no way to report a modal dialog.
    return false;
  }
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
  const link = closestAcrossShadow(origin, 'a[href], area[href]') as HTMLAnchorElement | null;
  if (!link || link.hasAttribute('download')) return null;
  const target = link.getAttribute('target')?.trim().toLowerCase();
  if (target && target !== '_self' && target !== '_top' && target !== '_parent') return null;
  let url: URL;
  try {
    url = new URL(link.href, window.location.href);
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
