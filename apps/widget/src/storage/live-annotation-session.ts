import { PAGE_MARK_LIMITS, type PageMarkElement } from '@shared/page-marks';
import type { Box } from '../lib/page-geometry';

const SESSION_KEY_PREFIX = 'bugpin-live-annotation-';

export type LiveAnnotationMode = 'interact' | 'mark';
export type LiveAnnotationTouchTool = 'element' | 'box';

export interface PersistedLiveMark {
  /** Viewport CSS pixels at the pass's scroll position */
  rect: Box;
  note?: string;
  element?: PageMarkElement;
}

/**
 * An in-progress Live annotation pass. `url` is the raw `location.href` of the pass. It is only
 * used to match the current page against the pass and never leaves the browser.
 */
export interface PersistedLiveAnnotationPass {
  url: string;
  scrollX: number;
  scrollY: number;
  mode: LiveAnnotationMode;
  touchTool: LiveAnnotationTouchTool;
  marks: PersistedLiveMark[];
}

function sessionKey(apiKey: string): string {
  return `${SESSION_KEY_PREFIX}${apiKey}`;
}

function storage(): Storage | null {
  try {
    return window.sessionStorage ?? null;
  } catch {
    // Blocked storage (sandboxed iframes, disabled cookies) throws on access.
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseBox(value: unknown): Box | null {
  if (!isRecord(value)) return null;
  const { left, top, width, height } = value;
  if (!isFiniteNumber(left) || !isFiniteNumber(top)) return null;
  if (!isFiniteNumber(width) || !isFiniteNumber(height) || width < 0 || height < 0) return null;
  return { left, top, width, height };
}

function parseElement(value: unknown): PageMarkElement | undefined {
  if (!isRecord(value) || typeof value.selector !== 'string' || typeof value.tag !== 'string') {
    return undefined;
  }
  const element: PageMarkElement = { selector: value.selector, tag: value.tag };
  const hosts = value.shadowHostSelectors;
  if (Array.isArray(hosts) && hosts.length && hosts.every((host) => typeof host === 'string')) {
    element.shadowHostSelectors = hosts;
  }
  if (typeof value.text === 'string') element.text = value.text;
  const attribute = value.testAttribute;
  if (isRecord(attribute) && typeof attribute.name === 'string') {
    if (typeof attribute.value === 'string') {
      element.testAttribute = { name: attribute.name, value: attribute.value };
    }
  }
  return element;
}

function parseMark(value: unknown): PersistedLiveMark | null {
  if (!isRecord(value)) return null;
  const rect = parseBox(value.rect);
  if (!rect) return null;
  const mark: PersistedLiveMark = { rect };
  if (typeof value.note === 'string' && value.note) {
    mark.note = value.note.slice(0, PAGE_MARK_LIMITS.maxNoteLength);
  }
  const element = parseElement(value.element);
  if (element) mark.element = element;
  return mark;
}

function parsePass(value: unknown): PersistedLiveAnnotationPass | null {
  if (!isRecord(value) || typeof value.url !== 'string' || !Array.isArray(value.marks)) return null;
  if (!isFiniteNumber(value.scrollX) || !isFiniteNumber(value.scrollY)) return null;
  const marks = value.marks.map(parseMark);
  if (marks.some((mark) => mark === null)) return null;
  return {
    url: value.url,
    scrollX: value.scrollX,
    scrollY: value.scrollY,
    mode: value.mode === 'interact' ? 'interact' : 'mark',
    touchTool: value.touchTool === 'box' ? 'box' : 'element',
    marks: (marks as PersistedLiveMark[]).slice(0, PAGE_MARK_LIMITS.maxMarksPerPass),
  };
}

/** Stores the pass. Only the listed fields are kept, so live element references never are. */
function save(apiKey: string, pass: PersistedLiveAnnotationPass): void {
  const { url, scrollX, scrollY, mode, touchTool } = pass;
  const marks = pass.marks.map(({ rect, note, element }) => ({ rect, note, element }));
  try {
    storage()?.setItem(
      sessionKey(apiKey),
      JSON.stringify({ url, scrollX, scrollY, mode, touchTool, marks })
    );
  } catch (error) {
    // A full or blocked storage only loses the pass on a full page load.
    console.warn('[BugPin] Failed to save the Live annotation pass:', error);
  }
}

function clear(apiKey: string): void {
  try {
    storage()?.removeItem(sessionKey(apiKey));
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

function load(apiKey: string): PersistedLiveAnnotationPass | null {
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(sessionKey(apiKey)) ?? null;
  } catch {
    return null;
  }
  if (!raw) return null;
  let pass: PersistedLiveAnnotationPass | null = null;
  try {
    pass = parsePass(JSON.parse(raw));
  } catch {
    pass = null;
  }
  if (!pass) clear(apiKey);
  return pass;
}

export const liveAnnotationSession = { save, load, clear };
