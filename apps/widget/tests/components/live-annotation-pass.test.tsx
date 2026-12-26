import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { render } from 'preact';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import { LiveAnnotationPass } from '../../src/components/LiveAnnotationPass';
import type { LiveMark } from '../../src/capture/live-annotation';
import type { Box } from '../../src/lib/page-geometry';
import {
  liveAnnotationSession,
  type PersistedLiveAnnotationPass,
} from '../../src/storage/live-annotation-session';
import { t } from '../../src/i18n/index';
import { installDom } from '../helpers/dom';

const PASS_URL = 'https://shop.example.com/checkout';
const realSetTimeout = setTimeout;

let restoreDom: (() => void) | null = null;
let container: HTMLElement;
let hits: Array<{ box: Box; element: Element }>;
let onCapture: ReturnType<typeof mock>;
let onCancel: ReturnType<typeof mock>;

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => realSetTimeout(resolve, 0));
}

function placeAt<T extends Element>(element: T, box: Box): T {
  element.getBoundingClientRect = () =>
    ({
      ...box,
      x: box.left,
      y: box.top,
      right: box.left + box.width,
      bottom: box.top + box.height,
    }) as DOMRect;
  hits.unshift({ box, element });
  return element;
}

function pageElement(tag: string, box: Box, attributes: Record<string, string> = {}): HTMLElement {
  const element = document.createElement(tag);
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  document.body.appendChild(element);
  return placeAt(element, box);
}

function pointer(type: string, x: number, y: number, target: EventTarget = document.body) {
  const event = new window.PointerEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    isPrimary: true,
    pointerId: 1,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  target.dispatchEvent(event);
  return event;
}

async function clickAt(x: number, y: number, target?: EventTarget, endX = x, endY = y) {
  pointer('pointerdown', x, y, target);
  pointer('pointermove', endX, endY, target);
  pointer('pointerup', endX, endY, target);
  target?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
}

function key(key: string, target: EventTarget = document.body) {
  const event = new window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  target.dispatchEvent(event);
  return event;
}

function bar(): HTMLElement | null {
  return container.querySelector('[data-live-annotation-bar]');
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('button')).find(
    (candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label
  );
  if (!found) throw new Error(`No button "${label}"`);
  return found;
}

function press(label: string) {
  button(label).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function pins(): HTMLElement[] {
  return Array.from(container.querySelectorAll('[data-live-annotation-pin]'));
}

function noteInput(): HTMLTextAreaElement | null {
  return container.querySelector('[data-live-annotation-note] textarea');
}

async function typeNote(text: string) {
  const input = noteInput() as HTMLTextAreaElement;
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle();
}

async function saveNote() {
  await typeNote('Check this area');
  key('Enter', noteInput() as HTMLTextAreaElement);
}

async function renderPass(
  props: Partial<{ initial: PersistedLiveAnnotationPass | null; maxMarks: number }> = {}
) {
  render(
    <LiveAnnotationPass
      apiKey="proj_key"
      preferredAttributes={['data-testid']}
      initial={props.initial ?? null}
      maxMarks={props.maxMarks}
      oversizedCapture={null}
      onCapture={onCapture as never}
      onCancel={onCancel as never}
      onDismissOversizedCapture={() => undefined}
    />,
    container
  );
  await settle();
}

async function capturedMarks(): Promise<LiveMark[]> {
  press(t('liveAnnotation.bar.done'));
  await settle();
  const calls = onCapture.mock.calls as Array<[LiveMark[]]>;
  return calls[calls.length - 1][0];
}

beforeEach(() => {
  restoreDom = installDom(PASS_URL);
  hits = [];
  container = document.createElement('div');
  container.setAttribute('data-bugpin-exclude', 'true');
  document.body.appendChild(container);
  document.elementFromPoint = ((x: number, y: number) =>
    hits.find(
      ({ box }) =>
        x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height
    )?.element ?? document.body) as typeof document.elementFromPoint;
  window.scrollTo = mock(() => undefined) as unknown as typeof window.scrollTo;
  onCapture = mock(async () => false);
  onCancel = mock(() => undefined);
  globalThis.PointerEvent = window.PointerEvent;
});

afterEach(() => {
  render(null, container);
  restoreDom?.();
  restoreDom = null;
});

describe('marking bar', () => {
  it('starts in Mark mode with Done disabled and toggles Interact with I', async () => {
    await renderPass();

    expect(bar()).not.toBeNull();
    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('false');
    expect(container.textContent).toContain(t('liveAnnotation.bar.markCount', { count: 0 }));
    expect(button(t('liveAnnotation.bar.done')).disabled).toBe(true);
    expect(button(t('liveAnnotation.bar.undo')).disabled).toBe(true);
    expect(button(t('liveAnnotation.bar.clear')).disabled).toBe(true);

    expect(key('i').defaultPrevented).toBe(true);
    await settle();
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
    key('I');
    await settle();
    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
  });

  it('styles the selected mode segment apart from the other one', async () => {
    await renderPass();
    const interact = () => button(t('liveAnnotation.bar.interact')).className;
    const mark = () => button(t('liveAnnotation.bar.mark')).className;

    expect(mark()).toContain('bg-foreground');
    expect(interact()).not.toContain('bg-foreground');
    expect(button(t('liveAnnotation.bar.mark')).querySelector('svg')).not.toBeNull();

    key('i');
    await settle();
    expect(interact()).toContain('bg-foreground');
    expect(mark()).not.toContain('bg-foreground');
  });

  it('cancels the pass with the Cancel button or Escape', async () => {
    await renderPass();

    press(t('liveAnnotation.bar.cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    key('Escape');
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('asks before Clear removes every mark and keeps them on Keep marks or Escape', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await clickAt(100, 100, document.body, 140, 140);
    await saveNote();
    const row = () => container.querySelector('[data-live-annotation-row="clear"]');
    expect(button(t('liveAnnotation.bar.clear')).getAttribute('aria-label')).toBe(
      t('liveAnnotation.bar.clear')
    );

    press(t('liveAnnotation.bar.clear'));
    await settle();
    expect(row()?.textContent).toContain(t('liveAnnotation.bar.clearConfirm', { count: 2 }));
    expect(pins()).toHaveLength(2);
    expect(document.activeElement).toBe(button(t('liveAnnotation.bar.keepMarks')));

    press(t('liveAnnotation.bar.keepMarks'));
    await settle();
    expect(row()).toBeNull();
    expect(pins()).toHaveLength(2);

    press(t('liveAnnotation.bar.clear'));
    await settle();
    key('Escape');
    await settle();
    expect(row()).toBeNull();
    expect(pins()).toHaveLength(2);
    expect(onCancel).not.toHaveBeenCalled();

    press(t('liveAnnotation.bar.interact'));
    await settle();
    press(t('liveAnnotation.bar.clear'));
    await settle();
    press(t('liveAnnotation.bar.removeAll'));
    await settle();
    expect(row()).toBeNull();
    expect(pins()).toHaveLength(0);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('asks before Cancel or Escape discards a pass with marks', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    const row = () => container.querySelector('[data-live-annotation-row="discard"]');

    press(t('liveAnnotation.bar.cancel'));
    await settle();
    expect(row()?.textContent).toContain(t('liveAnnotation.bar.discardConfirm', { count: 1 }));
    expect(document.activeElement).toBe(button(t('liveAnnotation.bar.keepMarks')));
    key('Escape');
    await settle();
    expect(row()).toBeNull();

    key('Escape');
    await settle();
    expect(row()).not.toBeNull();
    press(t('liveAnnotation.bar.keepMarks'));
    await settle();
    expect(row()).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(pins()).toHaveLength(1);

    press(t('liveAnnotation.bar.cancel'));
    await settle();
    press(t('liveAnnotation.bar.discard'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('says which mode a switch entered, but not for the mode the pass starts in', async () => {
    await renderPass();
    const hint = () => container.querySelector('[data-live-annotation-hint]');
    expect(hint()).toBeNull();

    key('i');
    await settle();
    expect(hint()?.getAttribute('data-live-annotation-hint')).toBe('interact');
    expect(hint()?.textContent).toBe(t('liveAnnotation.bar.interactHint'));
    expect(hint()?.closest('[role="status"]')).not.toBeNull();

    press(t('liveAnnotation.bar.mark'));
    await settle();
    expect(hint()?.textContent).toBe(t('liveAnnotation.bar.markHint'));
  });

  it('adds a pointer cursor stylesheet in Mark mode only and removes it when the pass ends', async () => {
    const realSheet = globalThis.CSSStyleSheet;
    globalThis.CSSStyleSheet = window.CSSStyleSheet;
    const shadowHost = document.body.appendChild(document.createElement('div'));
    const shadow = shadowHost.attachShadow({ mode: 'open' });
    for (const root of [document, shadow]) {
      (root as Document).adoptedStyleSheets = [];
    }
    const pickCursorSheets = (root: Document | ShadowRoot) =>
      root.adoptedStyleSheets.filter((sheet) =>
        Array.from(sheet.cssRules).some((rule) => /cursor:\s*pointer/.test(rule.cssText))
      ).length;

    try {
      await renderPass();
      expect(pickCursorSheets(document)).toBe(1);
      expect(pickCursorSheets(shadow)).toBe(1);
      expect(shadowHost.getAttribute('style')).toBeNull();

      key('i');
      await settle();
      expect(pickCursorSheets(document)).toBe(0);
      expect(pickCursorSheets(shadow)).toBe(0);

      key('i');
      await settle();
      expect(pickCursorSheets(document)).toBe(1);

      // Suspended on another URL, the page is not marked, so it has no pointer cursor.
      await clickAt(10, 10, document.body, 40, 40);
      await saveNote();
      window.history.pushState({}, '', '/cart');
      await settle();
      expect(pickCursorSheets(document)).toBe(0);
      window.history.pushState({}, '', '/checkout');
      await settle();
      expect(pickCursorSheets(document)).toBe(1);

      // The capture starts without it, and a failed capture brings it back.
      const atCapture: number[] = [];
      onCapture.mockImplementation(async () => {
        atCapture.push(pickCursorSheets(document), pickCursorSheets(shadow));
        return false;
      });
      press(t('liveAnnotation.bar.done'));
      await settle();
      expect(atCapture).toEqual([0, 0]);
      expect(pickCursorSheets(document)).toBe(1);

      render(null, container);
      await settle();
      expect(pickCursorSheets(document)).toBe(0);
      expect(pickCursorSheets(shadow)).toBe(0);
    } finally {
      globalThis.CSSStyleSheet = realSheet;
    }
  });

  it('saves an open note before a row opens, so Escape and I still work', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    const row = () => container.querySelector('[data-live-annotation-row]');

    // A note input stays open with typed text: of the new mark for Clear, of its pin for Cancel.
    const steps = [
      ['clear', 'Typed, not saved'],
      ['cancel', 'Edited, not saved'],
    ] as const;
    for (const [action, note] of steps) {
      if (!noteInput()) {
        pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        await settle();
      }
      await typeNote(note);
      press(t(`liveAnnotation.bar.${action}`));
      await settle();
      expect(noteInput()).toBeNull();
      expect(row()).not.toBeNull();
      const escape = key('Escape', button(t('liveAnnotation.bar.keepMarks')));
      await settle();
      expect(escape.defaultPrevented).toBe(true);
      expect(row()).toBeNull();
      expect(pins()).toHaveLength(1);
    }

    key('i');
    await settle();
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
    key('Escape');
    await settle();
    expect(row()?.getAttribute('data-live-annotation-row')).toBe('discard');
    key('Escape');
    await settle();
    expect(row()).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();

    const [mark] = await capturedMarks();
    expect(mark.note).toBe('Edited, not saved');
  });

  it('closes an open row when marks change or Done runs', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    const row = () => container.querySelector('[data-live-annotation-row]');

    press(t('liveAnnotation.bar.clear'));
    await settle();
    await clickAt(100, 100, document.body, 140, 140);
    expect(row()).toBeNull();
    await saveNote();

    press(t('liveAnnotation.bar.cancel'));
    await settle();
    press(t('liveAnnotation.bar.undo'));
    await settle();
    expect(row()).toBeNull();

    // Opening a pin to edit its note closes the row as well.
    press(t('liveAnnotation.bar.clear'));
    await settle();
    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(row()).toBeNull();
    expect(noteInput()).not.toBeNull();
    await saveNote();

    // A failed capture brings the pass back without the stale row.
    press(t('liveAnnotation.bar.clear'));
    await settle();
    press(t('liveAnnotation.bar.done'));
    await settle();
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(bar()).not.toBeNull();
    expect(row()).toBeNull();
    expect(pins()).toHaveLength(1);
  });

  it('adds no pointer cursor and no style element without constructable stylesheets', async () => {
    const shadowHost = document.body.appendChild(document.createElement('div'));
    const shadow = shadowHost.attachShadow({ mode: 'open' });
    const headStyles = document.head.querySelectorAll('style').length;

    await renderPass();

    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
    expect(document.head.querySelectorAll('style').length).toBe(headStyles);
    expect(shadow.querySelectorAll('style').length).toBe(0);
    expect(document.documentElement.outerHTML).not.toMatch(/cursor:\s*pointer/);
  });

  it('keeps the shortcuts on host content that is not editable', async () => {
    await renderPass();
    const locked = document.body.appendChild(document.createElement('div'));
    locked.setAttribute('contenteditable', 'false');
    const inner = document.body.appendChild(document.createElement('div'));
    inner.setAttribute('contenteditable', '');
    const lockedChild = inner.appendChild(document.createElement('span'));
    lockedChild.setAttribute('contenteditable', 'false');

    expect(key('i', locked).defaultPrevented).toBe(true);
    await settle();
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
    expect(key('I', lockedChild).defaultPrevented).toBe(true);
    await settle();
    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
    key('Escape', locked);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('ignores shortcuts while focus is in an editable host element', async () => {
    await renderPass();
    const input = document.body.appendChild(document.createElement('input'));

    key('i', input);
    key('Escape', input);
    await settle();

    expect(onCancel).not.toHaveBeenCalled();
    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
  });

  it('renders in a manual popover without a blocking overlay', async () => {
    const showPopover = mock(() => undefined);
    (window.HTMLElement.prototype as unknown as { showPopover: () => void }).showPopover =
      showPopover;
    await renderPass();

    const root = container.querySelector('[data-live-annotation-layer]') as HTMLElement;
    expect(root.getAttribute('data-live-annotation-layer')).toBe('popover');
    expect(root.getAttribute('popover')).toBe('manual');
    expect(root.className).toContain('pointer-events-none');
    expect(showPopover).toHaveBeenCalled();
    for (const markerAttribute of ['data-live-annotation-bar']) {
      expect(
        container.querySelector(`[${markerAttribute}]`)?.hasAttribute('data-bugpin-exclude')
      ).toBe(true);
    }
  });
});

describe('desktop Mark mode', () => {
  it('keeps host mouse and touch handlers from seeing presses in Mark mode only', async () => {
    const menu = pageElement('div', { left: 100, top: 100, width: 80, height: 30 });
    const types = ['mousedown', 'mouseup', 'contextmenu', 'auxclick', 'dblclick'];
    const seen: string[] = [];
    for (const type of [...types, 'touchstart', 'touchend']) {
      document.addEventListener(type, () => seen.push(type));
    }
    const fire = (type: string) => {
      const event = type.startsWith('touch')
        ? new window.Event(type, { bubbles: true, cancelable: true })
        : new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: 110,
            clientY: 110,
          });
      menu.dispatchEvent(event);
      return event;
    };
    await renderPass();

    const blocked = [...types, 'touchstart', 'touchend'].map(fire);
    expect(seen).toEqual([]);
    // Mouse events are canceled; touch events are not, so one finger still scrolls the page.
    expect(blocked.map((event) => event.defaultPrevented)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
    ]);

    // Presses on the pass UI are not canceled, and the host never sees them.
    const barEvent = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
    bar()?.dispatchEvent(barEvent);
    expect(seen).toEqual([]);
    expect(barEvent.defaultPrevented).toBe(false);

    press(t('liveAnnotation.bar.interact'));
    await settle();
    seen.length = 0;
    [...types, 'touchstart', 'touchend'].forEach(fire);
    expect(seen).toEqual([...types, 'touchstart', 'touchend']);
  });

  it('highlights the element under the pointer but never excluded or widget UI', async () => {
    const target = pageElement('button', { left: 100, top: 100, width: 80, height: 30 });
    pageElement(
      'div',
      { left: 300, top: 100, width: 80, height: 30 },
      {
        'data-bugpin-exclude': '',
      }
    );
    const host = pageElement(
      'div',
      { left: 500, top: 100, width: 80, height: 30 },
      {
        'data-bugpin-exclude': 'true',
      }
    );
    const shadow = host.attachShadow({ mode: 'open' });
    const widgetButton = shadow.appendChild(document.createElement('button'));
    (shadow as unknown as { elementFromPoint: () => Element }).elementFromPoint = () =>
      widgetButton;
    await renderPass();

    pointer('pointermove', 110, 110);
    await settle();
    const highlight = container.querySelector('[data-live-annotation-highlight]') as HTMLElement;
    expect(highlight.style.left).toBe('100px');
    expect(highlight.style.width).toBe('80px');

    pointer('pointermove', 310, 110);
    await settle();
    expect(container.querySelector('[data-live-annotation-highlight]')).toBeNull();

    pointer('pointermove', 510, 110);
    await settle();
    expect(container.querySelector('[data-live-annotation-highlight]')).toBeNull();

    await clickAt(310, 110);
    await clickAt(510, 110);
    expect(pins()).toHaveLength(0);
    expect(target).toBeDefined();
  });

  it('places an element mark for movement under 6px and a region box from 6px', async () => {
    const target = pageElement(
      'button',
      { left: 100, top: 100, width: 80, height: 30 },
      { 'data-testid': 'buy' }
    );
    await renderPass();

    await clickAt(110, 110, target, 115, 110);
    expect(pins()).toHaveLength(1);
    await saveNote();
    await settle();

    await clickAt(200, 200, document.body, 206, 200);
    expect(pins()).toHaveLength(2);

    await typeNote('Check this area');
    const [elementMark, regionMark] = await capturedMarks();
    expect(elementMark.element).toEqual({
      selector: '[data-testid="buy"]',
      tag: 'button',
      testAttribute: { name: 'data-testid', value: 'buy' },
    });
    expect(elementMark.rect).toEqual({ left: 100, top: 100, width: 80, height: 30 });
    expect(elementMark.target).toBe(target);
    expect(regionMark.element).toBeUndefined();
    expect(regionMark.rect).toEqual({ left: 200, top: 200, width: 6, height: 0 });
  });

  it('keeps an element without a selector as a region box', async () => {
    const detached = placeAt(document.createElement('span'), {
      left: 40,
      top: 40,
      width: 20,
      height: 10,
    });
    await renderPass();

    await clickAt(45, 45);
    expect(pins()).toHaveLength(1);

    await typeNote('Check this area');
    const [mark] = await capturedMarks();
    expect(mark.element).toBeUndefined();
    expect(mark.rect).toEqual({ left: 40, top: 40, width: 20, height: 10 });
    expect(detached.isConnected).toBe(false);
  });

  it('cancels pointer events on window in the capture phase so host handlers never run', async () => {
    const target = pageElement(
      'a',
      { left: 100, top: 100, width: 80, height: 30 },
      {
        href: '/elsewhere',
      }
    );
    const hostHandler = mock(() => undefined);
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'click']) {
      target.addEventListener(type, hostHandler);
      document.addEventListener(type, hostHandler, true);
    }
    await renderPass();

    const events = ['pointerdown', 'pointermove', 'pointerup'].map((type) =>
      pointer(type, 110, 110, target)
    );
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    target.dispatchEvent(click);

    expect(hostHandler).not.toHaveBeenCalled();
    expect(events.every((event) => event.defaultPrevented)).toBe(true);
    expect(click.defaultPrevented).toBe(true);
  });

  it('covers visible iframes with shields and marks the iframe itself', async () => {
    const frame = pageElement(
      'iframe',
      { left: 50, top: 300, width: 400, height: 200 },
      {
        'data-testid': 'video',
      }
    );
    await renderPass();

    const shield = container.querySelector('[data-live-annotation-shield]') as HTMLElement;
    expect(shield).not.toBeNull();
    expect([shield.style.left, shield.style.top, shield.style.width]).toEqual([
      '50px',
      '300px',
      '400px',
    ]);

    await clickAt(100, 350, shield);
    await typeNote('Check this area');
    const [mark] = await capturedMarks();
    expect(mark.target).toBe(frame);
    expect(mark.element?.tag).toBe('iframe');
  });

  it('does not shield hidden iframes', async () => {
    const hidden = pageElement('iframe', { left: 50, top: 300, width: 400, height: 200 });
    hidden.style.visibility = 'hidden';
    pageElement('iframe', { left: 500, top: 300, width: 100, height: 100 });
    await renderPass();

    const shields = container.querySelectorAll<HTMLElement>('[data-live-annotation-shield]');
    expect(Array.from(shields).map((shield) => shield.style.left)).toEqual(['500px']);
  });

  it('removes the picking listeners and shields in Interact mode', async () => {
    pageElement('iframe', { left: 50, top: 300, width: 400, height: 200 });
    const target = pageElement('button', { left: 100, top: 100, width: 80, height: 30 });
    const hostHandler = mock(() => undefined);
    target.addEventListener('click', hostHandler);
    await renderPass();

    press(t('liveAnnotation.bar.interact'));
    await settle();
    expect(container.querySelector('[data-live-annotation-shield]')).toBeNull();

    await clickAt(110, 110, target);
    expect(hostHandler).toHaveBeenCalledTimes(1);
    expect(pins()).toHaveLength(0);
  });
});

describe('touch Mark mode', () => {
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query === '(pointer: coarse)',
    })) as unknown as typeof window.matchMedia;
  });

  it('says which mode a switch entered in touch wording, without a pointer cursor', async () => {
    await renderPass();
    const hint = () => container.querySelector('[data-live-annotation-hint]')?.textContent;

    press(t('liveAnnotation.bar.interact'));
    await settle();
    expect(hint()).toBe(t('liveAnnotation.bar.interactHintTouch'));
    press(t('liveAnnotation.bar.box'));
    await settle();
    expect(hint()).toBe(t('liveAnnotation.bar.markHintTouch'));
    expect(document.head.innerHTML).not.toMatch(/cursor:\s*pointer/);
  });

  it('splits Mark into Element and Box', async () => {
    const target = pageElement(
      'button',
      { left: 100, top: 100, width: 80, height: 30 },
      {
        'data-testid': 'buy',
      }
    );
    await renderPass();

    expect(() => button(t('liveAnnotation.bar.mark'))).toThrow();
    expect(button(t('liveAnnotation.bar.element')).getAttribute('aria-pressed')).toBe('true');
    expect(button(t('liveAnnotation.bar.element')).className).toContain('bg-foreground');
    expect(button(t('liveAnnotation.bar.box')).className).not.toContain('bg-foreground');
    expect(button(t('liveAnnotation.bar.interact')).className).not.toContain('bg-foreground');

    // A drag in Element is a scroll gesture and places nothing.
    await clickAt(110, 110, target, 110, 160);
    expect(pins()).toHaveLength(0);
    await clickAt(110, 110, target);
    expect(pins()).toHaveLength(1);
    await saveNote();

    press(t('liveAnnotation.bar.box'));
    await settle();
    expect(button(t('liveAnnotation.bar.box')).className).toContain('bg-foreground');
    expect(button(t('liveAnnotation.bar.element')).className).not.toContain('bg-foreground');
    // Switching tools stays in Mark mode, so no mode hint appears.
    expect(container.querySelector('[data-live-annotation-hint]')).toBeNull();
    pointer('pointerdown', 300, 300);
    const touchMove = new window.Event('touchmove', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(touchMove);
    expect(touchMove.defaultPrevented).toBe(true);
    pointer('pointermove', 360, 340);
    pointer('pointerup', 360, 340);
    await settle();

    await typeNote('Check this area');
    const [elementMark, boxMark] = await capturedMarks();
    expect(elementMark.element?.selector).toBe('[data-testid="buy"]');
    expect(boxMark.element).toBeUndefined();
    expect(boxMark.rect).toEqual({ left: 300, top: 300, width: 60, height: 40 });
  });
});

describe('touch Box drags', () => {
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query === '(pointer: coarse)',
    })) as unknown as typeof window.matchMedia;
  });

  it("keeps a Box drag when another finger's pointer is canceled", async () => {
    await renderPass();
    press(t('liveAnnotation.bar.box'));
    await settle();

    pointer('pointerdown', 300, 300);
    pointer('pointermove', 330, 320);
    document.body.dispatchEvent(
      new window.PointerEvent('pointercancel', { pointerId: 2, bubbles: true, composed: true })
    );
    pointer('pointermove', 360, 340);
    pointer('pointerup', 360, 340);
    await settle();

    expect(pins()).toHaveLength(1);
    await typeNote('Check this area');
    const [mark] = await capturedMarks();
    expect(mark.rect).toEqual({ left: 300, top: 300, width: 60, height: 40 });
  });
});

describe('scroll hint on touch', () => {
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query === '(pointer: coarse)',
    })) as unknown as typeof window.matchMedia;
  });

  const scrollHint = () => container.querySelector('[data-live-annotation-hint="scrollLocked"]');

  async function touchDrag() {
    pointer('pointerdown', 300, 300);
    const touchMove = new window.Event('touchmove', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(touchMove);
    pointer('pointercancel', 300, 300);
    await settle();
    return touchMove;
  }

  it('shows the hint for a blocked scroll in Element mode but not for a Box drag', async () => {
    const target = pageElement('button', { left: 10, top: 10, width: 50, height: 20 });
    await renderPass();
    // Element mode places an element mark with a tap.
    await clickAt(20, 20, target);
    expect(pins()).toHaveLength(1);
    await saveNote();

    press(t('liveAnnotation.bar.box'));
    await settle();
    expect((await touchDrag()).defaultPrevented).toBe(true);
    expect(scrollHint()).toBeNull();

    press(t('liveAnnotation.bar.element'));
    await settle();
    expect((await touchDrag()).defaultPrevented).toBe(true);
    expect(scrollHint()).not.toBeNull();
  });
});

describe('Try again after an oversized capture', () => {
  async function oversizedPass(oversized: { sizeMb: number; limitMb: number } | null) {
    render(
      <LiveAnnotationPass
        apiKey="proj_key"
        preferredAttributes={['data-testid']}
        initial={null}
        oversizedCapture={oversized}
        onCapture={onCapture as never}
        onCancel={onCancel as never}
        onDismissOversizedCapture={() => undefined}
      />,
      container
    );
    await settle();
  }

  it('is disabled while the pass is suspended and enabled again on return', async () => {
    await oversizedPass({ sizeMb: 12, limitMb: 10 });
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();

    window.history.pushState({}, '', '/cart');
    await settle();
    const retry = button(t('liveAnnotation.bar.tryAgain'));
    expect(retry.disabled).toBe(true);
    retry.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(onCapture).not.toHaveBeenCalled();

    window.history.pushState({}, '', '/checkout');
    await settle();
    expect(button(t('liveAnnotation.bar.tryAgain')).disabled).toBe(false);
  });

  it('is disabled once Undo or Clear leaves no marks', async () => {
    await oversizedPass({ sizeMb: 12, limitMb: 10 });
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    expect(button(t('liveAnnotation.bar.tryAgain')).disabled).toBe(false);

    press(t('liveAnnotation.bar.undo'));
    await settle();

    expect(button(t('liveAnnotation.bar.tryAgain')).disabled).toBe(true);
  });

  it('does not follow a declined link on a retry after Stay', async () => {
    await oversizedPass(null);
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    const link = document.body.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    const clickLink = async () => {
      link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
      await settle();
    };
    await clickLink();
    press(t('liveAnnotation.bar.captureFirst'));
    await settle();
    // The capture was too large. The reporter clicks the link again and chooses to stay.
    await oversizedPass({ sizeMb: 12, limitMb: 10 });
    await clickLink();
    press(t('liveAnnotation.bar.stay'));
    await settle();

    press(t('liveAnnotation.bar.tryAgain'));
    await settle();

    expect(onCapture).toHaveBeenCalledTimes(2);
    expect(onCapture.mock.calls[1][2]).toEqual({});
  });

  it('does not follow a link dismissed with Escape on a retry', async () => {
    await oversizedPass(null);
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    const link = document.body.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    const clickLink = async () => {
      link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
      await settle();
    };
    await clickLink();
    press(t('liveAnnotation.bar.captureFirst'));
    await settle();
    // The capture was too large. The reporter clicks the link again and presses Escape.
    await oversizedPass({ sizeMb: 12, limitMb: 10 });
    await clickLink();
    key('Escape');
    await settle();
    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));

    press(t('liveAnnotation.bar.tryAgain'));
    await settle();

    expect(onCapture).toHaveBeenCalledTimes(2);
    expect(onCapture.mock.calls[1][2]).toEqual({});
  });

  it('keeps the link of Capture first for the retry', async () => {
    await oversizedPass(null);
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    const link = document.body.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    press(t('liveAnnotation.bar.captureFirst'));
    await settle();

    // The capture was too large: the pass comes back with the size notice.
    await oversizedPass({ sizeMb: 12, limitMb: 10 });
    press(t('liveAnnotation.bar.tryAgain'));
    await settle();

    expect(onCapture).toHaveBeenCalledTimes(2);
    expect(onCapture.mock.calls[1][2]).toEqual({
      followHref: 'https://shop.example.com/orders',
    });
  });

  it('keeps the link of Capture first when Keep marks closes a confirmation row', async () => {
    await oversizedPass(null);
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    const link = document.body.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    press(t('liveAnnotation.bar.captureFirst'));
    await settle();
    // The capture was too large. The reporter opens Clear and keeps the marks.
    await oversizedPass({ sizeMb: 12, limitMb: 10 });
    press(t('liveAnnotation.bar.clear'));
    await settle();
    press(t('liveAnnotation.bar.keepMarks'));
    await settle();
    expect(container.querySelector('[data-live-annotation-row]')).toBeNull();

    press(t('liveAnnotation.bar.tryAgain'));
    await settle();

    expect(onCapture.mock.calls[1][2]).toEqual({
      followHref: 'https://shop.example.com/orders',
    });
  });
});

describe('Space on host controls', () => {
  it('lets Space activate a focused host control and blocks it elsewhere', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();

    const hostButton = document.body.appendChild(document.createElement('button'));
    const roleSwitch = document.body.appendChild(document.createElement('div'));
    roleSwitch.setAttribute('role', 'switch');
    const switched = mock((event: KeyboardEvent) => event.preventDefault());
    roleSwitch.addEventListener('keydown', switched);
    expect(key(' ', hostButton).defaultPrevented).toBe(false);
    // The page's script handles Space on its ARIA control, which therefore does not scroll.
    expect(key(' ', roleSwitch).defaultPrevented).toBe(true);
    expect(switched).toHaveBeenCalledTimes(1);
    expect(key(' ').defaultPrevented).toBe(true);
  });

  it('keeps Space from scrolling when the page leaves it unhandled on an ARIA control', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();
    const tab = document.body.appendChild(document.createElement('div'));
    tab.setAttribute('role', 'tab');
    const seen = mock((event: KeyboardEvent) => event.defaultPrevented);
    tab.addEventListener('keydown', seen);

    const event = key(' ', tab);

    // The page's handler saw the key before the lock, and the lock still kept the page still.
    expect(seen.mock.results[0]?.value).toBe(false);
    expect(event.defaultPrevented).toBe(true);

    // A text field inside an ARIA control still types a space.
    const field = tab.appendChild(document.createElement('input'));
    expect(key(' ', field).defaultPrevented).toBe(false);
  });

  it('treats only content that is actually editable as text entry', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();
    const tab = document.body.appendChild(document.createElement('div'));
    tab.setAttribute('role', 'tab');
    tab.setAttribute('contenteditable', 'false');
    const editor = document.body.appendChild(document.createElement('div'));
    editor.setAttribute('contenteditable', '');
    const locked = editor.appendChild(document.createElement('span'));
    locked.setAttribute('contenteditable', 'false');

    // contenteditable="false" is not editable, so the lock keeps the page still.
    expect(key(' ', tab).defaultPrevented).toBe(true);
    expect(key('ArrowDown', tab).defaultPrevented).toBe(true);
    expect(key('ArrowDown', locked).defaultPrevented).toBe(true);
    // Editable content keeps its keys.
    expect(key(' ', editor).defaultPrevented).toBe(false);
    expect(key('ArrowDown', editor).defaultPrevented).toBe(false);
  });
});

describe('visual viewport', () => {
  // A phone that is panned and pinch-zoomed to twice the size: the reporter sees 206 x 457.5 CSS
  // pixels from (542, 640), drawn on a 412 x 915 screen.
  let visual: EventTarget &
    Record<'offsetLeft' | 'offsetTop' | 'width' | 'height' | 'scale', number>;

  beforeEach(() => {
    visual = Object.assign(new window.EventTarget(), {
      offsetLeft: 542,
      offsetTop: 640,
      width: 206,
      height: 457.5,
      scale: 2,
    });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: visual });
  });

  function screenFrame(): HTMLElement {
    return bar()?.parentElement as HTMLElement;
  }

  it('draws the bar on a screen frame over the visual viewport, at screen size', async () => {
    await renderPass();

    expect(screenFrame().style.transform).toBe('translate(542px,640px) scale(0.5)');
    expect(screenFrame().style.width).toBe('412px');
    expect(screenFrame().style.height).toBe('915px');
    // 100vw would be the layout viewport, which is wider than the screen on a wide page.
    expect(bar()?.className).toContain('max-w-[calc(100%-16px)]');
    expect(bar()?.className).not.toContain('100vw');
  });

  it('leaves the bar and the note input on the viewport while the visual viewport is unmoved', async () => {
    Object.assign(visual, { offsetLeft: 0, offsetTop: 0, width: 1024, height: 768, scale: 1 });
    await renderPass();

    // A transform or a size would make the frame the containing block of the fixed bar, which
    // moves it on a page with root CSS zoom.
    expect(screenFrame().getAttribute('style')).toBeNull();
    expect(screenFrame().className).toContain('inset-0');
  });

  it('leaves the frame off for sub-pixel offsets and a scale just off 1', async () => {
    Object.assign(visual, {
      offsetLeft: 0.4,
      offsetTop: 0.7,
      width: 1024,
      height: 768,
      scale: 1.004,
    });
    await renderPass();

    expect(screenFrame().getAttribute('style')).toBeNull();
  });

  it('frames a visual viewport that is only panned or only pinch-zoomed', async () => {
    Object.assign(visual, { offsetLeft: 300, offsetTop: 0, width: 412, height: 915, scale: 1 });
    await renderPass();
    expect(screenFrame().style.transform).toBe('translate(300px,0px) scale(1)');

    Object.assign(visual, { offsetLeft: 0, offsetTop: 0, width: 206, height: 457.5, scale: 2 });
    visual.dispatchEvent(new window.Event('resize'));
    await settle();
    expect(screenFrame().style.transform).toBe('translate(0px,0px) scale(0.5)');
    expect(screenFrame().style.width).toBe('412px');
  });

  it('keeps the bar inside the visual viewport when a phone keyboard shrinks it', async () => {
    await renderPass();
    const card = bar() as HTMLElement;
    placeAt(card, { left: 590, top: 690, width: 100, height: 20 });
    const grip = card.querySelector('[data-live-annotation-bar-drag-handle]') as HTMLElement;
    pointer('pointerdown', 600, 700, grip);
    pointer('pointermove', 600, 1100, card);
    pointer('pointerup', 600, 1100, card);
    await settle();
    expect(card.style.top).toBe(`${(457.5 - 20) * 2 - 8}px`);

    Object.assign(visual, { height: 257.5 });
    visual.dispatchEvent(new window.Event('resize'));
    await settle();

    expect(card.style.top).toBe(`${(257.5 - 20) * 2 - 8}px`);
  });

  it('keeps a bar dragged to the edge in place when a pinch changes the scale', async () => {
    Object.assign(visual, { width: 412, height: 915, scale: 1 });
    await renderPass();
    const card = bar() as HTMLElement;
    // The bar is 200 x 40 screen pixels, which the frame's committed scale makes viewport pixels.
    const frameScale = () =>
      Number(/scale\(([\d.]+)\)/.exec(screenFrame().style.transform)?.[1] ?? 1);
    card.getBoundingClientRect = () =>
      ({ left: 552, top: 650, width: 200 * frameScale(), height: 40 * frameScale() }) as DOMRect;
    const grip = card.querySelector('[data-live-annotation-bar-drag-handle]') as HTMLElement;
    pointer('pointerdown', 552, 650, grip);
    pointer('pointermove', 2000, 2000, card);
    pointer('pointerup', 2000, 2000, card);
    await settle();
    // The right and bottom edges of the 412 x 915 screen, less the bar and the margin.
    const atEdge = { left: `${412 - 200 - 8}px`, top: `${915 - 40 - 8}px` };
    expect({ left: card.style.left, top: card.style.top }).toEqual(atEdge);

    for (const scale of [2, 1]) {
      Object.assign(visual, { width: 412 / scale, height: 915 / scale, scale });
      visual.dispatchEvent(new window.Event('resize'));
      await settle();
      expect({ left: card.style.left, top: card.style.top }).toEqual(atEdge);
    }
  });

  it('keeps an open note input mounted and focused when the frame turns off', async () => {
    await renderPass();
    pageElement('button', { left: 560, top: 700, width: 80, height: 30 }, { 'data-testid': 'pay' });
    await clickAt(600, 715);
    const input = noteInput() as HTMLTextAreaElement;
    input.focus();

    Object.assign(visual, { offsetLeft: 0, offsetTop: 0, width: 412, height: 915, scale: 1 });
    visual.dispatchEvent(new window.Event('resize'));
    await settle();

    expect(screenFrame().style.cssText).toBe('');
    expect(noteInput()).toBe(input);
    expect(input.isConnected).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it('moves the screen frame when the visual viewport pans', async () => {
    await renderPass();

    Object.assign(visual, { offsetLeft: 300, offsetTop: 100 });
    visual.dispatchEvent(new window.Event('scroll'));
    await settle();

    expect(screenFrame().style.transform).toBe('translate(300px,100px) scale(0.5)');
  });

  it('resizes the screen frame when the visual viewport zooms', async () => {
    await renderPass();

    Object.assign(visual, { width: 103, height: 228.75, scale: 4 });
    visual.dispatchEvent(new window.Event('resize'));
    await settle();

    expect(screenFrame().style.transform).toBe('translate(542px,640px) scale(0.25)');
    expect(screenFrame().style.width).toBe('412px');
  });

  it('narrows the note input to a screen narrower than it', async () => {
    Object.assign(visual, { width: 130, height: 457.5, scale: 2 });
    await renderPass();
    pageElement('button', { left: 560, top: 700, width: 80, height: 30 }, { 'data-testid': 'pay' });

    await clickAt(600, 715);

    // The 260px screen leaves 244px between its margins.
    const note = container.querySelector<HTMLElement>('[data-live-annotation-note]');
    expect(note?.style.width).toBe('244px');
    expect(note?.style.left).toBe('8px');
  });

  it('keeps the pins on the page and opens the note input on the screen', async () => {
    await renderPass();
    pageElement('button', { left: 560, top: 700, width: 80, height: 30 }, { 'data-testid': 'pay' });

    await clickAt(600, 715);

    // The pin stays at its element in viewport pixels and moves with the page.
    expect(pins()[0].style.left).toBe('548px');
    expect(pins()[0].style.top).toBe('688px');
    // The pin is 12 screen pixels from the left edge, so the note input goes on its right.
    const note = container.querySelector<HTMLElement>('[data-live-annotation-note]');
    expect(note?.parentElement).toBe(screenFrame());
    expect(note?.style.left).toBe('68px');
    expect(note?.style.top).toBe('96px');
  });

  it('keeps the note input on the screen for a mark outside the visual viewport', async () => {
    await renderPass();
    pageElement('button', { left: 100, top: 100, width: 80, height: 30 }, { 'data-testid': 'pay' });

    await clickAt(140, 115);

    const note = container.querySelector<HTMLElement>('[data-live-annotation-note]');
    expect(note?.style.left).toBe('8px');
    expect(note?.style.top).toBe('8px');
  });

  it('drags the bar in screen pixels of the zoomed visual viewport', async () => {
    await renderPass();
    const card = bar() as HTMLElement;
    placeAt(card, { left: 590, top: 690, width: 100, height: 20 });
    const grip = card.querySelector('[data-live-annotation-bar-drag-handle]') as HTMLElement;

    pointer('pointerdown', 600, 700, grip);
    pointer('pointermove', 610, 720, card);
    pointer('pointerup', 610, 720, card);
    await settle();

    // 10 viewport pixels from the bar's corner are 20 on the screen, which the drag keeps.
    expect(card.style.left).toBe(`${(610 - 542) * 2 - 20}px`);
    expect(card.style.top).toBe(`${(720 - 640) * 2 - 20}px`);
  });
});

describe('notes', () => {
  it('requires text for Save, Enter and Done and never stores a blank draft', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    expect(button(t('liveAnnotation.note.save')).disabled).toBe(true);
    await typeNote('  \n  ');
    expect(button(t('liveAnnotation.note.save')).disabled).toBe(true);
    expect(button(t('liveAnnotation.bar.done')).disabled).toBe(true);
    key('Enter', noteInput() as HTMLTextAreaElement);
    press(t('liveAnnotation.bar.done'));
    await settle();
    expect(noteInput()).not.toBeNull();
    expect(onCapture).not.toHaveBeenCalled();
    expect(liveAnnotationSession.load('proj_key')?.marks).toEqual([]);

    await typeNote('  Total is wrong  ');
    expect(button(t('liveAnnotation.note.save')).disabled).toBe(false);
    key('Enter', noteInput() as HTMLTextAreaElement);
    await settle();
    expect(noteInput()).toBeNull();
    pins()[0].click();
    await settle();
    await typeNote('  ');
    key('Enter', noteInput() as HTMLTextAreaElement);
    await settle();
    expect(noteInput()).not.toBeNull();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    expect((await capturedMarks()).map((mark) => mark.note)).toEqual(['Total is wrong']);
  });

  it('drops a blank draft when the next mark is placed', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await clickAt(100, 100, document.body, 140, 140);
    expect(pins()).toHaveLength(1);
    expect(noteInput()?.getAttribute('aria-label')).toBe(
      t('liveAnnotation.note.label', { number: 1 })
    );
    await typeNote('Second area');
    const marks = await capturedMarks();
    expect(marks.map((mark) => mark.note)).toEqual(['Second area']);
    expect(marks[0].rect.left).toBe(100);
  });

  it('removes the mark just placed on Escape and renumbers the rest', async () => {
    await renderPass();

    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await clickAt(100, 100, document.body, 140, 140);
    await typeNote('Second area');
    await clickAt(200, 200, document.body, 240, 240);
    expect(pins().map((pin) => pin.textContent)).toEqual(['1', '2', '3']);

    key('Escape', noteInput() as HTMLTextAreaElement);
    await settle();

    expect(pins().map((pin) => pin.textContent)).toEqual(['1', '2']);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('edits or deletes an existing mark from its pin', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await typeNote('First');
    key('Enter', noteInput() as HTMLTextAreaElement);
    await clickAt(100, 100, document.body, 140, 140);
    await saveNote();
    await settle();

    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(noteInput()?.value).toBe('First');
    await typeNote('Edited');
    key('Escape', noteInput() as HTMLTextAreaElement);
    await settle();
    // Escape on an existing mark only closes its note input.
    expect(pins()).toHaveLength(2);

    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    press(t('liveAnnotation.note.delete'));
    await settle();

    expect(pins().map((pin) => pin.textContent)).toEqual(['1']);
    const marks = await capturedMarks();
    expect(marks).toHaveLength(1);
    expect(marks[0].rect.left).toBe(100);
  });

  it('previews multiline notes over the mark and pin without opening the editor', async () => {
    await renderPass();
    const target = pageElement(
      'button',
      { left: 100, top: 100, width: 120, height: 40 },
      { 'data-testid': 'buy' }
    );
    const preview = () => container.querySelector('[data-live-annotation-preview]');
    await clickAt(150, 110, target);
    const save = button(t('liveAnnotation.note.save'));
    expect(save.textContent).toContain('↵');
    expect(save.parentElement?.querySelector('[role="tooltip"]')?.textContent).toBe(
      t('liveAnnotation.note.shortcuts')
    );
    await typeNote('First\nSecond');
    key('Enter', noteInput() as HTMLTextAreaElement);
    await settle();

    pointer('pointermove', 150, 110, target);
    await settle();
    expect(preview()?.textContent).toBe('First\nSecond');
    expect(noteInput()).toBeNull();
    pointer('pointermove', 300, 300);
    await settle();
    expect(preview()).toBeNull();

    pointer('pointermove', 95, 95, pins()[0]);
    await settle();
    expect(preview()?.textContent).toBe('First\nSecond');
    pins()[0].click();
    await settle();
    expect(preview()).toBeNull();
    expect(noteInput()?.value).toBe('First\nSecond');
  });

  it('saves an edited note on an existing pin with Enter and keeps it on Escape', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await typeNote('First');
    key('Enter', noteInput() as HTMLTextAreaElement);
    await settle();

    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    await typeNote('Edited');
    key('Enter', noteInput() as HTMLTextAreaElement);
    await settle();
    expect(noteInput()).toBeNull();
    expect(pins()[0].getAttribute('aria-description')).toBe('Edited');

    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    await typeNote('Discarded');
    key('Escape', noteInput() as HTMLTextAreaElement);
    await settle();

    const [mark] = await capturedMarks();
    expect(mark.note).toBe('Edited');
  });

  it('saves and closes an open note on a mode switch, so I and Escape still work', async () => {
    await renderPass();
    const stored = () => liveAnnotationSession.load('proj_key')?.marks.map((mark) => mark.note);

    await clickAt(10, 10, document.body, 40, 40);
    await typeNote('  Typed, not saved  ');
    press(t('liveAnnotation.bar.interact'));
    await settle();
    expect(noteInput()).toBeNull();
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
    expect(stored()).toEqual(['Typed, not saved']);

    expect(key('i').defaultPrevented).toBe(true);
    await settle();
    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');

    await clickAt(100, 100, document.body, 140, 140);
    press(t('liveAnnotation.bar.mark'));
    await settle();
    expect(noteInput()).toBeNull();
    expect(pins()).toHaveLength(1);
    expect(stored()).toEqual(['Typed, not saved']);

    key('Escape');
    await settle();
    expect(
      container
        .querySelector('[data-live-annotation-row]')
        ?.getAttribute('data-live-annotation-row')
    ).toBe('discard');
  });

  it('ignores I while a note input is open', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);

    expect(key('i', noteInput() as HTMLTextAreaElement).defaultPrevented).toBe(false);
    expect(key('i').defaultPrevented).toBe(false);
    await settle();

    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
    expect(noteInput()).not.toBeNull();
  });

  it('limits notes to 500 characters', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);

    expect(noteInput()?.maxLength).toBe(PAGE_MARK_LIMITS.maxNoteLength);
    await typeNote('x'.repeat(PAGE_MARK_LIMITS.maxNoteLength + 50));
    key('Enter', noteInput() as HTMLTextAreaElement);

    const [mark] = await capturedMarks();
    expect(mark.note).toHaveLength(PAGE_MARK_LIMITS.maxNoteLength);
  });
});

describe('mark cap', () => {
  it('never holds more marks than its cap and shows a hint', async () => {
    await renderPass({ maxMarks: 2 });

    for (const x of [10, 100, 200]) {
      await clickAt(x, 10, document.body, x + 30, 40);
      if (x !== 200) await saveNote();
    }

    expect(pins()).toHaveLength(2);
    expect(container.querySelector('[data-live-annotation-hint="markLimit"]')).not.toBeNull();
  });

  it('defaults to the per-pass limit', async () => {
    await renderPass();

    for (let index = 0; index <= PAGE_MARK_LIMITS.maxMarksPerPass; index++) {
      await clickAt(index * 10, 10, document.body, index * 10 + 8, 40);
      if (index < PAGE_MARK_LIMITS.maxMarksPerPass) await saveNote();
    }

    expect(pins()).toHaveLength(PAGE_MARK_LIMITS.maxMarksPerPass);
  });
});

describe('scroll lock', () => {
  it('locks scrolling once a mark exists, without overflow: hidden', async () => {
    await renderPass();
    const wheel = () => {
      const event = new window.WheelEvent('wheel', { bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(wheel()).toBe(false);
    expect(key('ArrowDown').defaultPrevented).toBe(false);

    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();

    expect(wheel()).toBe(true);
    const touchMove = new window.Event('touchmove', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(touchMove);
    expect(touchMove.defaultPrevented).toBe(true);
    for (const scrollKey of ['ArrowDown', 'PageDown', 'End', ' ']) {
      expect(key(scrollKey).defaultPrevented).toBe(true);
    }
    await settle();
    expect(container.querySelector('[data-live-annotation-hint="scrollLocked"]')).not.toBeNull();
    for (const element of [document.documentElement, document.body]) {
      expect(element.style.overflow).toBe('');
      expect(getComputedStyle(element).overflow).not.toBe('hidden');
    }

    press(t('liveAnnotation.bar.undo'));
    await settle();
    expect(wheel()).toBe(false);

    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.clear'));
    await settle();
    expect(wheel()).toBe(true);
    press(t('liveAnnotation.bar.removeAll'));
    await settle();
    expect(wheel()).toBe(false);
  });

  it('puts the window back when it scrolls without a cancelable event', async () => {
    await renderPass();
    const scrollTo = window.scrollTo as unknown as ReturnType<typeof mock>;
    const scrollWindowTo = (top: number) => {
      Object.defineProperty(window, 'scrollY', { configurable: true, value: top });
      document.dispatchEvent(new window.Event('scroll'));
    };

    // Before the first mark the page scrolls freely.
    scrollWindowTo(120);
    const before = scrollTo.mock.calls.length;
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();

    // A scrollbar drag or find-in-page moves the page; the pass undoes it and says why.
    scrollWindowTo(400);
    expect(scrollTo.mock.calls.length).toBe(before + 1);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 120, behavior: 'instant' });
    await settle();
    expect(container.querySelector('[data-live-annotation-hint="scrollLocked"]')).not.toBeNull();

    // The scroll event of the restore itself, and of a scroller inside the page, move nothing.
    scrollWindowTo(120);
    document.body.dispatchEvent(new window.Event('scroll'));
    expect(scrollTo.mock.calls.length).toBe(before + 1);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });

  function touchMove(target: EventTarget) {
    const event = new window.Event('touchmove', {
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    target.dispatchEvent(event);
    return event;
  }

  const scrollHint = () => container.querySelector('[data-live-annotation-hint="scrollLocked"]');

  it('leaves touch drags on the bar alone', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();

    const handle = container.querySelector('[data-live-annotation-bar-drag-handle]') as HTMLElement;
    expect(touchMove(handle).defaultPrevented).toBe(false);
    await settle();
    expect(scrollHint()).toBeNull();
  });

  it('cancels the scroll of a Box drag for the next mark without a hint', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();

    pointer('pointerdown', 100, 100);
    expect(touchMove(document.body).defaultPrevented).toBe(true);
    pointer('pointermove', 150, 150);
    expect(touchMove(document.body).defaultPrevented).toBe(true);
    pointer('pointerup', 150, 150);
    await settle();
    expect(scrollHint()).toBeNull();
    expect(pins()).toHaveLength(2);

    await saveNote();
    expect(touchMove(document.body).defaultPrevented).toBe(true);
    await settle();
    expect(scrollHint()).not.toBeNull();
  });

  it('lets scroll keys reach editable elements', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();

    const input = document.body.appendChild(document.createElement('textarea'));
    expect(key('ArrowDown', input).defaultPrevented).toBe(false);
  });
});

describe('link guard', () => {
  async function markThenInteract() {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
  }

  function clickLink(attributes: Record<string, string>) {
    const link = document.body.appendChild(document.createElement('a'));
    Object.entries(attributes).forEach(([name, value]) => link.setAttribute(name, value));
    link.textContent = 'Go';
    const hostHandler = mock(() => undefined);
    link.addEventListener('click', hostHandler);
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    return { event, hostHandler };
  }

  it('closes the leave-page prompt when Undo or Clear leaves no marks', async () => {
    await markThenInteract();
    clickLink({ href: '/orders' });
    await settle();
    expect(container.textContent).toContain(t('liveAnnotation.bar.leavePage'));

    press(t('liveAnnotation.bar.undo'));
    await settle();

    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));
  });

  it('closes the leave-page prompt on Escape and keeps the pass', async () => {
    await markThenInteract();
    clickLink({ href: '/orders' });
    await settle();

    key('Escape');
    await settle();

    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));
    expect(onCancel).not.toHaveBeenCalled();
    expect(pins()).toHaveLength(1);
  });

  it('saves and closes an open note before the leave-page prompt opens', async () => {
    await markThenInteract();
    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    await typeNote('Typed, not saved');

    clickLink({ href: '/orders' });
    await settle();

    expect(noteInput()).toBeNull();
    expect(container.textContent).toContain(t('liveAnnotation.bar.leavePage'));
    key('Escape');
    await settle();
    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));
    expect(onCancel).not.toHaveBeenCalled();
    const [mark] = await capturedMarks();
    expect(mark.note).toBe('Typed, not saved');
  });

  it('asks before leaving the page and stays on Stay', async () => {
    await markThenInteract();

    const { event, hostHandler } = clickLink({ href: '/orders' });
    await settle();

    expect(event.defaultPrevented).toBe(true);
    expect(hostHandler).not.toHaveBeenCalled();
    expect(container.textContent).toContain(t('liveAnnotation.bar.leavePage'));
    press(t('liveAnnotation.bar.stay'));
    await settle();
    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));
    expect(pins()).toHaveLength(1);
  });

  it('captures first and passes the link to follow', async () => {
    await markThenInteract();

    clickLink({ href: '/orders?page=2' });
    await settle();
    press(t('liveAnnotation.bar.captureFirst'));
    await settle();

    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture.mock.calls[0][2]).toEqual({
      followHref: 'https://shop.example.com/orders?page=2',
    });
  });

  it('lets links through without marks, to the same URL or into a new tab', async () => {
    await renderPass();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    expect(clickLink({ href: '/orders' }).event.defaultPrevented).toBe(false);

    await clickAt(10, 10, document.body, 40, 40);
    press(t('liveAnnotation.bar.mark'));
    await settle();
    await clickAt(100, 100, document.body, 140, 140);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();

    expect(clickLink({ href: PASS_URL }).event.defaultPrevented).toBe(false);
    const newTab = clickLink({ href: '/orders', target: '_blank' });
    expect(newTab.event.defaultPrevented).toBe(false);
    expect(newTab.hostHandler).toHaveBeenCalled();
  });
});

describe('URL changes', () => {
  async function markedPass() {
    const live = pageElement(
      'button',
      { left: 10, top: 10, width: 50, height: 20 },
      {
        'data-testid': 'live',
      }
    );
    const replaced = pageElement(
      'span',
      { left: 100, top: 10, width: 50, height: 20 },
      {
        'data-testid': 'replaced',
      }
    );
    const removed = pageElement(
      'em',
      { left: 200, top: 10, width: 50, height: 20 },
      {
        'data-testid': 'removed',
      }
    );
    await renderPass();
    for (const element of [live, replaced, removed]) {
      const box = element.getBoundingClientRect();
      await clickAt(box.left + 5, box.top + 5, element);
      await saveNote();
    }
    await settle();
    expect(pins()).toHaveLength(3);
    return { live, replaced, removed };
  }

  function expectSuspended() {
    expect(pins()).toHaveLength(0);
    expect(button(t('liveAnnotation.bar.done')).disabled).toBe(true);
    expect(container.textContent).toContain(
      t('liveAnnotation.bar.suspended', { path: '/checkout' })
    );
  }

  it('suspends on pushState and re-attaches each mark on return', async () => {
    const { live, replaced, removed } = await markedPass();

    window.history.pushState({}, '', '/cart');
    await settle();
    expectSuspended();

    // The SPA re-renders: one element moves, one is replaced, one is gone.
    placeAt(live, { left: 15, top: 30, width: 50, height: 20 });
    replaced.remove();
    removed.remove();
    const fresh = pageElement(
      'span',
      { left: 120, top: 40, width: 60, height: 20 },
      {
        'data-testid': 'replaced',
      }
    );
    window.history.pushState({}, '', '/checkout');
    await settle();

    expect(pins()).toHaveLength(3);
    expect(button(t('liveAnnotation.bar.done')).disabled).toBe(false);
    const [liveMark, requeried, stored] = await capturedMarks();
    expect(liveMark.target).toBe(live);
    expect(liveMark.rect).toEqual({ left: 15, top: 30, width: 50, height: 20 });
    expect(requeried.target).toBe(fresh);
    expect(requeried.rect).toEqual({ left: 120, top: 40, width: 60, height: 20 });
    expect(stored.rect).toEqual({ left: 200, top: 10, width: 50, height: 20 });
  });

  it('does not re-measure marks against another page while suspended', async () => {
    const { live } = await markedPass();
    window.history.pushState({}, '', '/cart');
    await settle();

    placeAt(live, { left: 400, top: 400, width: 50, height: 20 });
    window.dispatchEvent(new window.Event('resize'));
    press(t('liveAnnotation.bar.interact'));
    await settle();

    expect(liveAnnotationSession.load('proj_key')?.marks[0].rect).toEqual({
      left: 10,
      top: 10,
      width: 50,
      height: 20,
    });
  });

  it('restores the history methods when the pass ends', async () => {
    const hasOwn = (method: string) => Object.prototype.hasOwnProperty.call(window.history, method);
    await renderPass();
    expect(hasOwn('pushState')).toBe(true);
    expect(hasOwn('replaceState')).toBe(true);

    render(null, container);

    expect(hasOwn('pushState')).toBe(false);
    expect(hasOwn('replaceState')).toBe(false);
    expect(window.history.pushState).toBe(window.History.prototype.pushState);
  });

  it('goes quiet after the pass ends when another script wrapped pushState', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    const wrapped = window.history.pushState;
    const hostWrapper = function (this: History, ...args: Parameters<History['pushState']>) {
      wrapped.apply(this, args);
    };
    window.history.pushState = hostWrapper;

    render(null, container);
    liveAnnotationSession.clear('proj_key');
    const scrollCalls = (window.scrollTo as unknown as ReturnType<typeof mock>).mock.calls.length;
    window.history.pushState({}, '', '/cart');
    window.history.pushState({}, '', '/checkout');
    await settle();

    // The host wrapper stays, but the pass behind it no longer suspends, resumes or saves.
    expect(window.history.pushState).toBe(hostWrapper);
    expect((window.scrollTo as unknown as ReturnType<typeof mock>).mock.calls.length).toBe(
      scrollCalls
    );
    expect(liveAnnotationSession.load('proj_key')).toBeNull();
  });

  it('lets the other page scroll while the pass is suspended', async () => {
    await markedPass();
    const wheel = () => {
      const event = new window.WheelEvent('wheel', { bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheel()).toBe(true);

    window.history.pushState({}, '', '/cart');
    await settle();
    expect(wheel()).toBe(false);

    window.history.pushState({}, '', '/checkout');
    await settle();
    expect(wheel()).toBe(true);
    expect(window.scrollTo).toHaveBeenCalledWith({ left: 0, top: 0, behavior: 'instant' });
  });

  it('suspends on replaceState, popstate and hashchange', async () => {
    await markedPass();
    const silentlyGoTo = (url: string) =>
      window.History.prototype.pushState.call(window.history, {}, '', url);

    window.history.replaceState({}, '', '/cart');
    await settle();
    expectSuspended();
    window.history.replaceState({}, '', '/checkout');
    await settle();
    expect(pins()).toHaveLength(3);

    silentlyGoTo('/account');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    await settle();
    expectSuspended();
    silentlyGoTo('/checkout');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    await settle();
    expect(pins()).toHaveLength(3);

    silentlyGoTo('/checkout#reviews');
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await settle();
    expectSuspended();
  });

  it('follows URL changes freely before the first mark', async () => {
    await renderPass();

    window.history.pushState({}, '', '/cart');
    await settle();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();

    expect(button(t('liveAnnotation.bar.done')).disabled).toBe(false);
    await capturedMarks();
    expect(onCapture.mock.calls[0][1]).toBe('https://shop.example.com/cart');
  });
});

describe('sessionStorage', () => {
  it('writes the pass on every change, scoped by API key', async () => {
    const target = pageElement(
      'button',
      { left: 100, top: 100, width: 80, height: 30 },
      {
        'data-testid': 'buy',
      }
    );
    await renderPass();
    expect(liveAnnotationSession.load('proj_key')?.marks).toEqual([]);

    await clickAt(110, 110, target);
    await typeNote('Broken');
    key('Enter', noteInput() as HTMLTextAreaElement);
    press(t('liveAnnotation.bar.interact'));
    await settle();

    const stored = liveAnnotationSession.load('proj_key');
    expect(stored).toMatchObject({
      url: PASS_URL,
      mode: 'interact',
      marks: [
        {
          note: 'Broken',
          rect: { left: 100, top: 100, width: 80, height: 30 },
          element: { selector: '[data-testid="buy"]', tag: 'button' },
        },
      ],
    });
    expect(liveAnnotationSession.load('other_key')).toBeNull();
  });

  it('restores a pass on the same URL with its scroll position and marks', async () => {
    const target = pageElement(
      'button',
      { left: 100, top: 140, width: 80, height: 30 },
      {
        'data-testid': 'buy',
      }
    );
    await renderPass({
      initial: {
        url: PASS_URL,
        scrollX: 0,
        scrollY: 480,
        mode: 'interact',
        touchTool: 'element',
        marks: [
          {
            rect: { left: 100, top: 100, width: 80, height: 30 },
            note: 'Broken',
            element: { selector: '[data-testid="buy"]', tag: 'button' },
          },
        ],
      },
    });

    expect(window.scrollTo).toHaveBeenCalledWith({ left: 0, top: 480, behavior: 'instant' });
    expect(pins()).toHaveLength(1);
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
    const [mark] = await capturedMarks();
    expect(mark.target).toBe(target);
    expect(mark.note).toBe('Broken');
  });

  it('cuts a restored pass to the mark cap', async () => {
    await renderPass({
      maxMarks: 2,
      initial: {
        url: PASS_URL,
        scrollX: 0,
        scrollY: 0,
        mode: 'mark',
        touchTool: 'element',
        marks: [10, 20, 30, 40].map((left) => ({
          note: 'Check area',
          rect: { left, top: 1, width: 5, height: 5 },
        })),
      },
    });

    expect(pins()).toHaveLength(2);
    const marks = await capturedMarks();
    expect(marks.map((mark) => mark.rect.left)).toEqual([10, 20]);
  });

  it('does not suspend for a stored pass whose marks are all over the cap', async () => {
    await renderPass({
      maxMarks: 0,
      initial: {
        url: 'https://shop.example.com/other',
        scrollX: 0,
        scrollY: 0,
        mode: 'mark',
        touchTool: 'element',
        marks: [{ note: 'Check area', rect: { left: 1, top: 1, width: 5, height: 5 } }],
      },
    });

    expect(pins()).toHaveLength(0);
    expect(container.textContent).not.toContain(
      t('liveAnnotation.bar.suspended', { path: '/other' })
    );
  });

  it('shows the suspended bar for a pass restored on another URL', async () => {
    await renderPass({
      initial: {
        url: 'https://shop.example.com/checkout?step=2',
        scrollX: 0,
        scrollY: 0,
        mode: 'mark',
        touchTool: 'element',
        marks: [{ note: 'Check area', rect: { left: 1, top: 1, width: 5, height: 5 } }],
      },
    });

    expect(pins()).toHaveLength(0);
    expect(button(t('liveAnnotation.bar.done')).disabled).toBe(true);
    expect(container.textContent).toContain(
      t('liveAnnotation.bar.suspended', { path: '/checkout' })
    );
  });
});

describe('host modal dialogs', () => {
  let hostDialog: HTMLDialogElement;
  let hostModalOpen: boolean;
  let showModal: ReturnType<typeof mock>;

  beforeEach(() => {
    showModal = mock(() => undefined);
    (window.HTMLDialogElement.prototype as unknown as { showModal: () => void }).showModal =
      showModal;
    hostDialog = document.body.appendChild(document.createElement('dialog'));
    hostModalOpen = false;
    const querySelectorAll = document.querySelectorAll.bind(document);
    document.querySelectorAll = ((selector: string) =>
      selector === 'dialog:modal'
        ? hostModalOpen
          ? [hostDialog]
          : []
        : querySelectorAll(selector)) as typeof document.querySelectorAll;
  });

  const layer = () => container.querySelector('[data-live-annotation-layer]') as HTMLElement;

  /** Gives a bar control a position, as jsdom does no layout. */
  function placeControl(label: string, box: Box) {
    button(label).getBoundingClientRect = () =>
      ({
        ...box,
        x: box.left,
        y: box.top,
        right: box.left + box.width,
        bottom: box.top + box.height,
      }) as DOMRect;
  }

  /**
   * A press the browser sends to the host modal, because an inert bar is not hit-tested. The
   * host dialog's own listeners record whatever reaches it.
   */
  function pressThroughHost(x: number, y: number) {
    const hostHandler = mock(() => undefined);
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      hostDialog.addEventListener(type, hostHandler);
    }
    const down = pointerOf('pointerdown', x, y);
    const up = pointerOf('pointerup', x, y);
    return { down, up, hostHandler };
  }

  async function renderInteract() {
    await renderPass();
    press(t('liveAnnotation.bar.interact'));
    await settle();
  }

  async function interactWithHostModalOpenedLater() {
    await renderInteract();
    hostModalOpen = true;
  }

  it('moves the layer into a modal dialog of its own in Mark mode while the host shows one', async () => {
    await renderPass();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');

    hostModalOpen = true;
    press(t('liveAnnotation.bar.interact'));
    await settle();
    press(t('liveAnnotation.bar.mark'));
    await settle();

    expect(layer().tagName).toBe('DIALOG');
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');
    expect(showModal).toHaveBeenCalled();
    // The bar stays inside the layer, so it remains interactive above the host modal.
    expect(layer().querySelector('[data-live-annotation-bar]')).not.toBeNull();

    // The layer's dialog leaves the host page inert, so the element is found by geometry in the
    // host's modal dialog, never by the browser's hit testing.
    hostDialog.open = true;
    const target = hostDialog.appendChild(document.createElement('button'));
    target.setAttribute('data-testid', 'in-modal');
    placeAt(target, { left: 100, top: 100, width: 80, height: 30 });
    const elementFromPoint = mock(() => document.documentElement);
    document.elementFromPoint = elementFromPoint as unknown as typeof document.elementFromPoint;
    await clickAt(110, 110, layer());
    expect(elementFromPoint).not.toHaveBeenCalled();
    expect(pins()).toHaveLength(1);
    expect(layer().querySelector('[data-live-annotation-pin]')).not.toBeNull();
    await typeNote('Check this area');
    const [mark] = await capturedMarks();
    expect(mark.target).toBe(target);
  });

  it('never makes Interact mode a modal dialog, so the host modal stays usable', async () => {
    hostModalOpen = true;
    await renderPass();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');

    press(t('liveAnnotation.bar.interact'));
    await settle();

    expect(layer().tagName).not.toBe('DIALOG');
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');
    // A press on the host modal, away from the bar, reaches it untouched.
    const { down, up, hostHandler } = pressThroughHost(500, 500);
    expect(down.defaultPrevented).toBe(false);
    expect(up.defaultPrevented).toBe(false);
    expect(hostHandler).toHaveBeenCalledTimes(2);
  });

  it('leaves a press away from the controls to the host without scanning for modals', async () => {
    await renderInteract();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const queries: string[] = [];
    const querySelectorAll = document.querySelectorAll.bind(document);
    document.querySelectorAll = ((selector: string) => {
      queries.push(selector);
      return querySelectorAll(selector);
    }) as typeof document.querySelectorAll;

    const { down, up, hostHandler } = pressThroughHost(500, 500);

    expect(down.defaultPrevented).toBe(false);
    expect(up.defaultPrevented).toBe(false);
    expect(hostHandler).toHaveBeenCalledTimes(2);
    expect(queries).not.toContain('dialog:modal');
    expect(queries).not.toContain('*');
  });

  it('checks a nested shadow modal on each hit, even for a control outside the bar box', async () => {
    await renderInteract();
    placeAt(bar() as HTMLElement, { left: 100, top: 600, width: 180, height: 32 });
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const outer = document.body
      .appendChild(document.createElement('div'))
      .attachShadow({ mode: 'open' });
    const inner = outer.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
    inner.appendChild(hostDialog);
    const querySelectorAll = inner.querySelectorAll.bind(inner);
    inner.querySelectorAll = ((selector: string) =>
      querySelectorAll(
        selector === 'dialog:modal' ? 'dialog[open]' : selector
      )) as typeof inner.querySelectorAll;

    expect(pressThroughHost(310, 610).down.defaultPrevented).toBe(false);
    hostDialog.open = true;
    expect(pressThroughHost(310, 610).down.defaultPrevented).toBe(true);
    hostDialog.open = false;
    expect(pressThroughHost(310, 610).down.defaultPrevented).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('activates a bar control by position when the host modal opened after Interact', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });

    const { down, up, hostHandler } = pressThroughHost(310, 610);

    expect(down.defaultPrevented).toBe(true);
    expect(up.defaultPrevented).toBe(true);
    expect(hostHandler).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('switches to Mark by position and then opens the widget dialog', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.mark'), { left: 100, top: 600, width: 60, height: 32 });

    pressThroughHost(120, 610);
    await settle();

    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');
    expect(showModal).toHaveBeenCalled();
  });

  it('uses the modal dialog on the first Mark render after the host opened one in Interact', async () => {
    await interactWithHostModalOpenedLater();
    hostDialog.setAttribute('open', '');
    placeControl(t('liveAnnotation.bar.mark'), { left: 100, top: 600, width: 60, height: 32 });
    // Records the layer each time a render shows Mark, before any effect could correct it.
    const layersInMark: string[] = [];
    const observer = new window.MutationObserver(() => {
      if (button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed') !== 'true') return;
      layersInMark.push(layer().getAttribute('data-live-annotation-layer') ?? '');
    });
    observer.observe(container, { subtree: true, childList: true, attributes: true });

    pressThroughHost(120, 610);
    await settle();
    observer.disconnect();

    expect(layersInMark.length).toBeGreaterThan(0);
    expect(layersInMark.every((value) => value === 'modal')).toBe(true);
  });

  it('never opens the modal dialog on returning to Mark after the host modal closed', async () => {
    await renderPass();
    hostModalOpen = true;
    hostDialog.setAttribute('open', '');
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');
    press(t('liveAnnotation.bar.interact'));
    await settle();
    // The host closes its modal while the pass is in Interact mode, where it is not watched.
    hostModalOpen = false;
    hostDialog.removeAttribute('open');
    const shown = showModal.mock.calls.length;

    press(t('liveAnnotation.bar.mark'));
    await settle();

    expect(showModal.mock.calls.length).toBe(shown);
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');
  });

  it('runs Undo, Clear and Done by position and keeps disabled controls inactive', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await clickAt(100, 100, document.body, 140, 140);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    hostModalOpen = true;
    placeControl(t('liveAnnotation.bar.undo'), { left: 200, top: 600, width: 32, height: 32 });
    placeControl(t('liveAnnotation.bar.clear'), { left: 240, top: 600, width: 32, height: 32 });
    placeControl(t('liveAnnotation.bar.done'), { left: 280, top: 600, width: 60, height: 32 });

    pressThroughHost(210, 610);
    await settle();
    expect(pins()).toHaveLength(1);
    pressThroughHost(250, 610);
    await settle();
    expect(pins()).toHaveLength(1);
    expect(container.querySelector('[data-live-annotation-row="clear"]')).not.toBeNull();

    placeControl(t('liveAnnotation.bar.keepMarks'), { left: 200, top: 650, width: 60, height: 32 });
    pressThroughHost(210, 660);
    await settle();
    expect(container.querySelector('[data-live-annotation-row]')).toBeNull();
    expect(pins()).toHaveLength(1);

    pressThroughHost(250, 610);
    await settle();
    placeControl(t('liveAnnotation.bar.removeAll'), { left: 270, top: 650, width: 60, height: 32 });
    pressThroughHost(280, 660);
    await settle();
    expect(pins()).toHaveLength(0);

    // Done is disabled at zero marks: the press is still the bar's, but nothing runs.
    placeControl(t('liveAnnotation.bar.done'), { left: 280, top: 600, width: 60, height: 32 });
    const { down, hostHandler } = pressThroughHost(300, 610);
    await settle();
    expect(down.defaultPrevented).toBe(true);
    expect(hostHandler).not.toHaveBeenCalled();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('asks before Cancel discards the pass by position', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    hostModalOpen = true;
    placeControl(t('liveAnnotation.bar.cancel'), { left: 200, top: 600, width: 32, height: 32 });

    pressThroughHost(210, 610);
    await settle();
    expect(onCancel).not.toHaveBeenCalled();
    placeControl(t('liveAnnotation.bar.discard'), { left: 270, top: 650, width: 60, height: 32 });
    pressThroughHost(280, 660);
    await settle();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('keeps Stay and Capture first of the link guard usable by position', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    hostModalOpen = true;
    const link = hostDialog.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(container.textContent).toContain(t('liveAnnotation.bar.leavePage'));

    placeControl(t('liveAnnotation.bar.stay'), { left: 200, top: 650, width: 50, height: 32 });
    pressThroughHost(210, 660);
    await settle();
    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));

    // A new press on the link, not the trailing click of the press on Stay.
    pointer('pointerdown', 5, 5, link);
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    placeControl(t('liveAnnotation.bar.captureFirst'), {
      left: 260,
      top: 650,
      width: 90,
      height: 32,
    });
    pressThroughHost(270, 660);
    await settle();
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture.mock.calls[0][2]).toEqual({
      followHref: 'https://shop.example.com/orders',
    });
  });

  it('does not take a press on an inert bar over a host link for leaving the page', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    hostModalOpen = true;
    placeControl(t('liveAnnotation.bar.interact'), { left: 100, top: 600, width: 60, height: 32 });
    const link = hostDialog.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    const linkHandler = mock((event: Event) => event.preventDefault());
    link.addEventListener('click', linkHandler);

    pointer('pointerdown', 120, 610, link);
    pointer('pointerup', 120, 610, link);
    trailingClick(link, 120, 610);
    await settle();

    expect(linkHandler).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));
  });

  it('keeps a popover bar usable in Mark mode when the host modal opens later', async () => {
    await renderPass();
    hostModalOpen = true;
    placeControl(t('liveAnnotation.bar.interact'), { left: 100, top: 600, width: 60, height: 32 });

    pressThroughHost(120, 610);
    await settle();

    expect(pins()).toHaveLength(0);
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
  });

  it('checks for a host modal again when a suspended pass resumes in Mark mode', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    window.history.pushState({}, '', '/cart');
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');

    hostModalOpen = true;
    window.history.pushState({}, '', '/checkout');
    await settle();

    expect(pins()).toHaveLength(1);
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');
    expect(showModal).toHaveBeenCalled();
  });

  it('starts a pass restored in Interact mode as a popover under a host modal', async () => {
    hostModalOpen = true;
    await renderPass({
      initial: {
        url: PASS_URL,
        scrollX: 0,
        scrollY: 0,
        mode: 'interact',
        touchTool: 'element',
        marks: [{ note: 'Check area', rect: { left: 1, top: 1, width: 5, height: 5 } }],
      },
    });

    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');
    expect(showModal).not.toHaveBeenCalled();
  });

  /** The mouseup and click the browser sends after a press, at the same point. */
  function trailingClick(target: EventTarget, x: number, y: number) {
    // detail 1: a click a pointer produced. Keyboard and script clicks have detail 0.
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: x,
      clientY: y,
      detail: 1,
    };
    const up = new window.MouseEvent('mouseup', init);
    const click = new window.MouseEvent('click', init);
    target.dispatchEvent(up);
    target.dispatchEvent(click);
    return { up, click };
  }

  it('keeps the click of a press on Stay from the host link once Stay is gone', async () => {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    hostModalOpen = true;
    const link = hostDialog.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    const linkHandler = mock(() => undefined);
    link.addEventListener('click', linkHandler);
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    linkHandler.mockClear();

    placeControl(t('liveAnnotation.bar.stay'), { left: 200, top: 650, width: 50, height: 32 });
    pressThroughHost(210, 660);
    await settle();
    // Stay is gone now, so only the press itself can tell where its click belongs.
    const { up, click } = trailingClick(link, 210, 660);
    await settle();

    expect(up.defaultPrevented).toBe(true);
    expect(click.defaultPrevented).toBe(true);
    expect(linkHandler).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));
  });

  it('keeps the click of a press on Cancel from the host after the pass unmounts', async () => {
    onCancel = mock(() => render(null, container));
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });

    const { hostHandler } = pressThroughHost(310, 610);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(bar()).toBeNull();
    trailingClick(hostDialog, 310, 610);
    expect(hostHandler).not.toHaveBeenCalled();

    // The swallowed click ended the guard: the next press and click are the host's.
    pointer('pointerdown', 310, 610, hostDialog);
    trailingClick(hostDialog, 310, 610);
    expect(hostHandler).toHaveBeenCalledTimes(2);
  });

  it('ends the guard at the next press when the browser sends no click', async () => {
    onCancel = mock(() => render(null, container));
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const { hostHandler } = pressThroughHost(310, 610);

    pointer('pointerdown', 310, 610, hostDialog);
    const { click } = trailingClick(hostDialog, 310, 610);

    expect(click.defaultPrevented).toBe(false);
    expect(hostHandler).toHaveBeenCalledTimes(2);
  });

  it('ends the guard after a moment when no click and no press follow', async () => {
    onCancel = mock(() => render(null, container));
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const { hostHandler } = pressThroughHost(310, 610);

    await new Promise((resolve) => realSetTimeout(resolve, 650));
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    hostDialog.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(false);
    expect(hostHandler).toHaveBeenCalledTimes(1);
  });

  it('keeps a right or middle press on an inert control from the host without activating it', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const hostHandler = mock(() => undefined);
    hostDialog.addEventListener('pointerdown', hostHandler);
    hostDialog.addEventListener('contextmenu', hostHandler);
    hostDialog.addEventListener('auxclick', hostHandler);

    for (const button of [1, 2]) {
      const init = {
        clientX: 310,
        clientY: 610,
        button,
        isPrimary: true,
        pointerId: 1,
        bubbles: true,
        cancelable: true,
        composed: true,
      };
      const down = new window.PointerEvent('pointerdown', init);
      hostDialog.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      hostDialog.dispatchEvent(new window.PointerEvent('pointerup', init));
      const after = new window.MouseEvent(button === 2 ? 'contextmenu' : 'auxclick', init);
      hostDialog.dispatchEvent(after);
      expect(after.defaultPrevented).toBe(true);
    }
    await settle();

    expect(onCancel).not.toHaveBeenCalled();
    expect(hostHandler).not.toHaveBeenCalled();
  });

  /** The touch events the browser sends around a touch press. Only `touchend` follows the press. */
  function touchEnd(target: EventTarget) {
    const event = new window.Event('touchend', { bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return event;
  }

  async function passAskingToLeave() {
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    hostModalOpen = true;
    const link = hostDialog.appendChild(document.createElement('a'));
    link.setAttribute('href', '/orders');
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(container.textContent).toContain(t('liveAnnotation.bar.leavePage'));
  }

  it('keeps the touchend of a press on a bar control from the host in every case', async () => {
    const touchHandler = mock(() => undefined);
    hostDialog.addEventListener('touchend', touchHandler);

    // Cancel unmounts the pass.
    onCancel = mock(() => render(null, container));
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    pressThroughHost(310, 610);
    expect(onCancel).toHaveBeenCalledTimes(1);
    const afterCancel = touchEnd(hostDialog);
    expect(afterCancel.defaultPrevented).toBe(false);
    trailingClick(hostDialog, 310, 610);

    // Stay removes the control that was pressed.
    hostModalOpen = false;
    await passAskingToLeave();
    placeControl(t('liveAnnotation.bar.stay'), { left: 200, top: 650, width: 50, height: 32 });
    pressThroughHost(210, 660);
    await settle();
    expect(container.textContent).not.toContain(t('liveAnnotation.bar.leavePage'));
    touchEnd(hostDialog);
    trailingClick(hostDialog, 210, 660);

    // A press that started on a control and ended off it.
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    pointerOf('pointerdown', 310, 610);
    pointerOf('pointerup', 500, 500);
    touchEnd(hostDialog);
    const { click } = trailingClick(hostDialog, 500, 500);
    expect(click.defaultPrevented).toBe(true);

    expect(touchHandler).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('leaves a press that started on the host to the host, wherever it ends', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen: string[] = [];
    for (const type of ['pointerdown', 'pointerup', 'mouseup', 'click', 'touchend']) {
      hostDialog.addEventListener(type, () => seen.push(type));
    }

    pointer('pointerdown', 50, 50, hostDialog);
    const up = pointer('pointerup', 310, 610, hostDialog);
    touchEnd(hostDialog);
    const { up: mouseUp, click } = trailingClick(hostDialog, 310, 610);

    expect(seen).toEqual(['pointerdown', 'pointerup', 'touchend', 'mouseup', 'click']);
    expect([up, mouseUp, click].map((event) => event.defaultPrevented)).toEqual([
      false,
      false,
      false,
    ]);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('lets a keyboard or script click reach the host right after a press with no click', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.interact'), { left: 100, top: 600, width: 60, height: 32 });
    const hostButton = hostDialog.appendChild(document.createElement('button'));
    const hostClick = mock(() => undefined);
    hostButton.addEventListener('click', hostClick);

    // Chromium sends no click after some presses, so ownership is still open here.
    pressThroughHost(120, 610);
    // A script click (detail 0) is never the press's.
    hostButton.click();
    expect(hostClick).toHaveBeenCalledTimes(1);

    // Enter on a focused control ends ownership, and its click reaches the host.
    pressThroughHost(120, 610);
    key('Enter', hostButton);
    hostButton.dispatchEvent(
      new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
    );
    expect(hostClick).toHaveBeenCalledTimes(2);
  });

  it('tells pointer clicks from keyboard clicks where click is a PointerEvent', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.interact'), { left: 100, top: 600, width: 60, height: 32 });
    const clickOf = (init: PointerEventInit) => {
      const click = new window.PointerEvent('click', {
        bubbles: true,
        cancelable: true,
        ...init,
      });
      hostDialog.dispatchEvent(click);
      return click.defaultPrevented;
    };

    // A keyboard or script click has pointerId -1 and no pointerType.
    pressThroughHost(120, 610);
    expect(clickOf({ pointerId: -1, pointerType: '', detail: 0 })).toBe(false);
    // Chromium sends a touch tap's click with detail 0 but with the touch's pointer.
    expect(clickOf({ pointerId: 1, pointerType: 'touch', detail: 0 })).toBe(true);
  });

  const wait = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms));

  function pointerOf(
    type: string,
    x: number,
    y: number,
    init: Partial<PointerEventInit> = {},
    target: EventTarget = hostDialog
  ) {
    const event = new window.PointerEvent(type, {
      clientX: x,
      clientY: y,
      button: 0,
      isPrimary: true,
      pointerId: 1,
      // A finger by default, so touch events count as the press's.
      pointerType: 'touch',
      bubbles: true,
      cancelable: true,
      composed: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  }

  function recordHost(types: string[]) {
    const seen: string[] = [];
    for (const type of types) hostDialog.addEventListener(type, () => seen.push(type));
    return seen;
  }

  it('keeps a press held longer than the click timeout and activates its control', async () => {
    onCancel = mock(() => render(null, container));
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['pointerup', 'touchend', 'mouseup', 'click']);

    pointerOf('pointerdown', 310, 610);
    await wait(700);
    pointerOf('pointerup', 310, 610);
    touchEnd(hostDialog);
    trailingClick(hostDialog, 310, 610);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });

  it('keeps a held press that ends off its control without activating it', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['pointerup', 'touchend', 'mouseup', 'click']);

    pointerOf('pointerdown', 310, 610);
    await wait(700);
    pointerOf('pointerup', 500, 500);
    touchEnd(hostDialog);
    // The trailing click may come late; the timeout only starts at release.
    await wait(300);
    trailingClick(hostDialog, 500, 500);

    expect(onCancel).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it('ends ownership a moment after the release when no click follows', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.interact'), { left: 100, top: 600, width: 60, height: 32 });
    const seen = recordHost(['click']);

    pointerOf('pointerdown', 120, 610);
    await wait(700);
    pointerOf('pointerup', 120, 610);
    await wait(400);
    // Still inside the wait for the press's click.
    trailingClick(hostDialog, 120, 610);
    expect(seen).toEqual([]);

    pointerOf('pointerdown', 120, 610);
    pointerOf('pointerup', 120, 610);
    await wait(650);
    trailingClick(hostDialog, 120, 610);
    expect(seen).toEqual(['click']);
  });

  it('ends a press that is still down when the window loses focus', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['pointerup', 'click']);

    pointerOf('pointerdown', 310, 610);
    window.dispatchEvent(new window.FocusEvent('blur'));
    pointerOf('pointerup', 310, 610);
    trailingClick(hostDialog, 310, 610);

    expect(onCancel).not.toHaveBeenCalled();
    expect(seen).toEqual(['pointerup', 'click']);
  });

  it('keeps the contextmenu of a right press from the host in Windows order', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['mouseup', 'auxclick', 'contextmenu', 'click']);
    const mouse = (type: string) =>
      hostDialog.dispatchEvent(
        new window.MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: 310,
          clientY: 610,
          button: 2,
          detail: 1,
        })
      );

    pointerOf('pointerdown', 310, 610, { button: 2, pointerType: 'mouse' });
    pointerOf('pointerup', 310, 610, { button: 2, pointerType: 'mouse' });
    mouse('mouseup');
    mouse('auxclick');
    mouse('contextmenu');
    expect(seen).toEqual([]);

    // The contextmenu after release ended the press: the next click is the host's.
    trailingClick(hostDialog, 50, 50);
    expect(seen).toEqual(['mouseup', 'click']);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('leaves a second finger on the host alone and keeps the first finger on the bar', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['pointerdown', 'pointerup']);

    pointerOf('pointerdown', 310, 610, { pointerId: 1, pointerType: 'touch' });
    const second = pointerOf('pointerdown', 50, 50, {
      pointerId: 2,
      isPrimary: false,
      pointerType: 'touch',
    });
    pointerOf('pointerup', 50, 50, { pointerId: 2, isPrimary: false, pointerType: 'touch' });
    pointerOf('pointerup', 310, 610, { pointerId: 1, pointerType: 'touch' });

    expect(second.defaultPrevented).toBe(false);
    expect(seen).toEqual(['pointerdown', 'pointerup']);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('never takes a second finger on the bar while the first presses the host', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['pointerdown', 'pointerup', 'touchend']);

    pointerOf('pointerdown', 50, 50, { pointerId: 1, pointerType: 'touch' });
    pointerOf('pointerdown', 310, 610, { pointerId: 2, isPrimary: false, pointerType: 'touch' });
    pointerOf('pointerup', 310, 610, { pointerId: 2, isPrimary: false, pointerType: 'touch' });
    pointerOf('pointerup', 50, 50, { pointerId: 1, pointerType: 'touch' });
    touchEnd(hostDialog);

    expect(seen).toEqual(['pointerdown', 'pointerdown', 'pointerup', 'pointerup', 'touchend']);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('leaves a press the bar receives itself to the bar, so a control runs once', async () => {
    await interactWithHostModalOpenedLater();
    const cancel = button(t('liveAnnotation.bar.cancel'));
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });

    const down = pointerOf('pointerdown', 310, 610, {}, cancel);
    pointerOf('pointerup', 310, 610, {}, cancel);
    trailingClick(cancel, 310, 610);

    expect(down.defaultPrevented).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('leaves no listener on window after passes end', async () => {
    const counts = new Map<EventListenerOrEventListenerObject, number>();
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListener, options?: unknown) => {
      counts.set(listener, (counts.get(listener) ?? 0) + 1);
      add(type, listener, options as AddEventListenerOptions);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, listener: EventListener, options?: unknown) => {
      counts.set(listener, (counts.get(listener) ?? 0) - 1);
      remove(type, listener, options as EventListenerOptions);
    }) as typeof window.removeEventListener;
    const leftOver = () => Array.from(counts.values()).filter((count) => count !== 0).length;

    // Two passes in a row.
    await renderPass();
    render(null, container);
    await renderPass();
    render(null, container);
    expect(leftOver()).toBe(0);

    // A pass that unmounts during an owned press keeps its listeners until that press ends.
    onCancel = mock(() => render(null, container));
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    pressThroughHost(310, 610);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(leftOver()).toBeGreaterThan(0);
    trailingClick(hostDialog, 310, 610);
    expect(leftOver()).toBe(0);
  });

  it('starts from nothing when the window changes under a mounted pass', async () => {
    await renderPass();
    const oldContainer = container;
    restoreDom?.();
    restoreDom = installDom(PASS_URL);
    globalThis.PointerEvent = window.PointerEvent;
    container = document.body.appendChild(document.createElement('div'));
    const counts = new Map<EventListenerOrEventListenerObject, number>();
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListener, options?: unknown) => {
      counts.set(listener, (counts.get(listener) ?? 0) + 1);
      add(type, listener, options as AddEventListenerOptions);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, listener: EventListener, options?: unknown) => {
      counts.set(listener, (counts.get(listener) ?? 0) - 1);
      remove(type, listener, options as EventListenerOptions);
    }) as typeof window.removeEventListener;

    // The pass of the old window must not keep the new window's listeners alive.
    await renderPass();
    render(null, container);
    expect(Array.from(counts.values()).filter((count) => count !== 0)).toEqual([]);
    render(null, oldContainer);
  });

  it('leaves the modal layer when the host removes its open dialog during Mark mode', async () => {
    await renderPass();
    hostModalOpen = true;
    hostDialog.setAttribute('open', '');
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');

    // The dialog is removed while still open: no attribute changes and focus stays put.
    hostModalOpen = false;
    hostDialog.remove();
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');
  });

  it('leaves the modal layer when the host removes an open dialog from its shadow root', async () => {
    const host = document.body.appendChild(document.createElement('app-shell'));
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowDialog = shadow.appendChild(document.createElement('dialog'));
    let shadowModalOpen = false;
    const querySelectorAll = shadow.querySelectorAll.bind(shadow);
    shadow.querySelectorAll = ((selector: string) =>
      selector === 'dialog:modal'
        ? shadowModalOpen
          ? [shadowDialog]
          : []
        : querySelectorAll(selector)) as typeof shadow.querySelectorAll;
    await renderPass();

    // Showing the dialog moves focus into it.
    shadowModalOpen = true;
    shadowDialog.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true, composed: true }));
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');

    // Removed while still open, with no focus change.
    shadowModalOpen = false;
    shadowDialog.remove();
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');
  });

  it('follows a dialog that opens in a shadow root added during Mark mode', async () => {
    await renderPass();
    const host = document.createElement('app-shell');
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowDialog = shadow.appendChild(document.createElement('dialog'));
    let shadowModalOpen = false;
    const querySelectorAll = shadow.querySelectorAll.bind(shadow);
    shadow.querySelectorAll = ((selector: string) =>
      selector === 'dialog:modal'
        ? shadowModalOpen
          ? [shadowDialog]
          : []
        : querySelectorAll(selector)) as typeof shadow.querySelectorAll;
    document.body.appendChild(host);
    await settle();

    // It opens without a focus change.
    shadowModalOpen = true;
    shadowDialog.setAttribute('open', '');
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');
  });

  it('follows a host modal that opens and closes during Mark mode', async () => {
    await renderPass();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');

    hostModalOpen = true;
    hostDialog.setAttribute('open', '');
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');
    expect(showModal).toHaveBeenCalled();

    hostModalOpen = false;
    hostDialog.removeAttribute('open');
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');

    // Interact mode stays a popover even when the host modal opens again.
    press(t('liveAnnotation.bar.interact'));
    await settle();
    hostModalOpen = true;
    hostDialog.setAttribute('open', '');
    await settle();
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('popover');
  });

  it('keeps moves of an owned press from the host until it is released', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.interact'), { left: 100, top: 600, width: 60, height: 32 });
    const seen = recordHost(['pointermove', 'mousemove', 'touchmove']);
    const mouseMove = () =>
      hostDialog.dispatchEvent(
        new window.MouseEvent('mousemove', { bubbles: true, cancelable: true })
      );

    const mouse = { pointerType: 'mouse' };
    pointerOf('pointerdown', 120, 610, mouse);
    pointerOf('pointermove', 125, 612, mouse);
    mouseMove();
    expect(seen).toEqual([]);

    // After the release, moves are hovers for the page, even before the click arrives.
    pointerOf('pointerup', 125, 612, mouse);
    pointerOf('pointermove', 130, 615, mouse);
    mouseMove();
    expect(seen).toEqual(['pointermove', 'mousemove']);

    // A finger's moves on the bar stay with it as well.
    seen.length = 0;
    pointerOf('pointerdown', 120, 610);
    pointerOf('pointermove', 125, 612);
    hostDialog.dispatchEvent(new window.Event('touchmove', { bubbles: true, cancelable: true }));
    expect(seen).toEqual([]);
    pointerOf('pointerup', 125, 612);
  });

  it('keeps a held press through unrelated keys and ends a released one on a key', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['pointerup', 'click']);

    pointerOf('pointerdown', 310, 610);
    key('Shift', hostDialog);
    pointerOf('pointerup', 310, 610);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);

    key('Enter', hostDialog);
    trailingClick(hostDialog, 50, 50);
    expect(seen).toEqual(['click']);
  });

  it('leaves a finger on the host alone during a mouse press on the bar', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['pointerdown', 'pointerup', 'touchstart', 'touchend']);

    pointerOf('pointerdown', 310, 610, { pointerId: 1, pointerType: 'mouse' });
    // A finger is the primary touch pointer, though the mouse is down.
    pointerOf('pointerdown', 50, 50, { pointerId: 2, pointerType: 'touch' });
    hostDialog.dispatchEvent(new window.Event('touchstart', { bubbles: true, cancelable: true }));
    pointerOf('pointerup', 50, 50, { pointerId: 2, pointerType: 'touch' });
    touchEnd(hostDialog);
    pointerOf('pointerup', 310, 610, { pointerId: 1, pointerType: 'mouse' });

    expect(seen).toEqual(['pointerdown', 'touchstart', 'pointerup', 'touchend']);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('matches touch events to the owned finger by identifier', async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen: number[] = [];
    for (const type of ['touchstart', 'touchend']) {
      hostDialog.addEventListener(type, (event) =>
        seen.push(
          (event as unknown as { changedTouches: Array<{ identifier: number }> }).changedTouches[0]
            .identifier
        )
      );
    }
    const touch = (type: string, identifier: number) => {
      const event = new window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'changedTouches', { value: [{ identifier }] });
      hostDialog.dispatchEvent(event);
    };

    pointerOf('pointerdown', 310, 610, { pointerId: 1 });
    touch('touchstart', 7);
    pointerOf('pointerdown', 50, 50, { pointerId: 2, isPrimary: false });
    touch('touchstart', 8);
    pointerOf('pointerup', 50, 50, { pointerId: 2, isPrimary: false });
    touch('touchend', 8);
    pointerOf('pointerup', 310, 610, { pointerId: 1 });
    touch('touchend', 7);

    // Only the second finger's touch events reach the host.
    expect(seen).toEqual([8, 8]);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("leaves another mouse's moves and another finger's touches to the host", async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen: string[] = [];
    for (const type of ['mousemove', 'touchmove']) {
      hostDialog.addEventListener(type, (event) => {
        const touches = (event as unknown as { changedTouches?: Array<{ identifier: number }> })
          .changedTouches;
        seen.push(touches ? `${type} ${touches.map((t) => t.identifier).join('+')}` : type);
      });
    }
    const touch = (type: string, touches: Array<{ identifier: number; x: number; y: number }>) => {
      const event = new window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'changedTouches', {
        value: touches.map(({ identifier, x, y }) => ({ identifier, clientX: x, clientY: y })),
      });
      hostDialog.dispatchEvent(event);
    };

    pointerOf('pointerdown', 310, 610, { pointerId: 1 });
    // Two fingers land together; the one at the press point is the press's.
    touch('touchstart', [
      { identifier: 4, x: 50, y: 50 },
      { identifier: 3, x: 310, y: 610 },
    ]);
    // A separate mouse moves on the host while the finger is down.
    hostDialog.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 60 }));
    touch('touchmove', [{ identifier: 3, x: 311, y: 611 }]);
    touch('touchmove', [
      { identifier: 3, x: 312, y: 612 },
      { identifier: 4, x: 70, y: 70 },
    ]);
    pointerOf('pointerup', 312, 612, { pointerId: 1 });

    // The bar finger's own move stays with the bar.
    expect(seen).toEqual(['mousemove', 'touchmove 3+4']);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("keeps a tap's compatibility mouse moves from the host after its release", async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['mousemove', 'click']);
    const pointerClick = () =>
      hostDialog.dispatchEvent(
        new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
      );

    pointerOf('pointerdown', 310, 610);
    pointerOf('pointerup', 310, 610);
    hostDialog.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 310 }));
    pointerClick();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });

  it("lets a finger's click reach the host during a held mouse press on the bar", async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['click']);
    const mouse = { pointerId: 1, pointerType: 'mouse' };
    const finger = { pointerId: 2, pointerType: 'touch' };

    pointerOf('pointerdown', 310, 610, mouse);
    pointerOf('pointerdown', 50, 50, finger);
    pointerOf('pointerup', 50, 50, finger);
    hostDialog.dispatchEvent(
      new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
    );
    expect(seen).toEqual(['click']);

    // The mouse press is still the bar's and activates its control.
    pointerOf('pointerup', 310, 610, mouse);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("leaves a separate mouse's presses on the host to it during a held bar touch", async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen = recordHost(['mousedown', 'mousemove', 'mouseup']);
    const mouse = (type: string) =>
      hostDialog.dispatchEvent(
        new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 60, clientY: 60 })
      );

    pointerOf('pointerdown', 310, 610);
    // A mouse drags on the host dialog while the finger holds the bar control.
    pointerOf('pointerdown', 60, 60, { pointerId: 2, pointerType: 'mouse' });
    mouse('mousedown');
    mouse('mousemove');
    mouse('mouseup');
    pointerOf('pointerup', 60, 60, { pointerId: 2, pointerType: 'mouse' });
    pointerOf('pointerup', 310, 610);

    expect(seen).toEqual(['mousedown', 'mousemove', 'mouseup']);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("tells another mouse's right click from the long press of a held bar touch", async () => {
    await interactWithHostModalOpenedLater();
    placeControl(t('liveAnnotation.bar.cancel'), { left: 300, top: 600, width: 32, height: 32 });
    const seen: string[] = [];
    hostDialog.addEventListener('contextmenu', (event) =>
      seen.push(`${(event as PointerEvent).pointerType ?? 'none'} ${event.clientX}`)
    );
    const menu = (x: number, y: number, pointerType?: string) =>
      hostDialog.dispatchEvent(
        pointerType
          ? new window.PointerEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: x,
              clientY: y,
              pointerType,
            })
          : new window.MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: x,
              clientY: y,
            })
      );

    pointerOf('pointerdown', 310, 610);
    // A mouse right click on the host, reported with and without a pointer type.
    menu(60, 60, 'mouse');
    menu(70, 70);
    // The finger's long press on the bar control, reported with and without a pointer type.
    menu(310, 610, 'touch');
    menu(311, 611);
    pointerOf('pointerup', 310, 610);

    expect(seen).toEqual(['mouse 60', 'none 70']);
  });

  it('keeps I and Escape working in Interact mode under a host modal', async () => {
    await interactWithHostModalOpenedLater();
    const hostTarget = hostDialog.appendChild(document.createElement('div'));

    key('i', hostTarget);
    await settle();
    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
    expect(layer().getAttribute('data-live-annotation-layer')).toBe('modal');
    key('Escape', hostTarget);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('capture', () => {
  it('hides the pass UI while capturing and keeps every mark when the capture fails', async () => {
    let finish: (value: boolean) => void = () => undefined;
    onCapture = mock(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await typeNote('Typed but not saved');

    press(t('liveAnnotation.bar.done'));
    await settle();
    expect(bar()).toBeNull();
    expect(pins()).toHaveLength(0);
    expect((onCapture.mock.calls[0] as [LiveMark[]])[0][0].note).toBe('Typed but not saved');

    finish(false);
    await settle();
    expect(bar()).not.toBeNull();
    expect(pins()).toHaveLength(1);
  });

  it('brings the pass back when the capture rejects', async () => {
    onCapture = mock(async () => {
      throw new Error('capture failed');
    });
    const error = console.error;
    console.error = () => undefined;
    try {
      await renderPass();
      await clickAt(10, 10, document.body, 40, 40);
      await saveNote();

      press(t('liveAnnotation.bar.done'));
      await settle();

      expect(bar()).not.toBeNull();
      expect(pins()).toHaveLength(1);
      press(t('liveAnnotation.bar.done'));
      await settle();
      expect(onCapture).toHaveBeenCalledTimes(2);
    } finally {
      console.error = error;
    }
  });

  it('keeps scrolling locked while the pass is being captured', async () => {
    let finish: (value: boolean) => void = () => undefined;
    onCapture = mock(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    await renderPass();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();

    press(t('liveAnnotation.bar.done'));
    await settle();
    expect(bar()).toBeNull();
    const wheel = new window.WheelEvent('wheel', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(key('PageDown').defaultPrevented).toBe(true);

    finish(true);
    await settle();
  });
});

describe('presses on the pass UI', () => {
  const PRESS_EVENTS = [
    'pointerdown',
    'mousedown',
    'touchstart',
    'pointerup',
    'mouseup',
    'touchend',
    'click',
  ] as const;
  let seen: string[];
  let removeHostListeners: () => void;

  beforeEach(() => {
    // The widget renders the pass in its shadow root, which a copy of a press never leaves.
    const shadowHost = document.body.appendChild(document.createElement('div'));
    shadowHost.setAttribute('data-bugpin-exclude', 'true');
    container = shadowHost
      .attachShadow({ mode: 'open' })
      .appendChild(document.createElement('div'));
    seen = [];
    const removers = PRESS_EVENTS.flatMap((type) =>
      [true, false].flatMap((capture) => {
        const listener = () => seen.push(type);
        document.addEventListener(type, listener, capture);
        // A window listener in the capture phase added before the pass would run first.
        if (!capture) window.addEventListener(type, listener);
        return () => {
          document.removeEventListener(type, listener, capture);
          window.removeEventListener(type, listener, capture);
        };
      })
    );
    removeHostListeners = () => removers.forEach((remove) => remove());
  });

  afterEach(() => removeHostListeners());

  function fire(target: Element, type: string, init: PointerEventInit = {}) {
    const options = { bubbles: true, cancelable: true, composed: true, ...init };
    const event = type.startsWith('touch')
      ? new window.TouchEvent(type, options)
      : type.startsWith('pointer')
        ? new window.PointerEvent(type, { pointerId: 1, isPrimary: true, button: 0, ...options })
        : new window.MouseEvent(type, { button: 0, detail: 1, ...options });
    target.dispatchEvent(event);
    return event;
  }

  /** A whole mouse or touch press on a control, as a browser sends it */
  function pressControl(target: Element) {
    PRESS_EVENTS.forEach((type) => fire(target, type));
  }

  async function addMark() {
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();
  }

  it('keeps every event of a press on a bar control from host listeners and still acts', async () => {
    await renderPass();
    // Host listeners added during the pass, in the window capture phase too, run after it.
    const lateWindowCapture = mock(() => undefined);
    PRESS_EVENTS.forEach((type) => window.addEventListener(type, lateWindowCapture, true));

    pressControl(button(t('liveAnnotation.bar.interact')));
    await settle();
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
    pressControl(button(t('liveAnnotation.bar.mark')));
    await settle();
    expect(button(t('liveAnnotation.bar.mark')).getAttribute('aria-pressed')).toBe('true');
    expect(seen).toEqual([]);
    expect(lateWindowCapture).not.toHaveBeenCalled();
    // Presses that place a mark are the layer's, which registers again on every mode switch.
    const clearHost = () => {
      seen.length = 0;
      lateWindowCapture.mockClear();
    };
    await addMark();
    clearHost();

    pressControl(button(t('liveAnnotation.bar.undo')));
    await settle();
    expect(pins()).toHaveLength(0);
    await addMark();
    clearHost();
    pressControl(button(t('liveAnnotation.bar.clear')));
    await settle();
    pressControl(button(t('liveAnnotation.bar.keepMarks')));
    await settle();
    expect(pins()).toHaveLength(1);
    pressControl(button(t('liveAnnotation.bar.done')));
    await settle();

    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
    expect(lateWindowCapture).not.toHaveBeenCalled();
    PRESS_EVENTS.forEach((type) => window.removeEventListener(type, lateWindowCapture, true));
  });

  it('keeps presses on the bar from the host in Interact mode too', async () => {
    await renderPass();
    await addMark();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    seen.length = 0;

    pressControl(button(t('liveAnnotation.bar.cancel')));
    await settle();
    expect(container.querySelector('[data-live-annotation-row="discard"]')).not.toBeNull();
    pressControl(button(t('liveAnnotation.bar.discard')));
    await settle();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });

  it('keeps the click of Enter or Space on a focused bar control from the host', async () => {
    await renderPass();
    fire(button(t('liveAnnotation.bar.interact')), 'click', { detail: 0 });
    await settle();
    expect(button(t('liveAnnotation.bar.interact')).getAttribute('aria-pressed')).toBe('true');
    expect(seen).toEqual([]);
  });

  it('keeps the cancel state of a press the pass UI cancels itself', async () => {
    await renderPass();
    const control = button(t('liveAnnotation.bar.interact'));
    control.addEventListener('pointerdown', (event) => event.preventDefault());

    expect(fire(control, 'pointerdown').defaultPrevented).toBe(true);
    expect(fire(control, 'mousedown').defaultPrevented).toBe(false);
  });

  it('drags the bar by its handle without the host seeing the press', async () => {
    await renderPass();
    const handle = container.querySelector('[data-live-annotation-bar-drag-handle]') as Element;
    const card = bar() as HTMLElement;

    fire(handle, 'pointerdown', { clientX: 10, clientY: 10 });
    fire(card, 'pointermove', { clientX: 110, clientY: 60 });
    await settle();
    expect(card.style.left).toBe('100px');
    expect(card.style.top).toBe('50px');

    fire(card, 'pointerup', { clientX: 110, clientY: 60 });
    fire(card, 'pointermove', { clientX: 300, clientY: 300 });
    await settle();
    expect(card.style.left).toBe('100px');
    expect(seen).toEqual([]);
  });

  it('keeps presses on pins and the note input from the host', async () => {
    await renderPass();
    await addMark();
    seen.length = 0;

    pressControl(pins()[0]);
    await settle();
    expect(noteInput()).not.toBeNull();
    pressControl(noteInput() as HTMLTextAreaElement);
    pressControl(button(t('liveAnnotation.note.save')));
    await settle();
    expect(noteInput()).toBeNull();
    expect(seen).toEqual([]);
  });

  it('leaves the release of a Box drag that ends over the bar to the drag', async () => {
    await renderPass();
    const card = bar() as HTMLElement;

    fire(document.body, 'pointerdown', { clientX: 300, clientY: 300 });
    fire(document.body, 'pointermove', { clientX: 400, clientY: 400 });
    fire(card, 'pointerup', { clientX: 400, clientY: 400 });
    await settle();

    expect(pins()).toHaveLength(1);
    expect(container.querySelector('[data-live-annotation-draft]')).toBeNull();
  });

  async function interact() {
    await renderPass();
    await addMark();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    seen.length = 0;
  }

  /** A press that goes down on `start` and is released over the page, as a slide off would be */
  function pressReleasedOnPage(start: Element, page: Element) {
    fire(start, 'pointerdown');
    fire(start, 'mousedown');
    fire(page, 'pointerup');
    fire(page, 'mouseup');
    // The click goes to the nearest common ancestor of the press and the release.
    fire(document.body, 'click');
  }

  it('keeps the release of a press on the pass UI from the host when it ends on the page', async () => {
    await interact();
    const hostButton = document.body.appendChild(document.createElement('button'));
    const handle = container.querySelector('[data-live-annotation-bar-drag-handle]') as Element;
    for (const start of [button(t('liveAnnotation.bar.undo')), handle]) {
      pressReleasedOnPage(start, hostButton);
    }
    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    pressReleasedOnPage(noteInput() as HTMLTextAreaElement, hostButton);
    await settle();
    expect(seen).toEqual([]);
    // Released off its control, Undo did not run.
    expect(pins()).toHaveLength(1);

    // The next press on the page is the host's again, and so is a keyboard click.
    pressControl(hostButton);
    expect(seen).toEqual(PRESS_EVENTS.flatMap((type) => [type, type, type]));
    seen.length = 0;
    pressReleasedOnPage(button(t('liveAnnotation.bar.undo')), hostButton);
    seen.length = 0;
    fire(hostButton, 'click', { detail: 0 });
    expect(seen).toEqual(['click', 'click', 'click']);
  });

  it('lets a keyboard click on the host through after a release with no click yet', async () => {
    await interact();
    const hostButton = document.body.appendChild(document.createElement('button'));
    const undo = button(t('liveAnnotation.bar.undo'));
    fire(undo, 'pointerdown');
    fire(hostButton, 'pointerup');
    fire(hostButton, 'click', { detail: 0 });
    expect(seen).toEqual(['click', 'click', 'click']);
    seen.length = 0;

    // A key after the release ends the press, so the click of the key reaches the host.
    fire(undo, 'pointerdown');
    fire(hostButton, 'pointerup');
    key('Enter', hostButton);
    fire(hostButton, 'click');
    expect(seen).toEqual(['click', 'click', 'click']);
  });

  it('leaves another finger on the page to the host during a press on the bar', async () => {
    await interact();
    const hostButton = document.body.appendChild(document.createElement('button'));
    const touch = { pointerType: 'touch' };
    fire(button(t('liveAnnotation.bar.undo')), 'pointerdown', touch);
    fire(hostButton, 'pointerdown', { ...touch, pointerId: 2, isPrimary: false });
    fire(hostButton, 'pointerup', { ...touch, pointerId: 2, isPrimary: false });
    // A separate mouse is not the finger's press either.
    fire(hostButton, 'mouseup');
    expect(seen).toEqual([
      'pointerdown',
      'pointerdown',
      'pointerdown',
      'pointerup',
      'pointerup',
      'pointerup',
      'mouseup',
      'mouseup',
      'mouseup',
    ]);
    seen.length = 0;
    fire(button(t('liveAnnotation.bar.undo')), 'pointerup', touch);
    expect(seen).toEqual([]);
  });

  it('lets host listeners see presses again after the pass ends', async () => {
    await renderPass();
    // The press on the bar is still down when the pass ends.
    fire(button(t('liveAnnotation.bar.interact')), 'pointerdown');
    render(null, container);
    await settle();
    const hostButton = document.body.appendChild(document.createElement('button'));
    const release = ['pointerup', 'mouseup', 'click'] as const;
    release.forEach((type) => fire(hostButton, type));
    expect(seen).toEqual(release.flatMap((type) => [type, type, type]));

    // A new pass starts without the old press. Interact mode leaves host presses to the host.
    await renderPass();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    seen.length = 0;
    release.forEach((type) => fire(hostButton, type));
    expect(seen).toEqual(release.flatMap((type) => [type, type, type]));
  });

  it('ends a press on the bar whose release never came at the next press of that pointer', async () => {
    await interact();
    const hostButton = document.body.appendChild(document.createElement('button'));
    // A right press opens the native context menu, which takes the release.
    fire(button(t('liveAnnotation.bar.undo')), 'pointerdown', { button: 2 });
    seen.length = 0;

    pressControl(hostButton);
    expect(seen).toEqual(PRESS_EVENTS.flatMap((type) => [type, type, type]));
  });

  it("ends a canceled press at once and takes only its own pointer's click", async () => {
    await interact();
    const hostButton = document.body.appendChild(document.createElement('button'));
    const undo = button(t('liveAnnotation.bar.undo'));
    fire(undo, 'pointerdown');
    fire(undo, 'pointercancel');
    fire(hostButton, 'click');
    // Released over the page, the press waits for its own click; another pointer's is the host's.
    fire(undo, 'pointerdown');
    fire(hostButton, 'pointerup');
    hostButton.dispatchEvent(
      new window.PointerEvent('click', {
        bubbles: true,
        composed: true,
        pointerId: 2,
        pointerType: 'mouse',
        detail: 1,
      })
    );
    expect(seen).toEqual(Array(6).fill('click'));
  });

  it('leaves presses on the host page to the host', async () => {
    await renderPass();
    press(t('liveAnnotation.bar.interact'));
    await settle();
    seen.length = 0;

    pressControl(document.body.appendChild(document.createElement('button')));
    expect(seen).toEqual(PRESS_EVENTS.flatMap((type) => [type, type, type]));
  });
});

describe('Enter for Done', () => {
  async function markedPass(oversized: { sizeMb: number; limitMb: number } | null = null) {
    render(
      <LiveAnnotationPass
        apiKey="proj_key"
        preferredAttributes={['data-testid']}
        initial={null}
        oversizedCapture={oversized}
        onCapture={onCapture as never}
        onCancel={onCancel as never}
        onDismissOversizedCapture={() => undefined}
      />,
      container
    );
    await settle();
    await clickAt(10, 10, document.body, 40, 40);
    await saveNote();
    await settle();
  }

  function enter(target: EventTarget = document.body, init: KeyboardEventInit = {}) {
    const event = new window.KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      composed: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  }

  it('shows the shortcut on Done', async () => {
    await renderPass();
    const tooltip = button(t('liveAnnotation.bar.done')).parentElement?.querySelector(
      '[role="tooltip"]'
    );
    expect(tooltip?.textContent).toBe(`${t('liveAnnotation.bar.done')} (Enter)`);
  });

  it('does not offer the shortcut on Done while the oversized message is open', async () => {
    await markedPass({ sizeMb: 12, limitMb: 10 });
    const tooltip = button(t('liveAnnotation.bar.done')).parentElement?.querySelector(
      '[role="tooltip"]'
    );
    expect(tooltip?.textContent).toBe(t('liveAnnotation.bar.done'));
  });

  it('runs Done in Mark and Interact mode and keeps the key from the host', async () => {
    await markedPass();
    const hostKeys = mock(() => undefined);
    document.addEventListener('keydown', hostKeys, true);

    const event = enter();
    await settle();
    expect(event.defaultPrevented).toBe(true);
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(hostKeys).not.toHaveBeenCalled();

    // The capture failed, so the pass is back.
    press(t('liveAnnotation.bar.interact'));
    await settle();
    enter(document.body.appendChild(document.createElement('button')));
    await settle();
    expect(onCapture).toHaveBeenCalledTimes(2);
    document.removeEventListener('keydown', hostKeys, true);
  });

  it('leaves Enter on a focused Done to the button, which runs Done once', async () => {
    await markedPass();
    const done = button(t('liveAnnotation.bar.done'));
    expect(enter(done).defaultPrevented).toBe(false);
    // The browser then clicks the focused button.
    done.dispatchEvent(
      new window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true })
    );
    await settle();
    expect(onCapture).toHaveBeenCalledTimes(1);
  });

  it('leaves Enter that confirms an IME candidate to the input method', async () => {
    await markedPass();
    expect(enter(document.body, { isComposing: true }).defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('does nothing without marks', async () => {
    await renderPass();
    expect(enter().defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('does nothing with a modifier key, a repeat or focus on a bar control', async () => {
    await markedPass();
    for (const modifier of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey', 'repeat']) {
      expect(enter(document.body, { [modifier]: true }).defaultPrevented).toBe(false);
    }
    // Enter on a focused control activates that control instead.
    expect(enter(button(t('liveAnnotation.bar.undo'))).defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('does nothing in a text entry element of the host or while a note is open', async () => {
    await markedPass();
    enter(document.body.appendChild(document.createElement('input')));
    enter(document.body.appendChild(document.createElement('textarea')));
    pins()[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(noteInput()).not.toBeNull();
    expect(enter().defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('does nothing while a Clear, Cancel or leave-page row is open', async () => {
    await markedPass();
    for (const control of ['clear', 'cancel'] as const) {
      press(t(`liveAnnotation.bar.${control}`));
      await settle();
      expect(enter().defaultPrevented).toBe(false);
      press(t('liveAnnotation.bar.keepMarks'));
      await settle();
    }

    press(t('liveAnnotation.bar.interact'));
    await settle();
    const link = document.body.appendChild(document.createElement('a'));
    link.href = '/cart';
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(container.querySelector('[data-live-annotation-row="leave"]')).not.toBeNull();
    expect(enter().defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('does nothing while the oversized message is open', async () => {
    await markedPass({ sizeMb: 12, limitMb: 10 });
    expect(enter().defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('does nothing while the pass is suspended', async () => {
    await markedPass();
    window.history.pushState({}, '', '/cart');
    await settle();
    expect(enter().defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('does nothing while the pass is being captured', async () => {
    onCapture = mock(() => new Promise<boolean>(() => undefined));
    await markedPass();
    enter();
    await settle();
    expect(enter().defaultPrevented).toBe(false);
    await settle();
    expect(onCapture).toHaveBeenCalledTimes(1);
  });
});
