import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  renderWithQueryAndRouter,
  screen,
  userEvent,
  waitFor,
  within,
} from '../../utils';
import { Capture } from '../../../src/pages/widget/Capture';
import { mockSettingsServer } from './settingsServer';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

afterEach(() => {
  vi.clearAllMocks();
});

const attributeError = () => document.getElementById('live-annotation-selector-attribute-error');

describe('Capture settings', () => {
  it('saves screenshot and recording edits separately, each with only its own fields', async () => {
    const user = userEvent.setup();
    const settingsServer = mockSettingsServer({ screenshot: { enableScreenRecording: true } });
    renderWithQueryAndRouter(<Capture />);

    fireEvent.change(await screen.findByLabelText(/maximum screenshot size/i), {
      target: { value: '20' },
    });
    await user.click(screen.getByRole('tab', { name: 'Recording' }));
    fireEvent.change(screen.getByLabelText(/maximum recording duration/i), {
      target: { value: '300' },
    });
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(settingsServer.puts).toHaveLength(2));
    expect(settingsServer.puts).toEqual(
      expect.arrayContaining([
        { screenshot: { maxScreenshotSize: 20 } },
        { screenshot: { maxRecordingDurationSeconds: 300 } },
      ])
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
    );
  });

  it('waits for the save bar before saving the recording switch alongside screenshot edits', async () => {
    const user = userEvent.setup();
    const settingsServer = mockSettingsServer();
    renderWithQueryAndRouter(<Capture />);

    const screenshotSize = await screen.findByLabelText(/maximum screenshot size/i);
    fireEvent.change(screenshotSize, { target: { value: '20' } });
    await user.click(screen.getByRole('tab', { name: 'Recording' }));
    await user.click(screen.getByRole('switch', { name: /enable screen recording/i }));

    expect(settingsServer.puts).toHaveLength(0);
    expect(screen.getByRole('switch', { name: /enable screen recording/i })).toBeChecked();
    expect(screenshotSize).toHaveValue(20);

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(settingsServer.puts).toHaveLength(2));
    expect(settingsServer.puts).toEqual([
      { screenshot: { maxScreenshotSize: 20 } },
      { screenshot: { enableScreenRecording: true } },
    ]);
  });

  it('saves the Live annotation switch and selector attributes from their own tab', async () => {
    const user = userEvent.setup();
    const settingsServer = mockSettingsServer();
    renderWithQueryAndRouter(<Capture />);

    await user.click(await screen.findByRole('tab', { name: 'Live annotation' }));
    const toggle = screen.getByRole('switch', { name: 'Live annotation' });
    expect(toggle).toBeChecked();
    expect(
      screen.getByText(
        'Let reporters mark elements and areas on the live page. Always uses DOM capture.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Canvas, video, and cross-origin iframe content may render blank in marked screenshots.'
      )
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Preferred selector attributes' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['data-testid', 'data-cy', 'data-test', 'data-qa']);

    await user.click(screen.getByRole('button', { name: 'Remove data-cy' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Preferred selector attributes' }),
      'Data-Automation{Enter}'
    );
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(settingsServer.puts).toHaveLength(1));
    expect(settingsServer.puts[0]).toEqual({
      screenshot: {
        enableLiveAnnotation: false,
        liveAnnotationSelectorAttributes: [
          'data-testid',
          'data-test',
          'data-qa',
          'data-automation',
        ],
      },
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
    );
    expect(screen.getByRole('switch', { name: 'Live annotation' })).not.toBeChecked();
    expect(
      within(screen.getByRole('list', { name: 'Preferred selector attributes' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['data-testid', 'data-test', 'data-qa', 'data-automation']);
  });

  it('refuses attribute names that are not data-* names, duplicates, and an eleventh entry', async () => {
    const user = userEvent.setup();
    const settingsServer = mockSettingsServer({
      screenshot: {
        liveAnnotationSelectorAttributes: Array.from({ length: 9 }, (_, i) => `data-a${i}`),
      },
    });
    renderWithQueryAndRouter(<Capture />);
    await user.click(await screen.findByRole('tab', { name: 'Live annotation' }));
    const input = screen.getByRole('textbox', { name: 'Preferred selector attributes' });

    await user.type(input, 'aria-label{Enter}');
    expect(attributeError()).toHaveTextContent('Enter a data-* attribute name');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveValue('aria-label');

    await user.clear(input);
    expect(attributeError()).toBeNull();
    await user.type(input, 'data-a1{Enter}');
    expect(attributeError()).toHaveTextContent('data-a1 is already in the list.');

    await user.clear(input);
    await user.type(input, 'data-tenth');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(attributeError()).toBeNull();
    expect(
      within(screen.getByRole('list', { name: 'Preferred selector attributes' })).getAllByRole(
        'listitem'
      )
    ).toHaveLength(10);

    await user.type(input, 'data-eleventh{Enter}');
    expect(attributeError()).toHaveTextContent('You can add up to 10 attributes.');
    expect(
      within(screen.getByRole('list', { name: 'Preferred selector attributes' })).getAllByRole(
        'listitem'
      )
    ).toHaveLength(10);

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(settingsServer.puts).toHaveLength(1));
    expect(settingsServer.puts[0]).toEqual({
      screenshot: {
        liveAnnotationSelectorAttributes: [
          ...Array.from({ length: 9 }, (_, i) => `data-a${i}`),
          'data-tenth',
        ],
      },
    });
  });
});
