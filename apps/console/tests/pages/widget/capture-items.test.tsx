import { describe, expect, it, vi } from 'vitest';
import { renderWithQueryAndRouter, screen, userEvent, waitFor, within } from '../../utils';
import { WidgetLauncherPreview } from '../../../src/components/WidgetLauncherButtonSettingsForm';

import { defaultWidgetProfileConfig } from '@shared/widget-profiles';
const { launcher } = defaultWidgetProfileConfig().reports;
const capture = { enableLiveAnnotation: true, enableScreenRecording: true };

function rows() {
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
}

describe('Capture items', () => {
  it('opens at either end, navigates, dismisses and leaves Tab focus alone', async () => {
    const user = userEvent.setup();
    renderWithQueryAndRouter(
      <>
        <WidgetLauncherPreview
          value={{ ...launcher, showCaptureItems: true }}

          capture={capture}
        />
        <button type="button">Outside</button>
      </>
    );
    const trigger = screen.getByRole('button', { name: 'Report Bug' });
    trigger.focus();
    await user.keyboard('{ArrowUp}');
    const menu = screen.getByRole('menu', { name: 'How can we help?' });
    expect(trigger).toHaveAttribute('aria-controls', menu.id);
    expect(trigger).toHaveAccessibleName('Close menu');
    expect(rows()).toEqual(['Report', 'Screenshot', 'Live annotation', 'Recording']);
    const [report, screenshot, , recording] = screen.getAllByRole('menuitem');
    expect(recording).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(report).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(recording).toHaveFocus();
    await user.keyboard('{Home}{ArrowDown}');
    expect(screenshot).toHaveFocus();
    await user.keyboard('{End}');
    expect(recording).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('menu')).toBeNull();
    for (const key of ['{Enter}', ' ', '{ArrowDown}']) {
      await user.keyboard(key);
      expect(report).toHaveFocus();
      await user.keyboard(key === ' ' ? ' ' : '{Enter}');
      expect(trigger).toHaveFocus();
      expect(screen.queryByRole('menu')).toBeNull();
    }
    await user.click(trigger);
    expect(report).toHaveFocus();
    trigger.focus();
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('menu')).toBeNull();

    const outside = screen.getByRole('button', { name: 'Outside' });
    await user.click(trigger);
    await user.tab();
    expect(outside).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(trigger).not.toHaveAttribute('aria-controls');
    await user.click(trigger);
    await user.tab({ shift: true });
    expect(trigger).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await user.click(trigger);
    await user.click(outside);
    expect(outside).toHaveFocus();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('supports taps and hover and never starts a capture or submits the surrounding form', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    const getDisplayMedia = vi.fn();
    const getUserMedia = vi.fn();
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia, getUserMedia },
    });
    try {
      renderWithQueryAndRouter(
        <form onSubmit={submit}>
          <WidgetLauncherPreview
            value={{ ...launcher, showCaptureItems: true, tooltipEnabled: true }}

            capture={capture}
          />
        </form>
      );
      const trigger = screen.getByRole('button');
      await user.hover(trigger);
      expect(await screen.findByTestId('launcher-preview-tooltip')).toHaveTextContent(
        'Found a bug?'
      );
      await user.click(trigger);
      expect(screen.queryByTestId('launcher-preview-tooltip')).toBeNull();
      await user.click(trigger);
      expect(screen.queryByRole('menu')).toBeNull();
      for (const name of ['Screenshot', 'Live annotation', 'Recording', 'Report']) {
        await user.pointer({ keys: '[TouchA]', target: trigger });
        await user.click(screen.getByRole('menuitem', { name }));
        expect(trigger).toHaveFocus();
        expect(screen.queryByRole('menu')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
      }
      expect(getDisplayMedia).not.toHaveBeenCalled();
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaDevices', original);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  it.each(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const)(
    'fits the localized panel beside the launcher at %s',
    async (position) => {
      const user = userEvent.setup();
      renderWithQueryAndRouter(
        <WidgetLauncherPreview
          value={{
            ...launcher,
            position,
            buttonShape: 'rectangle',
            buttonText: { en: 'Help', de: 'Hilfe' },
            showCaptureItems: true,
            buttonOffsetX: 2,
            buttonOffsetY: 1.5,
            buttonSizeUnit: 'rem',
            buttonIconSize: 1.5,
          }}

          locale="de"
          capture={capture}
        />
      );
      const trigger = screen.getByRole('button', { name: 'Hilfe' });
      await user.click(trigger);
      expect(trigger).toHaveTextContent('Hilfe');
      expect(trigger).toHaveAccessibleName('Hilfe');
      expect(trigger).toHaveClass('rounded-[8px]');
      const menu = screen.getByRole('menu', { name: 'Wie können wir helfen?' });
      expect(rows()).toEqual(['Melden', 'Screenshot', 'Live-Markierung', 'Aufnahme']);
      const [vertical, horizontal] = position.split('-');
      expect(menu).toHaveStyle({ transformOrigin: `${vertical} ${horizontal}` });
      expect(menu.parentElement).toHaveClass(
        vertical === 'top' ? 'flex-col' : 'flex-col-reverse',
        horizontal === 'left' ? 'items-start' : 'items-end'
      );
      expect(menu.parentElement).toHaveStyle({
        [`padding-${horizontal}`]: '32px',
        [`padding-${vertical}`]: '24px',
      });
    }
  );

  it('opens the menu in a drawer on the launcher side and returns focus when closed', async () => {
    const user = userEvent.setup();
    renderWithQueryAndRouter(
      <WidgetLauncherPreview
        value={{
          ...launcher,
          position: 'bottom-left',
          formDisplay: 'drawer',
          showCaptureItems: true,
        }}
        capture={capture}
      />
    );
    const trigger = screen.getByRole('button', { name: 'Report Bug' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(trigger);
    const drawer = screen.getByRole('dialog', { name: 'How can we help?' });
    expect(drawer).toHaveClass('border-r');
    expect(screen.getByRole('menu', { name: 'How can we help?' })).toBeInTheDocument();
    expect(rows()[0]).toBe('Report');
    expect(screen.getAllByRole('menuitem')[0]).toHaveFocus();
    await user.click(within(drawer).getByRole('button', { name: 'Close menu' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
  });
});
