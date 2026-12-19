import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createRef, render, type ComponentProps } from 'preact';
import { act } from 'preact/test-utils';
import { LAUNCHER_TOOLTIP_DELAY_MS } from '@shared/tooltip-position.js';
import { WidgetLauncherButton } from '../../src/components/WidgetLauncherButton';
import { setLocale } from '../../src/i18n';
import { installDom } from '../helpers/dom';

const restore = installDom();
const { defaultConfig } = await import('../../src/config');
restore();

type Props = ComponentProps<typeof WidgetLauncherButton>;
const launcherRef = createRef<HTMLButtonElement>();
let restoreDom: () => void;
let shadow: ShadowRoot;
let container: HTMLDivElement;
let selected: string[];

beforeEach(() => {
  restoreDom = installDom();
  shadow = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
  container = shadow.appendChild(document.createElement('div'));
  selected = [];
});

afterEach(() => {
  render(null, container);
  setLocale('en');
  restoreDom();
});

function mount(props: Partial<Props> = {}) {
  act(() =>
    render(
      <WidgetLauncherButton
        {...defaultConfig}
        theme="light"
        launcherRef={launcherRef}
        enableQuickActions
        onClick={() => selected.push('Report')}
        onScreenshot={() => selected.push('Screenshot')}
        onLiveAnnotation={() => selected.push('Live annotation')}
        onRecording={() => selected.push('Recording')}
        {...props}
      />,
      container
    )
  );
  return launcherRef.current!;
}

const menu = () => container.querySelector<HTMLElement>('[role="menu"]');
const items = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));

function key(value: string) {
  const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
  act(() => {
    shadow.activeElement!.dispatchEvent(event);
  });
  return event;
}

describe('launcher quick actions', () => {
  for (let mask = 0; mask < 8; mask++) {
    it(`offers only available actions, in order (mask ${mask})`, () => {
      const expected = ['Report', 'Screenshot', 'Live annotation', 'Recording'].filter(
        (_, index) => !index || mask & (1 << (index - 1))
      );
      const trigger = mount({
        onScreenshot: mask & 1 ? () => selected.push('Screenshot') : undefined,
        onLiveAnnotation: mask & 2 ? () => selected.push('Live annotation') : undefined,
        onRecording: mask & 4 ? () => selected.push('Recording') : undefined,
      });
      if (!mask) {
        expect(trigger.hasAttribute('aria-haspopup')).toBe(false);
        expect(trigger.hasAttribute('aria-expanded')).toBe(false);
        trigger.click();
        expect(selected).toEqual(['Report']);
        return;
      }
      expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
      for (const [index, label] of expected.entries()) {
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
        act(() => trigger.click());
        expect(trigger.getAttribute('aria-expanded')).toBe('true');
        expect(trigger.getAttribute('aria-label')).toBe('Close menu');
        expect(trigger.getAttribute('aria-controls')).toBe(menu()!.id);
        expect(items().map((item) => item.textContent)).toEqual(expected);
        act(() => items()[index].click());
        expect(menu()).toBeNull();
        expect(selected[index]).toBe(label);
      }
      expect(selected).toEqual(expected);
    });
  }

  it('clears an open menu when the launcher becomes unavailable and retains direct Report', () => {
    const trigger = mount();
    act(() => trigger.click());
    expect(menu()).not.toBeNull();
    mount({ enableQuickActions: false });
    expect(menu()).toBeNull();
    expect(trigger.hasAttribute('aria-haspopup')).toBe(false);
    expect(trigger.hasAttribute('aria-controls')).toBe(false);
    trigger.click();
    expect(selected).toEqual(['Report']);
    mount();
    expect(menu()).toBeNull();
  });

  it('wraps and jumps over omitted actions, restores focus on Escape and lets Tab through', async () => {
    const trigger = mount({ onLiveAnnotation: undefined });
    trigger.focus();
    expect(key('ArrowUp').defaultPrevented).toBe(true);
    const [report, screenshot, recording] = items();
    expect(shadow.activeElement).toBe(recording);
    key('ArrowDown');
    expect(shadow.activeElement).toBe(report);
    key('ArrowUp');
    expect(shadow.activeElement).toBe(recording);
    key('Home');
    expect(shadow.activeElement).toBe(report);
    key('ArrowDown');
    expect(shadow.activeElement).toBe(screenshot);
    key('End');
    expect(shadow.activeElement).toBe(recording);
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
    expect(shadow.activeElement).toBe(trigger);
    key('ArrowDown');
    expect(shadow.activeElement).toBe(items()[0]);
    expect(key('Tab').defaultPrevented).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(menu()).toBeNull();
    expect(shadow.activeElement).not.toBe(trigger);
    expect(selected).toEqual([]);
  });

  it('distinguishes inside presses from other controls in the same shadow root and on the page', () => {
    const trigger = mount();
    const press = (target: Element) =>
      act(() => {
        target.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
      });
    for (const parent of [shadow, document.body]) {
      const outside = parent.appendChild(document.createElement('button'));
      act(() => trigger.click());
      press(items()[1].querySelector('svg')!);
      expect(menu()).not.toBeNull();
      press(trigger);
      expect(menu()).not.toBeNull();
      outside.focus();
      press(outside);
      expect(menu()).toBeNull();
      expect(parent === shadow ? shadow.activeElement : document.activeElement).toBe(outside);
    }
    expect(selected).toEqual([]);
  });

  it('keeps the text, theme and badge while replacing the icon and hiding the hover tooltip', async () => {
    const trigger = mount({
      theme: 'dark',
      buttonShape: 'rectangle',
      hasPendingRecording: true,
      buttonText: { project: { en: 'Feedback' }, global: null, builtin: null },
      tooltipEnabled: true,
    });
    act(() => {
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
    });
    await new Promise((resolve) => setTimeout(resolve, LAUNCHER_TOOLTIP_DELAY_MS + 30));
    expect(menu()).toBeNull();
    expect(container.textContent).toContain('Found a bug?');
    expect(trigger.classList.contains('hover:scale-110')).toBe(true);
    const original = trigger.querySelector('svg')!.outerHTML;
    act(() => trigger.click());
    expect(trigger.querySelector('svg')!.outerHTML).not.toBe(original);
    expect(trigger.getAttribute('aria-label')).toBe('Feedback');
    expect(trigger.textContent).toBe('Feedback');
    expect(trigger.querySelector('[data-testid="bugpin-pending-recording"]')).not.toBeNull();
    expect(trigger.classList.contains('hover:scale-110')).toBe(false);
    expect(container.textContent).not.toContain('Found a bug?');
    expect(menu()!.parentElement!.style.getPropertyValue('--launcher-bg-hover')).toBe(
      defaultConfig.darkButtonHoverColor
    );
    act(() => setLocale('de'));
    expect(menu()!.getAttribute('aria-label')).toBe('Schnellaktionen');
    expect(items().map((item) => item.textContent)).toEqual([
      'Melden',
      'Screenshot',
      'Live-Markierung',
      'Aufnahme',
    ]);
    expect(shadow.activeElement).toBe(items()[0]);
    act(() => trigger.click());
    expect(menu()).toBeNull();
    expect(trigger.querySelector('svg')!.outerHTML).toBe(original);
    expect(trigger.getAttribute('aria-label')).toBe('Feedback');
    expect(trigger.querySelector('[data-testid="bugpin-pending-recording"]')).not.toBeNull();
    expect(selected).toEqual([]);
  });
});
