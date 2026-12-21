import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, renderWithQueryAndRouter, screen, userEvent, waitFor } from '../../utils';
import { Storage } from '../../../src/pages/settings/Storage';
import { server } from '../../mocks/server';
import { http, HttpResponse } from 'msw';
import { api } from '../../../src/api/client';
import { toast } from 'sonner';
import { mockSettingsServer } from './settingsServer';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const licenseApiMocks = vi.hoisted(() => ({
  getFeatures: vi.fn(),
}));

vi.mock('../../../src/api/license', () => ({
  licenseApi: licenseApiMocks,
}));

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  listeners: Record<string, (event: MessageEvent) => void> = {};
  onerror: ((this: EventSource, ev: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners[type] = listener as (event: MessageEvent) => void;
  }

  close() {}

  emit(type: string, data: unknown) {
    const handler = this.listeners[type];
    if (handler) {
      handler({ data: JSON.stringify(data) } as MessageEvent);
    }
  }
}

describe('Storage', () => {
  const originalEventSource = global.EventSource;

  beforeEach(() => {
    localStorage.clear();
    MockEventSource.instances = [];
    global.EventSource = MockEventSource as unknown as typeof EventSource;

    licenseApiMocks.getFeatures.mockResolvedValue({
      features: {
        'custom-branding': true,
        's3-storage': true,
        webhooks: true,
        'api-access': true,
        'custom-templates': true,
        'white-label': true,
      },
    });

    server.use(
      http.get('/api/v2/settings', () => {
        return HttpResponse.json({
          success: true,
          settings: {
            s3Enabled: true,
            s3Config: {
              bucket: 'bugpin-bucket',
              region: 'us-east-1',
              accessKeyId: 'AKIA123',
              secretAccessKeySet: true,
              endpoint: '',
            },
          },
        });
      }),
      http.get('/api/v2/storage/stats', () => {
        return HttpResponse.json({
          success: true,
          stats: {
            totalFiles: 10,
            localFiles: 5,
            s3Files: 5,
            totalSizeBytes: 1024 * 1024 * 12,
          },
        });
      }),
      http.post('/api/v2/storage/s3/test', () => {
        return HttpResponse.json({ success: true });
      }),
      http.post('/api/v2/storage/migrate', () => {
        return HttpResponse.json({ success: true });
      }),
      http.post('/api/v2/storage/migrate/cancel', () => {
        return HttpResponse.json({ success: true });
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    global.EventSource = originalEventSource;
  });

  it('saves only edited upload limits in CE and keeps S3 configuration gated', async () => {
    licenseApiMocks.getFeatures.mockResolvedValue({ features: { 's3-storage': false } });
    const settings = mockSettingsServer({
      uploadLimits: {
        maxImageUploadSizeMb: 14,
        maxVideoUploadSizeMb: 80,
        maxVideoUploadMbPerDay: 500,
      },
    });
    const user = userEvent.setup();
    renderWithQueryAndRouter(<Storage />);
    const image = await screen.findByLabelText('Maximum image size (MB)');
    const video = screen.getByLabelText('Maximum video size (MB)');
    const quota = screen.getByLabelText('Daily video upload quota (MB)');
    expect(image).toHaveValue(14);
    expect(video).toHaveValue(80);
    expect(quota).toHaveValue(500);
    expect(screen.queryByLabelText('Enable S3 Storage')).not.toBeInTheDocument();
    fireEvent.change(image, { target: { value: '50' } });
    fireEvent.change(quota, { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(settings.puts).toEqual([
        { uploadLimits: { maxImageUploadSizeMb: 50, maxVideoUploadMbPerDay: 0 } },
      ])
    );
    expect(video).toHaveValue(80);
    expect(quota).toHaveValue(0);
  });

  it('rejects empty, fractional and out-of-range upload limits and allows the boundaries', async () => {
    const settings = mockSettingsServer();
    const user = userEvent.setup();
    renderWithQueryAndRouter(<Storage />);
    for (const [label, min, max] of [
      ['Maximum image size (MB)', 1, 50],
      ['Maximum video size (MB)', 1, 100],
      ['Daily video upload quota (MB)', 0, 1048576],
    ] as const) {
      const field = await screen.findByLabelText(label);
      for (const invalid of ['', min - 1, 1.5, max + 1]) {
        fireEvent.change(field, { target: { value: String(invalid) } });
        expect(field).toHaveAttribute('aria-invalid', 'true');
      }
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(settings.puts).toHaveLength(0);
      for (const valid of [min, max]) {
        fireEvent.change(field, { target: { value: String(valid) } });
        expect(field).toHaveAttribute('aria-invalid', 'false');
      }
    }
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(settings.puts).toEqual([
        {
          uploadLimits: {
            maxImageUploadSizeMb: 50,
            maxVideoUploadSizeMb: 100,
            maxVideoUploadMbPerDay: 1048576,
          },
        },
      ])
    );
  });

  it('tests connection and shows storage stats', async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(api, 'post');

    renderWithQueryAndRouter(<Storage />);

    expect(await screen.findByText('Storage Settings')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Storage Migration')).toBeInTheDocument();
    });

    const testButton = screen.getByRole('button', { name: /test connection/i });
    await user.click(testButton);

    await waitFor(() => {
      const called = postSpy.mock.calls.some((call) => call[0] === '/storage/s3/test');
      expect(called).toBe(true);
      expect(toast.success).toHaveBeenCalled();
    });

    expect(screen.getByText('Local Files')).toBeInTheDocument();
    expect(screen.getByText('S3 Files')).toBeInTheDocument();
  });

  it('starts migration, tracks progress, and allows cancel', async () => {
    const user = userEvent.setup();
    renderWithQueryAndRouter(<Storage />);

    await screen.findByText('Storage Migration');

    const deleteLocalSwitch = screen.getByRole('switch', {
      name: /delete local files after upload/i,
    });
    await user.click(deleteLocalSwitch);

    expect(screen.getByText(/local files will be permanently deleted/i)).toBeInTheDocument();

    const startButton = screen.getByRole('button', { name: /start migration/i });
    await user.click(startButton);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Migration started');
    });

    const eventSource = MockEventSource.instances[0];
    expect(eventSource.url).toBe('/api/v2/storage/migration/stream');
    eventSource.emit('progress', {
      status: 'running',
      totalFiles: 10,
      processedFiles: 3,
      successCount: 3,
      failureCount: 0,
      errors: [],
    });

    await waitFor(() => {
      expect(screen.getByText(/migrating files/i)).toBeInTheDocument();
    });

    const cancelButton = screen.getByRole('button', { name: /cancel migration/i });
    await user.click(cancelButton);

    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith('Migration cancelled');
    });
  });
  it.each([
    { status: 'completed', remaining: 0 },
    { status: 'failed', remaining: 2 },
    { status: 'paused', remaining: 3 },
  ])('refreshes file counts after migration becomes $status', async ({ status, remaining }) => {
    let localFiles = 5;
    server.use(
      http.get('/api/v2/storage/stats', () =>
        HttpResponse.json({
          success: true,
          stats: { totalFiles: 5, localFiles, s3Files: 5 - localFiles, totalSizeBytes: 1024 },
        })
      )
    );
    renderWithQueryAndRouter(<Storage />);
    await screen.findByRole('button', { name: 'Start Migration (5 files)' });
    localFiles = remaining;
    MockEventSource.instances[0].emit('progress', {
      status,
      totalFiles: 5,
      processedFiles: 5 - remaining,
      successCount: 5 - remaining,
      failureCount: status === 'failed' ? 1 : 0,
      errors: [],
    });
    if (remaining) {
      expect(
        await screen.findByRole('button', { name: `Start Migration (${remaining} files)` })
      ).toBeInTheDocument();
    } else {
      expect(await screen.findByText(/All files are already stored in S3/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Start Migration/ })).not.toBeInTheDocument();
    }
  });

  it('keeps the stored secret access key unless a new one is typed', async () => {
    const user = userEvent.setup();
    const settingsServer = mockSettingsServer({
      s3Enabled: true,
      s3Config: {
        bucket: 'bugpin-bucket',
        region: 'us-east-1',
        accessKeyId: 'AKIA123',
        endpoint: '',
        secretAccessKeySet: true,
      },
    });
    renderWithQueryAndRouter(<Storage />);

    const secret = await screen.findByLabelText('Secret Access Key');
    expect(secret).toHaveValue('');
    expect(secret).toHaveAttribute('placeholder', 'Saved (leave empty to keep)');

    await user.clear(screen.getByLabelText('Region'));
    await user.type(screen.getByLabelText('Region'), 'eu-west-1');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(settingsServer.puts).toEqual([{ s3Config: { region: 'eu-west-1' } }])
    );
  });

  it('tests only the saved configuration', async () => {
    const user = userEvent.setup();
    renderWithQueryAndRouter(<Storage />);

    const testButton = await screen.findByRole('button', { name: /test connection/i });
    expect(testButton).toBeEnabled();
    expect(screen.queryByText('Save your changes to test them.')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Bucket Name'), '-new');

    expect(testButton).toBeDisabled();
    expect(screen.getByText('Save your changes to test them.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(testButton).toBeEnabled();
  });

  it('starts with an unknown connection status when browser storage is unavailable', async () => {
    const getItem = window.Storage.prototype.getItem;
    vi.spyOn(window.Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (key === 's3ConnectionStatus') throw new Error('Storage disabled');
      return getItem.call(this, key);
    });
    server.use(http.post('/api/v2/storage/s3/test', () => new Promise<never>(() => {})));
    renderWithQueryAndRouter(<Storage />);

    expect(await screen.findByText('Unknown')).toBeInTheDocument();
  });
});
