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

function stopEvent(event: Event): void {
  if (event.cancelable) event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * Keeps the pass bar usable under a host modal dialog, which makes every popover inert, the bar
 * included. A press over a bar control is cancelled on `window` in the capture phase, so the host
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
      pressRef.current = { pointerId: event.pointerId, control };
    };

    const handlePointerUp = (event: PointerEvent) => {
      const press = pressRef.current;
      if (!press || press.pointerId !== event.pointerId) {
        if (controlFor(event)) stopEvent(event);
        return;
      }
      pressRef.current = null;
      stopEvent(event);
      // click() does nothing on a disabled control, so Done and Undo keep their disabled state.
      if (controlFor(event) === press.control) press.control.click();
    };

    const handlePointerCancel = () => {
      pressRef.current = null;
    };

    // Compatibility mouse events and the click a press produces would otherwise reach the host
    // dialog under the bar. The click that activates the control is not trusted and passes.
    const swallow = (event: MouseEvent) => {
      if (event.isTrusted && controlFor(event)) stopEvent(event);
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
    window.addEventListener('touchstart', swallowTouch, true);
    window.addEventListener('touchend', swallowTouch, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
      window.removeEventListener('mousedown', swallow, true);
      window.removeEventListener('mouseup', swallow, true);
      window.removeEventListener('click', swallow, true);
      window.removeEventListener('touchstart', swallowTouch, true);
      window.removeEventListener('touchend', swallowTouch, true);
      pressRef.current = null;
    };
  }, [barRef, enabled, layerIsModal]);
}
