import { useLayoutEffect, useRef } from 'preact/hooks';
import {
  controlAtPoint,
  eventPoint,
  hasHostModal,
  isLiveAnnotationUiEvent,
} from '../lib/live-annotation-dom.js';

/** How long a released press may take to produce its click; after that a click is a new one */
const TRAILING_CLICK_MS = 600;
/** The right mouse button, whose press ends with contextmenu rather than auxclick on Windows */
const SECONDARY_BUTTON = 2;

const MOUSE_EVENTS = ['mousedown', 'mousemove', 'mouseup', 'auxclick', 'contextmenu'] as const;
const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
/**
 * The events of a press that host outside-click handlers listen to, in order, and
 * `pointercancel`, which ends a press without being kept from the page
 */
const PRESS_EVENTS = [
  'pointerdown',
  'mousedown',
  'touchstart',
  'pointerup',
  'pointercancel',
  'mouseup',
  'touchend',
  'click',
] as const;
/** The pass UI handles these itself, so it gets a copy of them */
const FORWARDED_EVENTS = new Set<string>(['pointerdown', 'pointerup', 'click']);
/** What the pass UI reads from a forwarded event */
const FORWARDED_FIELDS = [
  'bubbles',
  'cancelable',
  'view',
  'detail',
  'screenX',
  'screenY',
  'clientX',
  'clientY',
  'button',
  'buttons',
  'ctrlKey',
  'shiftKey',
  'altKey',
  'metaKey',
  'pointerId',
  'pointerType',
  'isPrimary',
] as const;

/** Finds the inert bar control under a `pointerdown`, or null when the press is not the bar's */
type ControlFinder = (event: PointerEvent) => HTMLButtonElement | null;

/** A press whose `pointerdown` landed on the pass UI. Its events are the UI's wherever they end. */
interface UiPress {
  pointerId: number;
  pointerType: string;
  released: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** A press whose `pointerdown` landed on an inert bar control. Its events are the bar's. */
interface OwnedPress {
  pointerId: number;
  /** Touch events belong to the press only when a finger made it */
  pointerType: string;
  control: HTMLButtonElement;
  /** Only the main button activates the control */
  mainButton: boolean;
  activated: boolean;
  /** A press that is still down has no timeout; release starts the wait for its click. */
  released: boolean;
  timer?: ReturnType<typeof setTimeout>;
  /** Where the press went down, to tell its touch from fingers that landed with it */
  point: { x: number; y: number };
  /** The touch of a touch press, so other fingers' touch events are left alone */
  touchId?: number;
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
  /** The last press that went down on the pass UI, until its click or a moment after release */
  ui: null as UiPress | null,
  /** The copy of a press event that the pass UI is handling */
  copy: null as Event | null,
};

function stopEvent(event: Event): void {
  if (event.cancelable) event.preventDefault();
  event.stopImmediatePropagation();
}

function isOwned(event: PointerEvent): boolean {
  return presses.owned?.pointerId === event.pointerId;
}

/**
 * A modal makes the rest of the page inert. A browser press on ordinary content outside
 * a dialog therefore cannot be an inert bar press. Look through open shadow roots in the
 * original path, keeping the fallback for root targets and events dispatched by script.
 */
function couldTargetHostModal(event: PointerEvent): boolean {
  if (!event.isTrusted) return true;
  const path = event.composedPath();
  const target = path[0];
  return (
    target === document.documentElement ||
    target === document.body ||
    path.some((node) => (node as Element).localName === 'dialog')
  );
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
  if (presses.owned?.timer !== undefined) clearTimeout(presses.owned.timer);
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

function release(owned: OwnedPress): void {
  owned.released = true;
  if (owned.timer === undefined) owned.timer = setTimeout(endOwnedPress, TRAILING_CLICK_MS);
}

function handlePointerDown(event: PointerEvent): void {
  // Another pointer while an owned press is down (a second finger, a finger during a mouse or
  // pen press) belongs to the page and changes nothing.
  if (presses.owned && !presses.owned.released && event.pointerId !== presses.owned.pointerId) {
    return;
  }
  // A new press ends the previous one, whose click may never come.
  releaseOwnedPress();
  const finder = presses.finders[presses.finders.length - 1];
  const control = event.isPrimary ? (finder?.(event) ?? null) : null;
  if (!control) {
    uninstallWhenIdle();
    return;
  }
  stopEvent(event);
  presses.owned = {
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    control,
    mainButton: event.button === 0,
    activated: false,
    released: false,
    point: { x: event.clientX, y: event.clientY },
  };
}

/** The moves of an owned press while it is down. Later moves are hovers for the page. */
function handlePointerMove(event: PointerEvent): void {
  if (isOwned(event) && !presses.owned?.released) event.stopImmediatePropagation();
}

function handlePointerUp(event: PointerEvent): void {
  const owned = presses.owned;
  if (!owned || !isOwned(event)) return;
  stopEvent(event);
  release(owned);
  if (owned.mainButton && !owned.activated && isOver(owned.control, event)) {
    owned.activated = true;
    activate(owned.control);
  }
}

function handlePointerCancel(event: PointerEvent): void {
  const owned = presses.owned;
  if (!owned || !isOwned(event)) return;
  event.stopImmediatePropagation();
  release(owned);
}

/**
 * Whether a contextmenu during a held touch press is that press's long press rather than another
 * mouse's right click. Where contextmenu is a PointerEvent its pointer type says so; elsewhere a
 * long press opens it over the pressed control.
 */
function isLongPressMenu(event: MouseEvent, owned: OwnedPress): boolean {
  if (event.type !== 'contextmenu') return false;
  const { pointerType } = event as Partial<PointerEvent>;
  if (pointerType) return pointerType === 'touch';
  return isOver(owned.control, event);
}

function handleMouse(event: MouseEvent): void {
  const owned = presses.owned;
  if (!owned || presses.activating) return;
  // A touch press makes its compatibility mouse events after its release, so mouse events while
  // it is down come from another mouse and are the page's. Only a long press's contextmenu is
  // its own. A mouse or pen press moves while it is down; later moves are hovers for the page.
  if (owned.pointerType === 'touch') {
    if (!owned.released && !isLongPressMenu(event, owned)) return;
  } else if (event.type === 'mousemove' && owned.released) {
    return;
  }
  stopEvent(event);
  // No click follows a middle or right press. A middle press ends with auxclick. A right press
  // ends with its contextmenu after release, as on Windows, where auxclick comes first;
  // elsewhere contextmenu comes at press time and the release timeout ends it.
  const ends =
    (event.type === 'auxclick' && event.button !== SECONDARY_BUTTON) ||
    (event.type === 'contextmenu' && owned.released);
  if (ends) endOwnedPress();
}

/** The changed touch nearest to `point`: the press's own when fingers land together */
function nearestTouch(touches: readonly Touch[], point: { x: number; y: number }): Touch {
  const distance = (touch: Touch) => Math.hypot(touch.clientX - point.x, touch.clientY - point.y);
  return touches.reduce((nearest, touch) =>
    distance(touch) < distance(nearest) ? touch : nearest
  );
}

/**
 * Touch events are stopped but not canceled: canceling them would cancel the press. An event
 * is stopped only when every touch it changes is the press's. One that also carries another
 * finger reaches the page, which then sees the bar touch too rather than miss its own finger.
 */
function handleTouch(event: TouchEvent): void {
  const owned = presses.owned;
  if (!owned || owned.pointerType !== 'touch') return;
  const touches = Array.from(event.changedTouches ?? []);
  // The first touchstart after an owned pointerdown carries that press's touch.
  if (
    event.type === 'touchstart' &&
    !owned.released &&
    owned.touchId === undefined &&
    touches.length
  ) {
    owned.touchId = nearestTouch(touches, owned.point).identifier;
  }
  // Without touch identifiers (synthetic events) every touch event counts as the press's.
  if (owned.touchId === undefined || touches.every((touch) => touch.identifier === owned.touchId)) {
    event.stopImmediatePropagation();
  }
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
  // A press makes its click after its release, so a click while it is down is another pointer's.
  if (!presses.owned?.released || presses.activating || !isPointerClick(event)) return;
  stopEvent(event);
  endOwnedPress();
}

/**
 * A key after the release ends the wait for a click that may never come, so the click of the
 * key (Enter, Space) reaches its control. A key during the press (Shift) changes nothing.
 */
function handleKeyDown(): void {
  if (presses.owned?.released) endOwnedPress();
  if (presses.ui?.released) endUiPress();
}

/** A release outside the window never arrives, so a press still down ends when focus leaves. */
function handleBlur(event: FocusEvent): void {
  if (event.target !== presses.target) return;
  endUiPress();
  if (presses.owned && !presses.owned.released) endOwnedPress();
}

function endUiPress(): void {
  if (presses.ui?.timer !== undefined) clearTimeout(presses.ui.timer);
  presses.ui = null;
}

/** Whether an event belongs to the press on the pass UI, and updates that press */
function isUiPressEvent(event: Event, onUi: boolean): boolean {
  const { type } = event;
  const press = presses.ui;
  const { pointerId, pointerType = '' } = event as Partial<PointerEvent>;
  const isDown = press !== null && !press.released;
  if (type === 'pointerdown') {
    // Another finger while a press on the pass UI is down leaves that press alone. The same
    // pointer pressing again ends it, since its release never came (a native context menu).
    if (!isDown || press.pointerId === pointerId) {
      endUiPress();
      if (onUi) presses.ui = { pointerId: pointerId ?? 0, pointerType, released: false };
    }
    return onUi;
  }
  if (type === 'pointerup' || type === 'pointercancel') {
    // The release of a press that went down on the page, such as a Box drag, is the page's.
    if (!press || press.pointerId !== pointerId) return onUi && isDown;
    // No mouseup or click follows a pointercancel.
    if (type === 'pointercancel') endUiPress();
    else if (!press.released) {
      press.released = true;
      press.timer = setTimeout(endUiPress, TRAILING_CLICK_MS);
    }
    return true;
  }
  // A mouse or pen press ends with mouseup wherever the pointer is. A touch press sends its
  // mouse events to the control it touched.
  if (type === 'mouseup') return !!press && (onUi || press.pointerType !== 'touch');
  const ownClick = pointerId === undefined || pointerId === press?.pointerId;
  if (type === 'click' && press?.released && ownClick && isPointerClick(event as MouseEvent)) {
    // A press that ends off the control clicks a common ancestor on the page, once.
    endUiPress();
    return true;
  }
  return onUi;
}

/**
 * Keeps a press on the pass UI from the host page, so a host menu that closes on an outside
 * `pointerdown`, `mousedown` or `click` stays open for the capture. Only a listener on `window`
 * in the capture phase runs before the host's `document` listeners, and stopping the event there
 * also keeps it from the pass UI. The pass UI gets a copy instead, which is not composed and so
 * never leaves the widget's shadow root. Mouse and touch events are only stopped: the pass UI has
 * no listeners for them, and stopping an event keeps its default actions, such as focus. Host
 * listeners on `window` in the capture phase that were added before the pass started run first.
 */
function isolate(event: Event): void {
  const { type } = event;
  if (event === presses.copy) return;
  const onUi = isLiveAnnotationUiEvent(event);
  // pointercancel only ends the press; the page keeps it.
  if (!isUiPressEvent(event, onUi) || type === 'pointercancel') return;
  event.stopImmediatePropagation();
  // A release off the pass UI is only kept from the page.
  if (!onUi || !FORWARDED_EVENTS.has(type)) return;
  const init: Record<string, unknown> = {};
  FORWARDED_FIELDS.forEach((field) => (init[field] = event[field as keyof Event]));
  const copy = new (event.constructor as typeof MouseEvent)(type, init);
  presses.copy = copy;
  try {
    if (!event.composedPath()[0].dispatchEvent(copy)) event.preventDefault();
  } finally {
    presses.copy = null;
  }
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
  on('blur', handleBlur);
  PRESS_EVENTS.forEach((type) => on(type, isolate));
}

function install(): void {
  if (presses.target === window) return;
  // A new window (tests) starts from nothing.
  if (presses.target) listen(presses.target, false);
  releaseOwnedPress();
  presses.finders = [];
  endUiPress();
  presses.target = window;
  listen(window, true);
}

function uninstallWhenIdle(): void {
  if (!presses.target || presses.finders.length || presses.owned) return;
  endUiPress();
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
 * or not the control still exists, and a main-button press that ends over its control activates
 * it once. Every other press is left alone, other fingers of a multi-touch included. The listeners are added in a layout effect, so they
 * run before the pass's own `window` listeners. They also keep every press on the pass UI from
 * the host page (`isolate`), with or without a host modal dialog.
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
        if (!active || modal || !bar) return null;
        // Avoid forcing layout for ordinary page presses. The pass UI handles its own events.
        if (!couldTargetHostModal(event) || isLiveAnnotationUiEvent(event)) return null;
        // Check the buttons first. Looking for a host modal can walk the entire page and
        // its open shadow roots, and only a hit needs the current modal state.
        const point = eventPoint(event);
        const control = point && controlAtPoint(bar, point.x, point.y);
        return control && hasHostModal() ? control : null;
      }),
    [barRef]
  );
}
