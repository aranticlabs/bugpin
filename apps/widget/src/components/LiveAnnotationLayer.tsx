import { ComponentChildren, FunctionComponent, JSX } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Trash2 } from 'lucide-preact';
import { describeElement } from '../capture/element-selector';
import { boxBetween, boxOf, movedPastThreshold, type LiveMark } from '../capture/live-annotation';
import type { EditingNote } from '../hooks/use-live-annotation-pass';
import { useVisualViewport } from '../hooks/use-visual-viewport';
import {
  closestAcrossShadow,
  distanceOutside,
  pageElementAtPoint,
  type Box,
  type VisualViewportBox,
} from '../lib/page-geometry';
import { hostModalElementAtPoint, isLiveAnnotationUiEvent } from '../lib/live-annotation-dom';
import { cn } from '../lib/utils';
import { t } from '../i18n/index.js';
import type {
  LiveAnnotationMode,
  LiveAnnotationTouchTool,
} from '../storage/live-annotation-session';
import { Button, Tooltip } from './ui';
import { LiveAnnotationNote } from './LiveAnnotationNote';

const EXCLUDED_SELECTOR = '[data-bugpin-exclude]';
const PIN_SIZE = 24;
const NOTE_WIDTH = 280;
// Reserve the fully expanded field, action row and two lines of shortcut text.
const NOTE_WITH_TOOLTIP_HEIGHT = 240;
const VIEWPORT_MARGIN = 8;
const ROOT_CLASS =
  'fixed inset-0 z-top m-0 h-full max-h-none w-full max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:pointer-events-none backdrop:bg-transparent';
const HOST_MOUSE_EVENTS = ['mousedown', 'mouseup', 'contextmenu', 'auxclick', 'dblclick'] as const;
const HOST_TOUCH_EVENTS = ['touchstart', 'touchend'] as const;
const OUTLINE_CLASS = 'pointer-events-none fixed rounded-sm border-2 border-brand';

interface Point {
  x: number;
  y: number;
}

interface Drag {
  pointerId: number;
  start: Point;
  moved: boolean;
}

interface LiveAnnotationLayerProps {
  marks: readonly LiveMark[];
  /** Hides marks while the pass is suspended on another URL */
  marksHidden: boolean;
  mode: LiveAnnotationMode;
  touchTool: LiveAnnotationTouchTool;
  isTouch: boolean;
  preferredAttributes: readonly string[];
  editing: EditingNote | null;
  /**
   * Renders the layer in a modal `<dialog>` of its own. Only Mark mode with a host modal dialog
   * open does this: everything outside a modal dialog is inert, top-layer popovers included.
   */
  modal: boolean;
  /** Reports whether a press that places a mark is in progress */
  onPlacingChange: (placing: boolean) => void;
  onPlaceMark: (mark: LiveMark) => void;
  onEditMark: (index: number) => void;
  onDraftChange: (draft: string) => void;
  onCommitNote: () => void;
  onCancelNote: () => void;
  onDeleteMark: (index: number) => void;
  children: ComponentChildren;
}

function boxStyle(box: Box): JSX.CSSProperties {
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function pinPosition(rect: Box): Point {
  return {
    x: clamp(rect.left - PIN_SIZE / 2, 0, window.innerWidth - PIN_SIZE),
    y: clamp(rect.top - PIN_SIZE / 2, 0, window.innerHeight - PIN_SIZE),
  };
}

/**
 * Where the note input goes next to a mark's pin and how wide it is, in pixels of the screen frame
 * of `view`.
 */
function notePosition(rect: Box, view: VisualViewportBox): Point & { width: number } {
  const { scale } = view;
  const pin = pinPosition(rect);
  const x = (pin.x - view.left) * scale;
  const y = (pin.y - view.top) * scale;
  const width = view.width * scale;
  // A screen narrower than the note input gets a narrower one.
  const noteWidth = Math.min(NOTE_WIDTH, width - 2 * VIEWPORT_MARGIN);
  const right = x + PIN_SIZE * scale + VIEWPORT_MARGIN;
  const fitsRight = right + noteWidth <= width - VIEWPORT_MARGIN;
  // A pin outside the visual viewport still gets its note input on the screen.
  return {
    x: clamp(
      fitsRight ? right : x - noteWidth - VIEWPORT_MARGIN,
      VIEWPORT_MARGIN,
      width - noteWidth - VIEWPORT_MARGIN
    ),
    y: clamp(y, VIEWPORT_MARGIN, view.height * scale - VIEWPORT_MARGIN),
    width: noteWidth,
  };
}

function isVisibleBox(box: Box): boolean {
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.left < window.innerWidth &&
    box.top < window.innerHeight &&
    box.left + box.width > 0 &&
    box.top + box.height > 0
  );
}

function isHiddenFrame(frame: HTMLIFrameElement): boolean {
  const { visibility } = getComputedStyle(frame);
  return visibility === 'hidden' || visibility === 'collapse';
}

/** Pointer events over an iframe go to its own document, so Mark mode covers each one. */
function visibleIframeBoxes(): Box[] {
  return Array.from(document.querySelectorAll('iframe'))
    .filter((frame) => !closestAcrossShadow(frame, EXCLUDED_SELECTOR) && !isHiddenFrame(frame))
    .map((frame) => boxOf(frame.getBoundingClientRect()))
    .filter(isVisibleBox);
}

function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * The marks, highlights and note input of a Live annotation pass, in the browser's top layer.
 * Mark mode picks without a blocking overlay: it cancels pointer events on `window` in the
 * capture phase, so real hit-testing keeps CSS `:hover` and open host menus intact.
 */
export const LiveAnnotationLayer: FunctionComponent<LiveAnnotationLayerProps> = ({
  marks,
  marksHidden,
  mode,
  touchTool,
  isTouch,
  preferredAttributes,
  editing,
  modal,
  onPlacingChange,
  onPlaceMark,
  onEditMark,
  onDraftChange,
  onCommitNote,
  onCancelNote,
  onDeleteMark,
  children,
}) => {
  const rootRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [hover, setHover] = useState<Box | null>(null);
  const [preview, setPreview] = useState<LiveMark | null>(null);
  const [draftBox, setDraftBox] = useState<Box | null>(null);
  const [shields, setShields] = useState<Box[]>([]);
  const onPlaceMarkRef = useRef(onPlaceMark);
  onPlaceMarkRef.current = onPlaceMark;
  const onPlacingChangeRef = useRef(onPlacingChange);
  onPlacingChangeRef.current = onPlacingChange;
  const picking = mode === 'mark' && !marksHidden;
  const view = useVisualViewport();

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    try {
      if (modal) (root as HTMLDialogElement).showModal?.();
      else root.showPopover?.();
    } catch (error) {
      console.warn('[BugPin] Failed to show the Live annotation layer:', error);
    }
    const preventDialogCancel = (event: Event) => event.preventDefault();
    root.addEventListener('cancel', preventDialogCancel);
    return () => {
      root.removeEventListener('cancel', preventDialogCancel);
      try {
        if (modal) (root as HTMLDialogElement).close?.();
        else root.hidePopover?.();
      } catch {
        // The element may already be hidden or detached.
      }
    };
  }, [modal]);

  /** The page element under a point, ignoring the pass UI and excluded subtrees. */
  const pickElement = useCallback(
    (x: number, y: number): Element | null => {
      // The lookup by position needs no hidden layer, so a modal layer keeps its styles.
      const root = modal ? null : rootRef.current;
      const previous = {
        visibility: root?.style.visibility ?? '',
        pointer: root?.style.pointerEvents ?? '',
      };
      if (root) {
        root.style.visibility = 'hidden';
        root.style.pointerEvents = 'none';
      }
      let element: Element | undefined;
      try {
        // A modal layer leaves the host page inert, its modal dialog included, so the browser's hit
        // testing finds none of it there. Geometry finds the host dialog's element instead.
        element = modal ? hostModalElementAtPoint(x, y) : pageElementAtPoint(x, y);
      } finally {
        if (root) {
          root.style.visibility = previous.visibility;
          root.style.pointerEvents = previous.pointer;
        }
      }
      if (!element || closestAcrossShadow(element, EXCLUDED_SELECTOR)) return null;
      return element;
    },
    [modal]
  );

  useEffect(() => {
    if (!picking) {
      setShields([]);
      return;
    }
    const update = () => setShields(visibleIframeBoxes());
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [picking, marks.length]);

  const previewMarks = useRef<readonly LiveMark[]>([]);
  previewMarks.current = isTouch || editing || marksHidden ? [] : marks;

  // Register before the Mark mode listener stops propagation, including inside host dialogs.
  useLayoutEffect(() => {
    const hide = () => setPreview(null);
    const previewAt = (event: PointerEvent) => {
      const available = previewMarks.current;
      if (!available.length || dragRef.current || event.buttons || event.pointerType === 'touch') {
        hide();
        return;
      }
      const target = event.composedPath()[0];
      const pin = target instanceof HTMLElement && target.getAttribute('data-live-annotation-pin');
      const mark = pin
        ? available[Number(pin) - 1]
        : !isLiveAnnotationUiEvent(event) &&
          available.find(
            ({ rect, note }) => note && distanceOutside(rect, event.clientX, event.clientY) === 0
          );
      setPreview(mark && mark.note ? mark : null);
    };
    window.addEventListener('pointermove', previewAt, true);
    window.addEventListener('blur', hide);
    document.addEventListener('pointerleave', hide);
    return () => {
      window.removeEventListener('pointermove', previewAt, true);
      window.removeEventListener('blur', hide);
      document.removeEventListener('pointerleave', hide);
    };
  }, []);

  useLayoutEffect(() => setPreview(null), [marks, mode, marksHidden, editing?.index]);

  useEffect(() => {
    if (!picking) return;
    const allowsBox = !isTouch || touchTool === 'box';
    const allowsElement = !isTouch || touchTool === 'element';

    const placeAt = (drag: Drag, end: Point) => {
      if (drag.moved || movedPastThreshold(drag.start, end)) {
        if (allowsBox) onPlaceMarkRef.current({ rect: boxBetween(drag.start, end) });
        return;
      }
      if (!allowsElement) return;
      const element = pickElement(drag.start.x, drag.start.y);
      if (!element) return;
      const rect = boxOf(element.getBoundingClientRect());
      const described = describeElement(element, { preferredAttributes });
      // Without a selector the mark is kept as a region box, so the reporter never loses it.
      onPlaceMarkRef.current(described ? { rect, element: described, target: element } : { rect });
    };

    // Presses on the pass UI are its own. Presses on an inert bar never get here: the listeners
    // of useInertBarPresses run first and stop them.
    const handlePointerDown = (event: PointerEvent) => {
      if (isLiveAnnotationUiEvent(event)) return;
      stopEvent(event);
      if (event.button !== 0 || !event.isPrimary) return;
      setPreview(null);
      dragRef.current = {
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        moved: false,
      };
      // Only a press that can become a Box drag is placing; an Element press may be a scroll.
      if (allowsBox) onPlacingChangeRef.current(true);
      setHover(null);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag && isLiveAnnotationUiEvent(event)) {
        setHover(null);
        return;
      }
      stopEvent(event);
      const point = { x: event.clientX, y: event.clientY };
      if (drag) {
        if (event.pointerId !== drag.pointerId) return;
        if (!drag.moved && movedPastThreshold(drag.start, point)) drag.moved = true;
        if (drag.moved && allowsBox) setDraftBox(boxBetween(drag.start, point));
        return;
      }
      if (isTouch) return;
      const element = pickElement(point.x, point.y);
      setHover(element ? boxOf(element.getBoundingClientRect()) : null);
    };

    const handlePointerUp = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag && isLiveAnnotationUiEvent(event)) return;
      stopEvent(event);
      if (!drag || event.pointerId !== drag.pointerId) return;
      dragRef.current = null;
      onPlacingChangeRef.current(false);
      setDraftBox(null);
      placeAt(drag, { x: event.clientX, y: event.clientY });
    };

    const handleClick = (event: MouseEvent) => {
      if (isLiveAnnotationUiEvent(event)) return;
      stopEvent(event);
    };

    // Another finger's cancel leaves the drag of the first one alone.
    const handlePointerCancel = (event: PointerEvent) => {
      if (dragRef.current?.pointerId !== event.pointerId) return;
      dragRef.current = null;
      onPlacingChangeRef.current(false);
      setDraftBox(null);
    };

    // A drag in Box mode must not scroll the page on touch screens.
    const handleTouchMove = (event: TouchEvent) => {
      if (dragRef.current && allowsBox && event.cancelable) event.preventDefault();
    };

    const preventPageDefault = (event: Event) => {
      if (!isLiveAnnotationUiEvent(event)) event.preventDefault();
    };

    // Host outside-click handlers often listen to these, so they must not see a press that
    // places a mark, or an open menu would close. Touch events are not canceled, so the page
    // still scrolls with one finger in Element mode before the first mark.
    const blockHostMouse = (event: Event) => {
      if (isLiveAnnotationUiEvent(event)) return;
      stopEvent(event);
    };
    const blockHostTouch = (event: Event) => {
      if (!isLiveAnnotationUiEvent(event)) event.stopImmediatePropagation();
    };

    const touchOptions = { capture: true, passive: false };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);
    window.addEventListener('click', handleClick, true);
    window.addEventListener('touchmove', handleTouchMove, touchOptions);
    window.addEventListener('selectstart', preventPageDefault, true);
    window.addEventListener('dragstart', preventPageDefault, true);
    HOST_MOUSE_EVENTS.forEach((type) => window.addEventListener(type, blockHostMouse, true));
    HOST_TOUCH_EVENTS.forEach((type) => window.addEventListener(type, blockHostTouch, true));
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
      window.removeEventListener('click', handleClick, true);
      window.removeEventListener('touchmove', handleTouchMove, touchOptions);
      window.removeEventListener('selectstart', preventPageDefault, true);
      window.removeEventListener('dragstart', preventPageDefault, true);
      HOST_MOUSE_EVENTS.forEach((type) => window.removeEventListener(type, blockHostMouse, true));
      HOST_TOUCH_EVENTS.forEach((type) => window.removeEventListener(type, blockHostTouch, true));
      dragRef.current = null;
      onPlacingChangeRef.current(false);
      setHover(null);
      setDraftBox(null);
    };
  }, [picking, isTouch, touchTool, preferredAttributes, pickElement]);

  const handleNoteKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      onCommitNote();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onCancelNote();
    }
  };

  const editedMark = editing && !marksHidden ? marks[editing.index] : undefined;
  const activeMark = marksHidden ? null : (editedMark ?? preview);
  const noteAt = activeMark ? notePosition(activeMark.rect, view) : null;
  const screenMoved = view.left !== 0 || view.top !== 0 || view.scale !== 1;

  const content = (
    <>
      {shields.map((box, index) => (
        <div
          key={`shield-${index}`}
          data-live-annotation-shield
          aria-hidden="true"
          class="pointer-events-auto fixed cursor-pointer bg-transparent"
          style={boxStyle(box)}
        />
      ))}
      {hover && picking && (
        <div
          data-live-annotation-highlight
          aria-hidden="true"
          class={cn(OUTLINE_CLASS, 'bg-brand/10')}
          style={boxStyle(hover)}
        />
      )}
      {draftBox && (
        <div
          data-live-annotation-draft
          aria-hidden="true"
          class={cn(OUTLINE_CLASS, 'border-dashed bg-brand/10')}
          style={boxStyle(draftBox)}
        />
      )}
      {!marksHidden &&
        marks.map((mark, index) => {
          const pin = pinPosition(mark.rect);
          const number = index + 1;
          return (
            <div key={`mark-${index}`}>
              <div
                data-live-annotation-outline
                aria-hidden="true"
                class={cn(OUTLINE_CLASS, !mark.element && 'border-dashed')}
                style={boxStyle(mark.rect)}
              />
              <button
                type="button"
                data-bugpin-exclude
                data-live-annotation-ui
                data-live-annotation-pin={number}
                aria-label={t('liveAnnotation.pin.label', { number })}
                aria-description={mark.note}
                class="pointer-events-auto fixed flex items-center justify-center rounded-full border-2 border-solid border-white bg-brand p-0 text-xs font-semibold text-white shadow-md cursor-pointer"
                style={{
                  left: `${pin.x}px`,
                  top: `${pin.y}px`,
                  width: `${PIN_SIZE}px`,
                  height: `${PIN_SIZE}px`,
                }}
                onClick={() => onEditMark(index)}
              >
                {number}
              </button>
            </div>
          );
        })}
      {/* The screen frame: the visual viewport at screen size, so the bar and the note input stay
          on the screen and keep their size while the page is panned or pinch-zoomed. Unmoved, it
          leaves them on the viewport, as a transform would make it their containing block. */}
      <div
        class={cn(
          'pointer-events-none fixed',
          screenMoved ? 'left-0 top-0 origin-top-left' : 'inset-0'
        )}
        style={
          screenMoved
            ? {
                width: `${view.width * view.scale}px`,
                height: `${view.height * view.scale}px`,
                transform: `translate(${view.left}px,${view.top}px) scale(${1 / view.scale})`,
              }
            : undefined
        }
      >
        {children}
        {noteAt && (
          <div
            data-bugpin-exclude
            data-live-annotation-ui
            data-live-annotation-note={editing ? '' : undefined}
            data-live-annotation-preview={editing ? undefined : ''}
            class={cn(
              'fixed z-top flex flex-col rounded-xl border border-solid border-border bg-background text-foreground shadow-lg',
              editing ? 'pointer-events-auto focus-within:border-ring' : 'pointer-events-none'
            )}
            style={{
              left: `${noteAt.x}px`,
              top: `${noteAt.y}px`,
              width: `${noteAt.width}px`,
              maxHeight: `${view.height * view.scale - 2 * VIEWPORT_MARGIN}px`,
              // Shift a growing note upward only when it would cross the bottom margin.
              transform: `translateY(min(0px, calc(${view.height * view.scale - VIEWPORT_MARGIN - noteAt.y}px - 100%)))`,
            }}
            onKeyUp={(event) => event.stopPropagation()}
          >
            {editing ? (
              <>
                <LiveAnnotationNote
                  number={editing.index + 1}
                  screenHeight={view.height * view.scale}
                  value={editing.draft}
                  onInput={(event) => onDraftChange(event.currentTarget.value)}
                  onKeyDown={handleNoteKeyDown}
                />
                <div class="flex shrink-0 items-center justify-between border-t border-solid border-border p-1.5">
                  <Button
                    size="icon"
                    variant="ghost"
                    class="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    aria-label={t('liveAnnotation.note.delete')}
                    title={t('liveAnnotation.note.delete')}
                    onClick={() => onDeleteMark(editing.index)}
                  >
                    <Trash2 class="h-4 w-4" />
                  </Button>
                  <Tooltip
                    content={t('liveAnnotation.note.shortcuts')}
                    side={
                      noteAt.y + NOTE_WITH_TOOLTIP_HEIGHT <= view.height * view.scale
                        ? 'bottom'
                        : 'top'
                    }
                    align="end"
                    disabled={isTouch}
                  >
                    <Button
                      size="sm"
                      class="gap-1.5 rounded-md"
                      disabled={!editing.draft.trim()}
                      onClick={onCommitNote}
                      aria-label={t('liveAnnotation.note.save')}
                    >
                      {t('liveAnnotation.note.save')}
                      {!isTouch && (
                        <span aria-hidden="true" class="text-sm leading-none opacity-75">
                          ↵
                        </span>
                      )}
                    </Button>
                  </Tooltip>
                </div>
              </>
            ) : (
              <div
                class="overflow-hidden whitespace-pre-wrap break-words px-3 py-2 text-sm leading-5"
                role="tooltip"
              >
                {preview?.note}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );

  const rootClass = cn(
    ROOT_CLASS,
    modal && picking ? 'pointer-events-auto' : 'pointer-events-none'
  );
  return modal ? (
    <dialog
      key="modal"
      ref={(element) => {
        rootRef.current = element;
      }}
      data-bugpin-exclude
      data-live-annotation-layer="modal"
      class={rootClass}
    >
      {content}
    </dialog>
  ) : (
    <div
      key="popover"
      ref={(element) => {
        rootRef.current = element;
      }}
      data-bugpin-exclude
      data-live-annotation-layer="popover"
      popover="manual"
      class={rootClass}
    >
      {content}
    </div>
  );
};
