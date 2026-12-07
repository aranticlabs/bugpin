import { useEffect, useRef } from 'preact/hooks';
import { controlAtPoint, eventPoint, hasHostModal } from '../lib/live-annotation-dom.js';

interface Press {
  pointerId: number;
  control: HTMLButtonElement;
}

/**
 * The bar control a press lands on while a host modal dialog makes the pass bar inert, or null.
 * `layerIsModal` is true while the pass shows its own modal dialog, which keeps the bar usable.
 */
export function inertBarControl(
  bar: Element | null,
  layerIsModal: boolean,
  event: Event
): HTMLButtonElement | null {
  if (layerIsModal || !bar || !hasHostModal()) return null;
  const point = eventPoint(event);
  return point ? controlAtPoint(bar, point.x, point.y) : null;
}

/** How long a press may take to produce its click, after which a click is a new one */
const TRAILING_CLICK_MS = 600;

/** True while a bar control runs its own click, which must reach the control. */
let activating = false;
/** Counts presses on the page, so a guard can tell its own click from a later press's. */
let pressCount = 0;
let pressTrackerTarget: Window | null = null;
/** The press whose trailing click is being absorbed, if any */
let absorbedPress: number | null = null;

/**
 * Whether a click is the trailing click of a press on an inert bar control. Listeners that
 * were added before the guard see it first, so they use this to leave it alone.
 */
export function isTrailingBarClick(event: Event): boolean {
  return event.type === 'click' && !activating && absorbedPress === pressCount;
}

/**
 * Counts every `pointerdown` on `window`. It must run before the pass listeners, which stop
 * propagation, so it is installed during the first render of a pass, before any effect, and is
 * never removed.
 */
export function trackPresses(): void {
  if (pressTrackerTarget === window) return;
  pressTrackerTarget = window;
  window.addEventListener(
    'pointerdown',
    () => {
      pressCount += 1;
    },
    true
  );
}

function stopEvent(event: Event): void {
  if (event.cancelable) event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * Keeps the `mouseup` and `click` that follow a press from reaching the host page. Activating a
 * control can remove it, the bar or the whole pass before the browser sends them, so this
 * listener relies on none of them. The browser does not always send a click (Chromium skips it
 * when the press opened a modal dialog), so the guard ends with the first swallowed click, the
 * next press, or after a moment, and a later press on the page is never lost.
 */
function absorbTrailingClick(): void {
  const press = pressCount;
  absorbedPress = press;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (absorbedPress === press) absorbedPress = null;
    window.removeEventListener('mouseup', absorbMouseUp, true);
    window.removeEventListener('click', absorbClick, true);
    if (timer !== undefined) clearTimeout(timer);
  };
  function absorbMouseUp(event: MouseEvent) {
    if (pressCount !== press) stop();
    else if (!activating) stopEvent(event);
  }
  function absorbClick(event: MouseEvent) {
    if (activating) return;
    if (pressCount === press) stopEvent(event);
    stop();
  }
  window.addEventListener('mouseup', absorbMouseUp, true);
  window.addEventListener('click', absorbClick, true);
  timer = setTimeout(stop, TRAILING_CLICK_MS);
}

function activate(control: HTMLButtonElement): void {
  activating = true;
  try {
    // click() does nothing on a disabled control, so Done and Undo keep their disabled state.
    control.click();
  } finally {
    activating = false;
  }
}

/**
 * Keeps the pass bar usable under a host modal dialog, which makes every popover inert, the bar
 * included. A press over a bar control is canceled on `window` in the capture phase, so the host
 * dialog never sees it, and the control is activated when the press ends over it. Presses
 * anywhere else belong to the host dialog and pass through untouched.
 */
export function useInertBarPresses(
  barRef: { current: Element | null },
  layerIsModal: boolean,
  enabled: boolean
): void {
  const pressRef = useRef<Press | null>(null);

  useEffect(() => {
    if (!enabled || layerIsModal) return;
    const controlFor = (event: Event) => inertBarControl(barRef.current, false, event);

    const handlePointerDown = (event: PointerEvent) => {
      const control = controlFor(event);
      if (!control) return;
      stopEvent(event);
      // Other buttons are kept from the page too, but only the primary one activates a control.
      if (event.button === 0 && event.isPrimary) {
        pressRef.current = { pointerId: event.pointerId, control };
      }
    };

    const handlePointerUp = (event: PointerEvent) => {
      const press = pressRef.current;
      if (!press || press.pointerId !== event.pointerId) {
        if (controlFor(event)) stopEvent(event);
        return;
      }
      pressRef.current = null;
      stopEvent(event);
      // The click of a press that ended off the control goes to the page under it as well.
      absorbTrailingClick();
      if (controlFor(event) === press.control) activate(press.control);
    };

    const handlePointerCancel = () => {
      pressRef.current = null;
    };

    // Compatibility mouse events and other buttons' events would otherwise reach the host dialog
    // under the bar. The click that activates the control passes.
    const swallow = (event: MouseEvent) => {
      if (!activating && controlFor(event)) stopEvent(event);
    };
    // Touch events are only kept from host listeners: canceling them would cancel the press.
    const swallowTouch = (event: TouchEvent) => {
      if (controlFor(event)) event.stopImmediatePropagation();
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);
    window.addEventListener('mousedown', swallow, true);
    window.addEventListener('mouseup', swallow, true);
    window.addEventListener('click', swallow, true);
    window.addEventListener('auxclick', swallow, true);
    window.addEventListener('contextmenu', swallow, true);
    window.addEventListener('touchstart', swallowTouch, true);
    window.addEventListener('touchend', swallowTouch, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
      window.removeEventListener('mousedown', swallow, true);
      window.removeEventListener('mouseup', swallow, true);
      window.removeEventListener('click', swallow, true);
      window.removeEventListener('auxclick', swallow, true);
      window.removeEventListener('contextmenu', swallow, true);
      window.removeEventListener('touchstart', swallowTouch, true);
      window.removeEventListener('touchend', swallowTouch, true);
      pressRef.current = null;
    };
  }, [barRef, enabled, layerIsModal]);
}
