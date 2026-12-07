import { useLayoutEffect, useRef } from 'preact/hooks';
import { controlAtPoint, eventPoint, hasHostModal } from '../lib/live-annotation-dom.js';

/** How long a press may take to produce its click; after that a click is a new one */
const OWNED_PRESS_MS = 600;

const MOUSE_EVENTS = ['mousedown', 'mouseup', 'auxclick', 'contextmenu'] as const;
const TOUCH_EVENTS = ['touchstart', 'touchend', 'touchcancel'] as const;

/** Finds the inert bar control under a `pointerdown`, or null when the press is not the bar's */
type ControlFinder = (event: PointerEvent) => HTMLButtonElement | null;

/** A press whose `pointerdown` landed on an inert bar control. Its events are the bar's. */
interface OwnedPress {
  pointerId: number;
  control: HTMLButtonElement;
  /** Only the primary button activates the control */
  primary: boolean;
  activated: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * One listener set on `window` for every pass, with one record of the owned press. It lives
 * while a pass is mounted or a press is owned, so the events of a press that removed its
 * control, the bar or the whole pass are still kept from the host page.
 */
const presses = {
  target: null as Window | null,
  finders: [] as ControlFinder[],
  owned: null as OwnedPress | null,
  /** True while a control runs its own click, which must reach the control */
  activating: false,
};

function stopEvent(event: Event): void {
  if (event.cancelable) event.preventDefault();
  event.stopImmediatePropagation();
}

function isOwned(event: PointerEvent): boolean {
  return presses.owned?.pointerId === event.pointerId;
}

function isOver(control: Element, event: Event): boolean {
  const point = eventPoint(event);
  if (!point || !control.isConnected) return false;
  const rect = control.getBoundingClientRect();
  return (
    point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
  );
}

function releaseOwnedPress(): void {
  if (presses.owned) clearTimeout(presses.owned.timer);
  presses.owned = null;
}

function endOwnedPress(): void {
  releaseOwnedPress();
  uninstallWhenIdle();
}

function activate(control: HTMLButtonElement): void {
  presses.activating = true;
  try {
    // click() does nothing on a disabled control, so Done and Undo keep their disabled state.
    control.click();
  } finally {
    presses.activating = false;
  }
}

function handlePointerDown(event: PointerEvent): void {
  // A new press ends the previous one, whose click may never come.
  releaseOwnedPress();
  const finder = presses.finders[presses.finders.length - 1];
  const control = finder?.(event) ?? null;
  if (!control) {
    uninstallWhenIdle();
    return;
  }
  stopEvent(event);
  presses.owned = {
    pointerId: event.pointerId,
    control,
    primary: event.button === 0 && event.isPrimary,
    activated: false,
    timer: setTimeout(endOwnedPress, OWNED_PRESS_MS),
  };
}

function handlePointerMove(event: PointerEvent): void {
  if (isOwned(event)) event.stopImmediatePropagation();
}

function handlePointerUp(event: PointerEvent): void {
  const owned = presses.owned;
  if (!owned || !isOwned(event)) return;
  stopEvent(event);
  if (owned.primary && !owned.activated && isOver(owned.control, event)) {
    owned.activated = true;
    activate(owned.control);
  }
}

function handlePointerCancel(event: PointerEvent): void {
  if (isOwned(event)) event.stopImmediatePropagation();
}

function handleMouse(event: MouseEvent): void {
  if (!presses.owned || presses.activating) return;
  stopEvent(event);
  // A middle or right press ends with auxclick: no click follows it.
  if (event.type === 'auxclick') endOwnedPress();
}

// Touch events are stopped but not canceled: canceling them would cancel the press.
function handleTouch(event: TouchEvent): void {
  if (presses.owned) event.stopImmediatePropagation();
}

/**
 * Whether a pointer produced the click. Keyboard and script clicks never belong to a press.
 * Where click is a PointerEvent, those have pointerId -1 and no pointerType; Chromium sends a
 * touch tap's click with detail 0, so detail only decides where click is a plain MouseEvent.
 */
function isPointerClick(event: MouseEvent): boolean {
  const { pointerId, pointerType } = event as Partial<PointerEvent>;
  if (typeof pointerId === 'number') return pointerId !== -1 && pointerType !== '';
  return event.detail > 0;
}

function handleClick(event: MouseEvent): void {
  if (!presses.owned || presses.activating || !isPointerClick(event)) return;
  stopEvent(event);
  endOwnedPress();
}

function handleKeyDown(): void {
  if (presses.owned) endOwnedPress();
}

function listen(target: Window, add: boolean): void {
  const method = add ? target.addEventListener : target.removeEventListener;
  const on = <K extends keyof WindowEventMap>(
    type: K,
    listener: (event: WindowEventMap[K]) => void
  ) => method.call(target, type, listener as EventListener, true);
  on('pointerdown', handlePointerDown);
  on('pointermove', handlePointerMove);
  on('pointerup', handlePointerUp);
  on('pointercancel', handlePointerCancel);
  MOUSE_EVENTS.forEach((type) => on(type, handleMouse));
  TOUCH_EVENTS.forEach((type) => on(type, handleTouch));
  on('click', handleClick);
  on('keydown', handleKeyDown);
}

function install(): void {
  if (presses.target === window) return;
  // A new window (tests) starts from nothing.
  if (presses.target) listen(presses.target, false);
  releaseOwnedPress();
  presses.target = window;
  listen(window, true);
}

function uninstallWhenIdle(): void {
  if (!presses.target || presses.finders.length || presses.owned) return;
  listen(presses.target, false);
  presses.target = null;
}

function retain(finder: ControlFinder): () => void {
  install();
  presses.finders.push(finder);
  return () => {
    presses.finders = presses.finders.filter((candidate) => candidate !== finder);
    uninstallWhenIdle();
  };
}

/**
 * Keeps the pass bar usable under a host modal dialog, which makes every popover inert, the bar
 * included. A press belongs to the bar if, and only if, its `pointerdown` lands on an inert bar
 * control. Every event of that press is kept from the host page, wherever it ends and whether
 * or not the control still exists, and a primary press that ends over its control activates it
 * once. Every other press is left alone. The listeners are added in a layout effect, so they
 * run before the pass's own `window` listeners.
 */
export function useInertBarPresses(
  barRef: { current: Element | null },
  layerIsModal: boolean,
  enabled: boolean
): void {
  const stateRef = useRef({ layerIsModal, enabled });
  stateRef.current = { layerIsModal, enabled };

  useLayoutEffect(
    () =>
      retain((event) => {
        const { layerIsModal: modal, enabled: active } = stateRef.current;
        const bar = barRef.current;
        if (!active || modal || !bar || !hasHostModal()) return null;
        const point = eventPoint(event);
        return point ? controlAtPoint(bar, point.x, point.y) : null;
      }),
    [barRef]
  );
}
