import {
  DATA_ATTRIBUTE_NAME_PATTERN,
  PAGE_MARK_LIMITS,
  type PageMarkElement,
} from '@shared/page-marks';
import { redactSensitiveText } from '@shared/privacy';
import type { Box } from '../lib/page-geometry';

const SESSION_KEY_PREFIX = 'bugpin-live-annotation-';
/**
 * Far above any pass the widget writes (25 marks at their field limits stay under 100 KB), so a
 * larger entry is foreign and is refused before parsing.
 */
const MAX_STORED_LENGTH = 256 * 1024;
const limits = PAGE_MARK_LIMITS;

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

/** A redacted string within `max` characters, or null when it is not one. */
function boundedString(value: unknown, max: number, min = 1): string | null {
  if (typeof value !== 'string') return null;
  const redacted = redactSensitiveText(value);
  return redacted.length >= min && redacted.length <= max ? redacted : null;
}

/**
 * Element metadata from storage the host page can write to. Anything outside the report limits
 * drops the whole element, so the mark stays a region box instead of failing the report, and
 * every string is redacted again before it can reach a report.
 */
function parseElement(value: unknown): PageMarkElement | undefined {
  if (!isRecord(value)) return undefined;
  const selector = boundedString(value.selector, limits.maxSelectorLength);
  const tag = typeof value.tag === 'string' ? value.tag : null;
  if (!selector || !tag || tag.length < limits.minTagLength || tag.length > limits.maxTagLength) {
    return undefined;
  }
  const element: PageMarkElement = { selector, tag };

  const hosts = value.shadowHostSelectors;
  if (hosts !== undefined) {
    if (!Array.isArray(hosts) || hosts.length > limits.maxShadowHostSelectors) return undefined;
    const parsed = hosts.map((host) => boundedString(host, limits.maxShadowHostSelectorLength));
    if (parsed.some((host) => host === null)) return undefined;
    if (parsed.length) element.shadowHostSelectors = parsed as string[];
  }

  // Redacting again can lengthen text the widget stored within its limit (a number that only
  // matches a pattern after truncation), so the optional text is cut instead of dropping the
  // element, as the selector code does.
  if (value.text !== undefined) {
    if (typeof value.text !== 'string') return undefined;
    const text = redactSensitiveText(value.text).slice(0, limits.maxTextLength);
    if (text) element.text = text;
  }

  // A cut attribute value would no longer match the element, so a value that outgrows its
  // limit drops only the attribute.
  const attribute = value.testAttribute;
  if (attribute !== undefined) {
    if (!isRecord(attribute)) return undefined;
    const { name } = attribute;
    if (
      typeof name !== 'string' ||
      name.length > limits.maxAttributeNameLength ||
      !DATA_ATTRIBUTE_NAME_PATTERN.test(name) ||
      typeof attribute.value !== 'string'
    ) {
      return undefined;
    }
    const attributeValue = redactSensitiveText(attribute.value);
    if (attributeValue.length <= limits.maxAttributeValueLength) {
      element.testAttribute = { name, value: attributeValue };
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
    mark.note = value.note.slice(0, limits.maxNoteLength);
  }
  const element = parseElement(value.element);
  if (element) mark.element = element;
  return mark;
}

function parsePass(value: unknown): PersistedLiveAnnotationPass | null {
  if (!isRecord(value) || typeof value.url !== 'string' || !Array.isArray(value.marks)) return null;
  if (!isFiniteNumber(value.scrollX) || !isFiniteNumber(value.scrollY)) return null;
  // Cut before parsing, so a huge list costs no work.
  const marks = value.marks.slice(0, limits.maxMarksPerPass).map(parseMark);
  if (marks.some((mark) => mark === null)) return null;
  return {
    url: value.url,
    scrollX: value.scrollX,
    scrollY: value.scrollY,
    mode: value.mode === 'interact' ? 'interact' : 'mark',
    touchTool: value.touchTool === 'box' ? 'box' : 'element',
    marks: marks as PersistedLiveMark[],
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
  if (raw.length > MAX_STORED_LENGTH) {
    clear(apiKey);
    return null;
  }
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
