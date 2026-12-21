import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import { measureMarks, reattachMarks, type LiveMark } from '../capture/live-annotation.js';
import {
  isLiveAnnotationUiEvent,
  isScrollKey,
  isTextEntryTarget,
  isUnhandledAriaSpace,
  navigationTarget,
  passPath,
} from '../lib/live-annotation-dom.js';
import {
  liveAnnotationSession,
  type LiveAnnotationMode,
  type LiveAnnotationTouchTool,
  type PersistedLiveAnnotationPass,
} from '../storage/live-annotation-session.js';

const HINT_MS = 2500;
/** A mode hint is a longer sentence, so it stays a little longer. */
const MODE_HINT_MS = 4000;

/** `interact` and `mark` say which mode a switch entered. */
export type LiveAnnotationHint = 'scrollLocked' | 'markLimit' | LiveAnnotationMode;

/** What a confirmation row in the bar asks before marks are lost: Clear or Cancel */
export type LiveAnnotationConfirm = 'clear' | 'discard';

export interface EditingNote {
  index: number;
  /** A mark placed right now: Escape removes it instead of only closing the input */
  isNew: boolean;
  draft: string;
}

interface PassPosition {
  url: string;
  scrollX: number;
  scrollY: number;
}

interface UseLiveAnnotationPassOptions {
  apiKey?: string;
  maxMarks: number;
  initial: PersistedLiveAnnotationPass | null;
  /** While true (during capture) the pass ignores keys and does not guard links */
  paused: boolean;
  /** Whether a press that places a mark is in progress, such as a Box drag */
  isPlacing: () => boolean;
  /** Runs Done. Absent while Done must wait, as it does behind the oversized message. */
  onDone?: () => void;
  onCancel: () => void;
  /** The reporter declined the leave-page row, with Stay or Escape */
  onStay: () => void;
}

function currentPosition(): PassPosition {
  return { url: window.location.href, scrollX: window.scrollX || 0, scrollY: window.scrollY || 0 };
}

function cappedNote(text: string): string {
  return text.slice(0, PAGE_MARK_LIMITS.maxNoteLength);
}

/**
 * State of a Live annotation pass: the marks and their notes, the Interact / Mark switch, the
 * scroll lock, the link guard, suspending on other URLs and the `sessionStorage` copy that lets a
 * pass survive a full page load.
 */
export function useLiveAnnotationPass({
  apiKey,
  maxMarks,
  initial,
  paused,
  isPlacing,
  onDone,
  onCancel,
  onStay,
}: UseLiveAnnotationPassOptions) {
  const initialMarks = initial?.marks.filter((mark) => mark.note?.trim()).slice(0, maxMarks) ?? [];
  const restoredMarks = initial && initialMarks.length ? initial : null;
  const [marks, setMarksState] = useState<LiveMark[]>(() => initialMarks);
  const marksRef = useRef(marks);
  const [mode, setModeState] = useState<LiveAnnotationMode>(initial?.mode ?? 'mark');
  const modeRef = useRef(mode);
  const [touchTool, setTouchTool] = useState<LiveAnnotationTouchTool>(
    initial?.touchTool ?? 'element'
  );
  const passRef = useRef<PassPosition>(
    restoredMarks
      ? { url: restoredMarks.url, scrollX: restoredMarks.scrollX, scrollY: restoredMarks.scrollY }
      : currentPosition()
  );
  const [suspended, setSuspendedState] = useState(
    () => restoredMarks !== null && restoredMarks.url !== window.location.href
  );
  const suspendedRef = useRef(suspended);
  const [editing, setEditingState] = useState<EditingNote | null>(null);
  const editingRef = useRef(editing);
  const [hint, setHint] = useState<LiveAnnotationHint | null>(null);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  const [confirm, setConfirmState] = useState<LiveAnnotationConfirm | null>(null);
  const confirmRef = useRef(confirm);
  /** Whether a row in the bar asks something, which Escape then closes */
  const rowOpenRef = useRef(false);
  rowOpenRef.current = confirm !== null || pendingLink !== null;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const pendingLinkRef = useRef(pendingLink);
  pendingLinkRef.current = pendingLink;
  const onStayRef = useRef(onStay);
  onStayRef.current = onStay;
  const isPlacingRef = useRef(isPlacing);
  isPlacingRef.current = isPlacing;

  const setConfirm = useCallback((next: LiveAnnotationConfirm | null) => {
    confirmRef.current = next;
    setConfirmState(next);
  }, []);

  const setMarks = useCallback(
    (next: LiveMark[]) => {
      marksRef.current = next;
      setMarksState(next);
      // Without marks there is nothing to capture first or to lose, so an open row closes.
      if (next.length === 0) {
        setPendingLink(null);
        setConfirm(null);
      }
    },
    [setConfirm]
  );

  const setEditing = useCallback((next: EditingNote | null) => {
    editingRef.current = next;
    setEditingState(next);
  }, []);

  const setSuspended = useCallback((next: boolean) => {
    suspendedRef.current = next;
    setSuspendedState(next);
  }, []);

  const showHint = useCallback((next: LiveAnnotationHint, ms = HINT_MS) => {
    setHint(next);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => setHint(null), ms);
  }, []);

  useEffect(
    () => () => {
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    },
    []
  );

  const removeMark = useCallback(
    (index: number) => {
      setEditing(null);
      setMarks(marksRef.current.filter((_, markIndex) => markIndex !== index));
    },
    [setEditing, setMarks]
  );

  const cancelEditing = useCallback(() => {
    const current = editingRef.current;
    if (!current) return;
    if (current.isNew) removeMark(current.index);
    else setEditing(null);
  }, [removeMark, setEditing]);

  const commitEditing = useCallback(() => {
    const current = editingRef.current;
    if (!current) return true;
    const note = current.draft.trim();
    if (!note) return false;
    setMarks(
      marksRef.current.map((mark, index) => (index === current.index ? { ...mark, note } : mark))
    );
    setEditing(null);
    return true;
  }, [setEditing, setMarks]);

  const closeEditing = useCallback(() => {
    if (!commitEditing()) cancelEditing();
  }, [commitEditing, cancelEditing]);

  const editMark = useCallback(
    (index: number) => {
      closeEditing();
      const mark = marksRef.current[index];
      if (!mark) return;
      // Working on the marks answers an open Clear or Cancel row with "keep".
      setConfirm(null);
      setEditing({ index, isNew: false, draft: mark.note ?? '' });
    },
    [closeEditing, setConfirm, setEditing]
  );

  const setDraft = useCallback(
    (draft: string) => {
      const current = editingRef.current;
      if (current) setEditing({ ...current, draft: cappedNote(draft) });
    },
    [setEditing]
  );

  /** Places a mark and opens its note input. Returns false when the pass is at its mark cap. */
  const placeMark = useCallback(
    (mark: LiveMark): boolean => {
      closeEditing();
      const current = marksRef.current;
      if (current.length >= maxMarks) {
        showHint('markLimit');
        return false;
      }
      if (current.length === 0) passRef.current = currentPosition();
      const next = [...current, mark];
      setConfirm(null);
      setMarks(next);
      setEditing({ index: next.length - 1, isNew: true, draft: '' });
      return true;
    },
    [closeEditing, maxMarks, setConfirm, setEditing, setMarks, showHint]
  );

  const undo = useCallback(() => {
    setEditing(null);
    setConfirm(null);
    setMarks(marksRef.current.slice(0, -1));
  }, [setConfirm, setEditing, setMarks]);

  // A row takes focus from an open note input, so the note is saved and closed first. Otherwise
  // the pass would still count as editing, and Escape and I would not reach the row or the pass.

  /** Asks before Clear removes every mark. */
  const requestClear = useCallback(() => {
    closeEditing();
    if (!marksRef.current.length) return;
    setPendingLink(null);
    setConfirm('clear');
  }, [closeEditing, setConfirm]);

  /** Cancels at once without marks and asks before discarding them otherwise. */
  const requestCancel = useCallback(() => {
    closeEditing();
    if (marksRef.current.length === 0) {
      onCancelRef.current();
      return;
    }
    setPendingLink(null);
    setConfirm('discard');
  }, [closeEditing, setConfirm]);

  const confirmRow = useCallback(() => {
    if (confirmRef.current === 'discard') {
      onCancelRef.current();
      return;
    }
    setEditing(null);
    setMarks([]);
  }, [setEditing, setMarks]);

  const closeRow = useCallback(() => {
    setPendingLink(null);
    setConfirm(null);
  }, [setConfirm]);

  /** Declines the leave-page row: the pass stays on this page. */
  const stay = useCallback(() => {
    onStayRef.current();
    closeRow();
  }, [closeRow]);

  const setMode = useCallback(
    (next: LiveAnnotationMode) => {
      // The bar takes focus from an open note input, so the note is saved and closed, as for a row.
      closeEditing();
      setPendingLink(null);
      // A switch says which mode it entered; the mode a pass starts or resumes in does not.
      if (next !== modeRef.current) showHint(next, MODE_HINT_MS);
      modeRef.current = next;
      setModeState(next);
      // A suspended pass is on another page, where its elements say nothing about its marks.
      if (!suspendedRef.current) setMarks(measureMarks(marksRef.current));
    },
    [closeEditing, setMarks, showHint]
  );

  const toggleMode = useCallback(
    () => setMode(modeRef.current === 'mark' ? 'interact' : 'mark'),
    [setMode]
  );

  const resume = useCallback(() => {
    const { scrollX, scrollY } = passRef.current;
    // Instant, so the marks are measured against the restored viewport even when the host page
    // sets scroll-behavior: smooth.
    window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
    setMarks(reattachMarks(marksRef.current));
    setSuspended(false);
  }, [setMarks, setSuspended]);

  // A full page load back onto the pass URL restores its scroll position and finds its elements.
  useEffect(() => {
    if (restoredMarks && !suspendedRef.current) resume();
  }, []);

  // URL changes the link guard cannot catch suspend the pass until the URL matches again.
  const checkUrlRef = useRef(() => undefined as void);
  checkUrlRef.current = () => {
    const href = window.location.href;
    if (marksRef.current.length === 0) {
      passRef.current = currentPosition();
      if (suspendedRef.current) setSuspended(false);
      return;
    }
    if (href === passRef.current.url) {
      if (suspendedRef.current) resume();
      return;
    }
    if (suspendedRef.current) return;
    closeEditing();
    closeRow();
    setSuspended(marksRef.current.length > 0);
  };

  useEffect(() => {
    const { history } = window;
    // A script that wraps pushState after the pass started keeps the patched function in its
    // chain after cleanup, so the patch goes quiet instead of reaching a finished pass.
    let active = true;
    const check = () => {
      if (active) checkUrlRef.current();
    };
    const patch = (method: 'pushState' | 'replaceState') => {
      const ownProperty = Object.prototype.hasOwnProperty.call(history, method);
      const original = history[method];
      const patched = function (this: History, ...args: Parameters<History['pushState']>) {
        original.apply(this, args);
        check();
      };
      history[method] = patched;
      return () => {
        if (history[method] !== patched) return;
        if (ownProperty) history[method] = original;
        else delete (history as Partial<History>)[method];
      };
    };
    const restorePush = patch('pushState');
    const restoreReplace = patch('replaceState');
    window.addEventListener('popstate', check);
    window.addEventListener('hashchange', check);
    return () => {
      active = false;
      restorePush();
      restoreReplace();
      window.removeEventListener('popstate', check);
      window.removeEventListener('hashchange', check);
    };
  }, []);

  useEffect(() => {
    if (!apiKey) return;
    liveAnnotationSession.save(apiKey, {
      ...passRef.current,
      mode,
      touchTool,
      marks: marks.filter((mark) => mark.note?.trim()),
    });
  }, [apiKey, marks, mode, touchTool]);

  useEffect(() => {
    const remeasure = () => {
      if (!suspendedRef.current) setMarks(measureMarks(marksRef.current));
    };
    window.addEventListener('resize', remeasure);
    return () => window.removeEventListener('resize', remeasure);
  }, [setMarks]);

  // Once a mark exists the page must not move under it. overflow: hidden is not used, because
  // removing the scrollbar would shift the layout under the placed marks. A suspended pass hides
  // its marks and restores the scroll position when it resumes, so the other page scrolls freely.
  // It stays on while the pass is captured, so the page cannot move between Done and the capture.
  const scrollLocked = marks.length > 0 && !suspended;
  useEffect(() => {
    if (!scrollLocked) return;
    const block = (event: Event) => {
      if (event.cancelable) event.preventDefault();
      // A Box drag for the next mark is not an attempt to scroll, so it gets no hint.
      if (!isPlacingRef.current()) showHint('scrollLocked');
    };
    // Dragging the bar or using a pin is not scrolling the page either.
    const blockPageTouch = (event: Event) => {
      if (!isLiveAnnotationUiEvent(event)) block(event);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isScrollKey(event) || isTextEntryTarget(event) || isLiveAnnotationUiEvent(event)) return;
      block(event);
    };
    // Runs after the page's own handlers, which bubble before `window`.
    const handleLateKeyDown = (event: KeyboardEvent) => {
      if (!isUnhandledAriaSpace(event) || isTextEntryTarget(event)) return;
      if (!isLiveAnnotationUiEvent(event)) block(event);
    };
    // Dragging a scrollbar, find-in-page, autoscroll and the page's own scripts scroll without
    // any event that can be canceled, so a window scroll is undone after the fact: Box marks have
    // no element to follow and would stay behind on the wrong content. A scroller inside the page
    // cannot be put back, so there the element marks at least follow their elements.
    let remeasureFrame = 0;
    const handleScroll = (event: Event) => {
      if (isLiveAnnotationUiEvent(event)) return;
      const { scrollX, scrollY } = passRef.current;
      const moved =
        Math.abs((window.scrollX || 0) - scrollX) >= 1 ||
        Math.abs((window.scrollY || 0) - scrollY) >= 1;
      if (moved && (event.target === document || event.target === document.documentElement)) {
        window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
        if (!isPlacingRef.current()) showHint('scrollLocked');
        return;
      }
      if (remeasureFrame) return;
      remeasureFrame = requestAnimationFrame(() => {
        remeasureFrame = 0;
        if (!suspendedRef.current) setMarks(measureMarks(marksRef.current));
      });
    };
    const options = { capture: true, passive: false };
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('wheel', block, options);
    window.addEventListener('touchmove', blockPageTouch, options);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keydown', handleLateKeyDown);
    return () => {
      if (remeasureFrame) cancelAnimationFrame(remeasureFrame);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('wheel', block, options);
      window.removeEventListener('touchmove', blockPageTouch, options);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keydown', handleLateKeyDown);
    };
  }, [scrollLocked, showHint, setMarks]);

  const guardsLinks = mode === 'interact' && marks.length > 0 && !suspended && !paused;
  useEffect(() => {
    if (!guardsLinks) return;
    const handleClick = (event: MouseEvent) => {
      if (isLiveAnnotationUiEvent(event)) return;
      const href = navigationTarget(event);
      if (!href) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeEditing();
      setConfirm(null);
      setPendingLink(href);
    };
    window.addEventListener('click', handleClick, true);
    return () => window.removeEventListener('click', handleClick, true);
  }, [closeEditing, guardsLinks, setConfirm]);

  useEffect(() => {
    if (paused) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (editingRef.current || isTextEntryTarget(event)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (pendingLinkRef.current) stay();
        else if (rowOpenRef.current) closeRow();
        else requestCancel();
        return;
      }
      const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
      // Enter runs Done without moving the pointer, which would close a menu open on :hover.
      // Enter on a focused pass control is that control's own.
      if (event.key === 'Enter') {
        const done = onDoneRef.current;
        if (
          !done ||
          hasModifier ||
          event.shiftKey ||
          event.repeat ||
          // Enter that confirms an IME candidate is the input method's.
          event.isComposing ||
          rowOpenRef.current ||
          suspendedRef.current ||
          !marksRef.current.length ||
          isLiveAnnotationUiEvent(event)
        ) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        done();
        return;
      }
      const isToggle = event.key === 'i' || event.key === 'I';
      if (!isToggle || event.repeat || hasModifier) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      toggleMode();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [closeRow, paused, requestCancel, stay, toggleMode]);

  /** The marks with any open note committed, for capturing the pass. */
  const finish = useCallback((): LiveMark[] => {
    if (!commitEditing()) return [];
    closeRow();
    return marksRef.current;
  }, [closeRow, commitEditing]);

  return {
    marks,
    mode,
    setMode,
    touchTool,
    setTouchTool,
    suspended,
    suspendedPath: passPath(passRef.current.url),
    passUrl: () => passRef.current.url,
    hint,
    pendingLink,
    confirm,
    closeRow,
    stay,
    editing,
    editMark,
    setDraft,
    commitEditing,
    cancelEditing,
    removeMark,
    placeMark,
    undo,
    requestClear,
    requestCancel,
    confirmRow,
    finish,
  };
}
