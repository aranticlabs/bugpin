import { describe, expect, it, vi } from 'vitest';
import { renderWithQueryAndRouter, screen, userEvent, waitFor } from '../../utils';
import { mockSettingsServer } from '../settings/settingsServer';
import { Button } from '../../../src/pages/widget/Button';
import { WidgetLauncherPreview } from '../../../src/components/WidgetLauncherButtonSettingsForm';
import { resolveLauncherSettings } from '../../../src/components/widget/launcher/resolveLauncherSettings';

const launcher = {
  ...resolveLauncherSettings({}, undefined),
  buttonIcon: 'bug',
  buttonText: null,
  tooltipText: null,
  theme: 'dark',
  darkButtonColor: '#223344',
};

const capture = { enableLiveAnnotation: true, enableScreenRecording: true };

function rows() {
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
}

describe('Quick Actions', () => {
  it('previews unsaved global settings on both tabs and saves only the switch', async () => {
    const user = userEvent.setup();
    const { puts } = mockSettingsServer({
      widgetLauncherButton: launcher,
      screenshot: { enableLiveAnnotation: false, enableScreenRecording: true },
    });
    renderWithQueryAndRouter(<Button />);
    const toggle = await screen.findByRole('switch', { name: 'Quick Actions' });
    expect(toggle).not.toBeChecked();
    const trigger = () => screen.getByRole('button', { name: 'Report Bug' });
    expect(trigger()).not.toHaveAttribute('aria-haspopup');
    await user.click(toggle);
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(trigger());
    expect(rows()).toEqual(['Report', 'Screenshot', 'Recording']);
    expect(screen.getByRole('menu').parentElement).toHaveStyle({ '--launcher-bg': '#223344' });
    await user.click(screen.getByRole('tab', { name: 'Colors' }));
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Light' }));
    await user.click(trigger());
    expect(screen.getByRole('menu').parentElement).toHaveStyle({
      '--launcher-bg': launcher.lightButtonColor,
    });
    await user.click(screen.getByRole('menuitem', { name: 'Recording' }));
    expect(puts).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(puts).toEqual([{ widgetLauncherButton: { enableQuickActions: true } }])
    );
    await user.click(screen.getByRole('tab', { name: 'General' }));
    await user.click(screen.getByRole('button', { name: 'Reset to Default' }));
    expect(toggle).not.toBeChecked();
    expect(puts).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(toggle).toBeChecked();
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens at either end, navigates, dismisses and leaves Tab focus alone', async () => {
    const user = userEvent.setup();
    renderWithQueryAndRouter(
      <>
        <WidgetLauncherPreview
          value={{ enableQuickActions: true }}
          globalSettings={undefined}
          capture={capture}
        />
        <button type="button">Outside</button>
      </>
    );
    const trigger = screen.getByRole('button', { name: 'Report Bug' });
    trigger.focus();
    await user.keyboard('{ArrowUp}');
    const menu = screen.getByRole('menu', { name: 'Quick actions' });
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
            value={{ enableQuickActions: true, tooltipEnabled: true }}
            globalSettings={undefined}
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
            position,
            buttonShape: 'rectangle',
            buttonText: { en: 'Help', de: 'Hilfe' },
            enableQuickActions: true,
            buttonOffsetX: 2,
            buttonOffsetY: 1.5,
            buttonSizeUnit: 'rem',
            buttonIconSize: 1.5,
          }}
          globalSettings={undefined}
          locale="de"
          capture={capture}
        />
      );
      const trigger = screen.getByRole('button', { name: 'Hilfe' });
      await user.click(trigger);
      expect(trigger).toHaveTextContent('Hilfe');
      expect(trigger).toHaveAccessibleName('Hilfe');
      expect(trigger).toHaveClass('rounded-[8px]');
      const menu = screen.getByRole('menu', { name: 'Schnellaktionen' });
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
});

it('lists the public forms in the launcher settings and its Quick Actions preview', async () => {
  const { defaultCategorySettings } = await import('@shared/categories');
  const categories = defaultCategorySettings();
  categories.categories[3].public = true;
  const user = userEvent.setup();
  mockSettingsServer({
    categories,
    widgetLauncherButton: { ...launcher, enableQuickActions: true },
  });
  renderWithQueryAndRouter(<Button />);
  expect(await screen.findByRole('link', { name: 'Configure Feedback & Ratings' })).toHaveAttribute(
    'href',
    '/settings/widget-defaults/feedback-ratings'
  );
  await user.click(screen.getByRole('button', { name: 'Report a bug or give feedback' }));
  expect(rows()).toEqual(['Bug Report', 'Product Rating', 'Screenshot', 'Live annotation']);
});
