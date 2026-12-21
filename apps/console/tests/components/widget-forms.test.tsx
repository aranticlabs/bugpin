import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithQuery as render } from '../utils';
import userEvent from '@testing-library/user-event';
import { RecordingSettingsForm } from '../../src/components/RecordingSettingsForm';
import { ScreenshotSettingsForm } from '../../src/components/ScreenshotSettingsForm';
import { WidgetDialogSettingsForm } from '../../src/components/WidgetDialogSettingsForm';
import {
  WidgetLauncherButtonSettingsForm,
  WidgetLauncherPreview,
} from '../../src/components/WidgetLauncherButtonSettingsForm';
import { defaultWidgetProfileConfig } from '@shared/widget-profiles';
const { launcher, capture, dialogColors } = defaultWidgetProfileConfig().reports;

vi.mock('../../src/components/ThemeColorPicker', () => ({
  ThemeColorPicker: ({
    onChange,
    disabled,
  }: {
    onChange: (value: Record<string, string>) => void;
    disabled?: boolean;
  }) => (
    <button
      type="button"
      onClick={() => onChange({ lightButtonColor: '#ff0000' })}
      disabled={disabled}
    >
      Pick Color
    </button>
  ),
}));

describe('ScreenshotSettingsForm', () => {
  it('leaves video and recording settings to the recording form', () => {
    render(<ScreenshotSettingsForm value={capture} onChange={vi.fn()} />);

    expect(screen.getByLabelText(/maximum screenshot size/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/maximum video upload size/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /enable screen recording/i })).toBeNull();
  });
});

describe('RecordingSettingsForm', () => {
  it('enables recording controls only when recording is enabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<RecordingSettingsForm value={capture} onChange={onChange} />);

    const controls = () => [
      screen.getByRole('combobox', { name: /video quality/i }),
      screen.getByLabelText(/maximum recording duration/i),
      screen.getByRole('switch', { name: /allow microphone recording/i }),
    ];
    controls().forEach((control) => expect(control).toBeDisabled());
    const guide = () => screen.getByRole('link', { name: /reverse proxy guide/i });
    expect(guide()).not.toHaveAttribute('tabindex');

    await user.click(screen.getByRole('switch', { name: /enable screen recording/i }));
    expect(onChange).toHaveBeenLastCalledWith({ ...capture, enableScreenRecording: true });

    rerender(
      <RecordingSettingsForm
        value={{ ...capture, enableScreenRecording: true, maxRecordingDurationSeconds: 180 }}
        onChange={onChange}
      />
    );
    controls().forEach((control) => expect(control).toBeEnabled());
    expect(screen.getByLabelText(/maximum recording duration/i)).toHaveAttribute('max', '600');
    expect(screen.getByRole('link', { name: /reverse proxy guide/i })).toBeInTheDocument();
  });

  it('warns only when a full recording would pass the upload limit', () => {
    const value = { ...capture, enableScreenRecording: true, maxRecordingDurationSeconds: 180 };
    const { rerender } = render(
      <RecordingSettingsForm
        maxVideoUploadSizeMb={50}
        value={{ ...value, recordingQuality: 'standard' }}
        onChange={vi.fn()}
      />
    );
    expect(screen.queryByText(/recordings stop early/i)).not.toBeInTheDocument();

    rerender(
      <RecordingSettingsForm
        maxVideoUploadSizeMb={50}
        value={{ ...value, recordingQuality: 'high' }}
        onChange={vi.fn()}
      />
    );
    expect(screen.getByText(/recordings stop early/i)).toHaveTextContent('about 90 MB');
  });
});

describe('WidgetDialogSettingsForm', () => {
  it('merges color changes into the profile value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <WidgetDialogSettingsForm
        value={{ ...dialogColors, lightButtonColor: '#123456' }}
        onChange={onChange}
      />
    );

    expect(screen.queryByRole('switch', { name: /use custom settings/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /pick color/i }));

    expect(onChange).toHaveBeenCalledWith({ ...dialogColors, lightButtonColor: '#ff0000' });
  });
});
describe('WidgetLauncherButtonSettingsForm', () => {
  it('offers no reset buttons on the instance defaults', () => {
    render(
      <WidgetLauncherButtonSettingsForm
        value={{ ...launcher, tooltipEnabled: true, enableHoverScaleEffect: true }}
        onChange={vi.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: /^reset/i })).not.toBeInTheDocument();
  });

  it('reports the language picked in a text editor for the preview', async () => {
    const user = userEvent.setup();
    const onPreviewLocaleChange = vi.fn();
    render(
      <WidgetLauncherButtonSettingsForm
        value={launcher}
        onChange={vi.fn()}

        onPreviewLocaleChange={onPreviewLocaleChange}
      />
    );

    expect(screen.queryByText(/live preview/i)).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('combobox', { name: 'Language' })[0]);
    await user.click(await screen.findByRole('option', { name: /deutsch/i }));
    expect(onPreviewLocaleChange).toHaveBeenCalledWith('de');
  });

  it('converts the edge distances and icon size when the unit switches to rem', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<WidgetLauncherButtonSettingsForm value={launcher} onChange={onChange} />);

    await user.click(screen.getByRole('combobox', { name: /size unit/i }));
    await user.click(await screen.findByRole('option', { name: 'rem' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...launcher,
      buttonSizeUnit: 'rem',
      buttonOffsetX: 1.25,
      buttonOffsetY: 1.25,
      buttonIconSize: 1.5,
    });
  });

  it('shows the built-in tooltip in the preview when no tooltip text is set', async () => {
    const user = userEvent.setup();
    render(
      <WidgetLauncherPreview value={{ ...launcher, tooltipEnabled: true, tooltipText: null }} />
    );

    await user.hover(screen.getByRole('button'));
    expect(screen.queryByTestId('launcher-preview-tooltip')).not.toBeInTheDocument();
    const tooltip = await screen.findByTestId('launcher-preview-tooltip', {}, { timeout: 1000 });
    expect(tooltip).toHaveTextContent('Found a bug?');
    expect(tooltip).toHaveClass('rounded-[4px]', 'text-xs', 'px-3', 'py-1.5', 'font-widget');
  });

  it('uses 0.05 rem distance steps and rounds cleanly on blur', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <WidgetLauncherButtonSettingsForm
        value={{ ...launcher, buttonSizeUnit: 'rem', buttonOffsetX: 0.17 }}
        onChange={onChange}
      />
    );
    const horizontal = screen.getByLabelText('Distance from Right');
    expect(horizontal).toHaveAttribute('step', '0.05');
    expect(screen.getByLabelText('Distance from Bottom')).toHaveAttribute('step', '0.05');
    fireEvent.blur(horizontal);
    expect(onChange).toHaveBeenLastCalledWith({
      ...launcher,
      buttonSizeUnit: 'rem',
      buttonOffsetX: 0.15,
    });

    onChange.mockClear();
    rerender(
      <WidgetLauncherButtonSettingsForm
        value={{ ...launcher, buttonSizeUnit: 'rem', buttonOffsetX: 0.15 }}
        onChange={onChange}
      />
    );
    fireEvent.blur(horizontal);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const)(
    'highlights only the changed margin at %s and restarts for repeated edits',
    (position) => {
      const value = { ...launcher, position };
      const preview = (buttonOffsetX: number, buttonOffsetY: number) => (
        <WidgetLauncherPreview value={{ ...value, buttonOffsetX, buttonOffsetY }} />
      );
      const { rerender } = render(preview(20, 20));
      expect(screen.queryByTestId('launcher-preview-margin-x')).not.toBeInTheDocument();
      expect(screen.queryByTestId('launcher-preview-margin-y')).not.toBeInTheDocument();

      const [vertical, horizontal] = position.split('-');
      rerender(preview(30, 20));
      const firstHighlight = screen.getByTestId('launcher-preview-margin-x');
      expect(firstHighlight).toHaveStyle({ [horizontal]: '0px', width: '30px' });
      expect(firstHighlight).toHaveTextContent('30 px');
      expect(firstHighlight).toHaveAttribute('aria-hidden', 'true');
      expect(firstHighlight).toHaveClass('inset-y-0');
      expect(firstHighlight.parentElement).toHaveClass('absolute', 'inset-0', 'overflow-hidden');
      expect(firstHighlight.parentElement?.parentElement).toBe(
        screen.getByRole('button').parentElement?.parentElement
      );
      expect(screen.queryByTestId('launcher-preview-margin-y')).not.toBeInTheDocument();

      rerender(preview(40, 20));
      expect(screen.getByTestId('launcher-preview-margin-x')).not.toBe(firstHighlight);
      const horizontalHighlight = screen.getByTestId('launcher-preview-margin-x');
      rerender(preview(40, 35));
      expect(screen.getByTestId('launcher-preview-margin-x')).toBe(horizontalHighlight);
      expect(screen.getByTestId('launcher-preview-margin-y')).toHaveClass('inset-x-0');
      expect(screen.getByTestId('launcher-preview-margin-y')).toHaveTextContent('35 px');
      expect(screen.getByTestId('launcher-preview-margin-y')).toHaveStyle({
        [vertical]: '0px',
        height: '35px',
      });
    }
  );

  it('uses rem distances, keeps zero visible, and matches the preview offset cap', () => {
    const preview = (buttonOffsetX: number, buttonOffsetY: number) => (
      <WidgetLauncherPreview
        value={{ ...launcher, buttonSizeUnit: 'rem', buttonOffsetX, buttonOffsetY }}
      />
    );
    const { rerender } = render(preview(1.25, 1.25));
    rerender(preview(2, 0));
    expect(screen.getByTestId('launcher-preview-margin-x')).toHaveStyle({ width: '32px' });
    expect(screen.getByTestId('launcher-preview-margin-y')).toHaveStyle({ height: '2px' });
    expect(screen.getByText('0 rem')).toHaveStyle({ bottom: '8px' });
    rerender(preview(12.5, 0));
    expect(screen.getByTestId('launcher-preview-margin-x')).toHaveStyle({
      right: '0px',
      width: '64px',
    });
    expect(screen.getByTestId('launcher-preview-margin-x')).toHaveTextContent('12.5 rem');
  });

  it('does not highlight equivalent unit conversions or unrelated preview changes', () => {
    const { rerender } = render(<WidgetLauncherPreview value={launcher} />);
    rerender(
      <WidgetLauncherPreview
        value={{ ...launcher, buttonSizeUnit: 'rem', buttonOffsetX: 1.25, buttonOffsetY: 1.25 }}

        mode="dark"
      />
    );
    expect(screen.queryByTestId('launcher-preview-margin-x')).not.toBeInTheDocument();
    expect(screen.queryByTestId('launcher-preview-margin-y')).not.toBeInTheDocument();
  });

  it('keeps the same launcher mounted when moving between opposite corners', () => {
    const { rerender } = render(
      <WidgetLauncherPreview value={{ ...launcher, position: 'bottom-right' }} />
    );
    const button = screen.getByRole('button');
    const wrapper = button.parentElement;
    expect(wrapper).toHaveStyle({ top: 'calc(100% - 20px)', left: 'calc(100% - 20px)' });
    expect(wrapper).toHaveClass('-translate-x-full', '-translate-y-full');

    rerender(<WidgetLauncherPreview value={{ ...launcher, position: 'top-left' }} />);
    expect(screen.getByRole('button')).toBe(button);
    expect(button.parentElement).toBe(wrapper);
    expect(wrapper).toHaveStyle({ top: '20px', left: '20px' });
    expect(wrapper).not.toHaveClass('-translate-x-full');
    expect(wrapper).not.toHaveClass('-translate-y-full');
    expect(wrapper).toHaveClass('motion-reduce:transition-none');
  });

  it('clamps the icon size to the unit range on blur, not while typing', () => {
    const onChange = vi.fn();
    render(
      <WidgetLauncherButtonSettingsForm
        value={{ ...launcher, buttonSizeUnit: 'rem', buttonIconSize: 5 }}
        onChange={onChange}
      />
    );

    const input = screen.getByLabelText(/icon size/i);
    fireEvent.change(input, { target: { value: '0.5' } });
    expect(onChange).toHaveBeenLastCalledWith({
      ...launcher,
      buttonSizeUnit: 'rem',
      buttonIconSize: 0.5,
    });

    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({
      ...launcher,
      buttonSizeUnit: 'rem',
      buttonIconSize: 2,
    });
  });
});
