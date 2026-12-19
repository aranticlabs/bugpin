import { PAGE_MARK_LIMITS, type PageMark, type PageMarkPage } from '@shared/page-marks';
import { redactSensitiveText } from '@shared/privacy';
import { resolveMarkElement } from './element-selector';
import type { captureScreenshotWithArea } from './screenshot';
import {
  getViewportElement,
  normalizeRectToArea,
  visualViewportOffset,
  type Box,
} from '../lib/page-geometry';
import type { CapturedPageMarks } from '../components/ScreenshotManager';
import type { PersistedLiveMark } from '../storage/live-annotation-session';

/** Pointer movement below this many CSS pixels is a click, from it on a drag. */
const DRAG_THRESHOLD_PX = 6;

/** A mark while the pass runs. `target` is the live element and is never persisted. */
export interface LiveMark extends PersistedLiveMark {
  target?: Element;
}

export function boxOf(rect: Box): Box {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

export function boxBetween(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function movedPastThreshold(
  start: { x: number; y: number },
  end: { x: number; y: number }
): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) >= DRAG_THRESHOLD_PX;
}

/**
 * The current box of a mark's element. An element without a box is not rendered, such as a menu
 * item hidden when its menu closed, so the mark keeps its last rect instead of moving to 0,0.
 */
function measure(mark: LiveMark, target: Element): LiveMark {
  const rect = target.getBoundingClientRect();
  return { ...mark, target, rect: rect.width || rect.height ? boxOf(rect) : mark.rect };
}

/** Element marks take the current box of their element. Detached elements keep their last rect. */
export function measureMarks(marks: readonly LiveMark[]): LiveMark[] {
  return marks.map((mark) => (mark.target?.isConnected ? measure(mark, mark.target) : mark));
}

/**
 * Finds each element mark's element again after the page changed: the live element if it is still
 * connected, else a re-query by selector, else the stored rect.
 */
export function reattachMarks(marks: readonly LiveMark[]): LiveMark[] {
  return marks.map((mark) => {
    if (mark.target?.isConnected) return measure(mark, mark.target);
    const target = mark.element ? resolveMarkElement(mark.element) : null;
    if (target) return measure(mark, target);
    const rest = { ...mark };
    delete rest.target;
    return rest;
  });
}

/** The pass's page state as it is submitted. The URL is redacted and cut to the URL limit. */
export function snapshotPage(passUrl: string): PageMarkPage {
  const viewport = getViewportElement();
  return {
    url: redactSensitiveText(passUrl).slice(0, PAGE_MARK_LIMITS.maxUrlLength),
    scrollX: window.scrollX || 0,
    scrollY: window.scrollY || 0,
    viewportWidth: viewport.clientWidth,
    viewportHeight: viewport.clientHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}

/** Numbers the marks from 1 and normalizes their rects to the captured area. */
export function toPageMarks(marks: readonly LiveMark[], area: Box): PageMark[] {
  return marks.map((mark, index) => {
    const pageMark: PageMark = { number: index + 1, rect: normalizeRectToArea(mark.rect, area) };
    if (mark.note) pageMark.note = mark.note;
    if (mark.element) pageMark.element = mark.element;
    return pageMark;
  });
}

interface CaptureLiveAnnotationOptions {
  capture: typeof captureScreenshotWithArea;
}

/**
 * Captures the viewport for a pass with DOM capture, whatever the project's capture settings are:
 * a share picker would close open menus, and a full-page capture would break the mark rects.
 * `page` keeps the window's scroll offset and viewport size, while the image starts at the
 * visual viewport where the viewport box does not contain it.
 */
export async function captureLiveAnnotation(
  marks: readonly LiveMark[],
  passUrl: string,
  { capture }: CaptureLiveAnnotationOptions
): Promise<{
  dataUrl: string;
  pixelRatio?: number;
  pageMarks: CapturedPageMarks & { page: PageMarkPage };
}> {
  let measured = measureMarks(marks);
  let page = snapshotPage(passUrl);
  /** Marks measured again right before rendering, in the coordinates of the captured area */
  let remeasured = marks.map(() => false);
  const { dataUrl, area, windowScroll, shift, pixelRatio } = await capture({
    method: 'visible',
    useScreenCaptureAPI: false,
    // Marks and element boxes are in layout viewport coordinates, but a phone shows the visual
    // viewport, which panning and pinch-zoom move away from the layout viewport's origin.
    viewportOffset: visualViewportOffset(),
    // The capture waits for fonts and images, which can move marked elements. Measuring right
    // before it renders keeps the marks on the layout the image shows.
    beforeRender: () => {
      measured = measureMarks(marks);
      // Only a fresh box is a new rect object; detached and non-rendered elements keep theirs.
      remeasured = measured.map((mark, index) => mark.rect !== marks[index].rect);
      page = snapshotPage(passUrl);
    },
  });
  // Boxes and elements without a current box keep the coordinates of the moment the capture
  // started. A scroll during the capture's waits moved the area since, so they move with it.
  if (shift && (shift.x || shift.y)) {
    measured = measured.map((mark, index) =>
      remeasured[index]
        ? mark
        : {
            ...mark,
            rect: { ...mark.rect, left: mark.rect.left + shift.x, top: mark.rect.top + shift.y },
          }
    );
  }
  // The page state describes the window scroll offset of the layout the image shows.
  if (windowScroll) page = { ...page, scrollX: windowScroll.x, scrollY: windowScroll.y };
  return { dataUrl, pixelRatio, pageMarks: { page, marks: toPageMarks(measured, area) } };
}
