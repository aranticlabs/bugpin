import { describe, it, expect, beforeEach, afterEach, jest } from 'bun:test';
import { getEventListeners } from 'node:events';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';
import { installMockXMLHttpRequest } from '../helpers/xhr';
import { t } from '../../src/i18n/index';

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;
const originalSetInterval = globalThis.setInterval;
const originalClearInterval = globalThis.clearInterval;
const originalIndexedDB = globalThis.indexedDB;
const originalIDBDatabase = globalThis.IDBDatabase;
const originalIDBTransaction = globalThis.IDBTransaction;
const originalIDBObjectStore = globalThis.IDBObjectStore;
const originalIDBIndex = globalThis.IDBIndex;
const originalIDBRequest = globalThis.IDBRequest;
const originalIDBCursor = globalThis.IDBCursor;
const originalXMLHttpRequest = globalThis.XMLHttpRequest;

function setWidgetEnv() {
  const listeners = new Map<string, Array<() => void>>();
  globalThis.window = {
    addEventListener: (event: string, handler: () => void) => {
      const current = listeners.get(event) ?? [];
      current.push(handler);
      listeners.set(event, current);
    },
    removeEventListener: () => undefined,
  } as unknown as typeof globalThis.window;

  globalThis.navigator = {
    onLine: false,
  } as Navigator;

  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  globalThis.clearInterval = (() => undefined) as unknown as typeof clearInterval;
}

const baseMetadata = {
  url: 'https://example.com',
  browser: { name: 'Chrome', version: '1', userAgent: 'UA' },
  device: { type: 'desktop' as const, os: 'macOS' },
  viewport: { width: 100, height: 100, devicePixelRatio: 1 },
  timestamp: new Date().toISOString(),
};

beforeEach(() => {
  setWidgetEnv();
  installFakeIndexedDB();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
  globalThis.navigator = originalNavigator;
  globalThis.setInterval = originalSetInterval;
  globalThis.clearInterval = originalClearInterval;
  globalThis.indexedDB = originalIndexedDB;
  globalThis.IDBDatabase = originalIDBDatabase;
  globalThis.IDBTransaction = originalIDBTransaction;
  globalThis.IDBObjectStore = originalIDBObjectStore;
  globalThis.IDBIndex = originalIDBIndex;
  globalThis.IDBRequest = originalIDBRequest;
  globalThis.IDBCursor = originalIDBCursor;
  globalThis.XMLHttpRequest = originalXMLHttpRequest;
});

describe('submit API (offline + errors)', () => {
  it('buffers report immediately when offline', async () => {
    const mockFetch = () => {
      throw new Error('fetch should not be called');
    };
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    const result = await submitReport({
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    expect(result).toMatchObject({ success: true, queued: true, message: t('submit.queued') });
    expect(await getPendingCount()).toBe(1);
  });

  it('queues the report when neither the upload nor the server can be reached', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) => request.fail());
    const probes: Array<{ url: string; cache?: RequestCache }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      probes.push({ url: String(input), cache: init?.cache });
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingReports } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    const result = await submitReport({
      submissionId: 'submission-offline',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    expect(result).toMatchObject({ success: true, queued: true, message: t('submit.queued') });
    expect(probes.slice(0, 2)).toEqual([
      { url: 'https://example.com/api/v2/widget/config/proj_key', cache: 'no-store' },
      { url: 'https://example.com/api/widget/config/proj_key', cache: 'no-store' },
    ]);
    const pending = await getPendingReports();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.submissionId).toBe('submission-offline');
  });

  it('tells the reporter to update a server that only answers the unversioned config', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    let submitUrl = '';
    installMockXMLHttpRequest((request) => {
      submitUrl = request.url;
      request.fail();
    });
    const probes: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      probes.push(url);
      if (url.includes('/api/v2/')) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow("This site's BugPin server must be updated to 2.0.");
    expect(submitUrl).toBe('https://example.com/api/v2/widget/submit');
    expect(probes).toEqual([
      'https://example.com/api/v2/widget/config/proj_key',
      'https://example.com/api/widget/config/proj_key',
    ]);
    expect(await getPendingCount()).toBe(0);
  });

  it('queues the report when the unversioned config answers with 410', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) => request.fail());
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/v2/')) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify({ success: false, error: 'WIDGET_UNSUPPORTED' }), {
        status: 410,
      });
    }) as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    const result = await submitReport({
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    expect(result).toMatchObject({ success: true, queued: true, message: t('submit.queued') });
    expect(await getPendingCount()).toBe(1);
  });

  it('reports a rejected upload without queueing it when the server is reachable', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) => request.fail());
    let probes = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      probes++;
      if (!String(input).includes('/api/v2/')) return new Response('', { status: 410 });
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow(t('submit.error.rejected'));
    expect(probes).toBe(2);
    expect(await getPendingCount()).toBe(0);
  });

  it('tells the reporter to update a same-origin server without the /api/v2 routes', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) =>
      request.respond(
        404,
        JSON.stringify({
          success: false,
          error: 'NOT_FOUND',
          message: 'Route POST /api/v2/widget/submit not found',
        })
      )
    );
    globalThis.fetch = (async (input: RequestInfo | URL) =>
      String(input).includes('/api/v2/')
        ? new Response(JSON.stringify({ success: false, error: 'NOT_FOUND' }), { status: 404 })
        : new Response(JSON.stringify({ success: true }), {
            status: 200,
          })) as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow("This site's BugPin server must be updated to 2.0.");
    expect(await getPendingCount()).toBe(0);
  });

  it('keeps the message of a 2.0 server that rejects the API key with 404', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) =>
      request.respond(
        404,
        JSON.stringify({ success: false, error: 'INVALID_API_KEY', message: 'Invalid API key' })
      )
    );
    let probes = 0;
    globalThis.fetch = (async () => {
      probes++;
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow('Invalid API key');
    expect(probes).toBe(0);
  });

  it('treats a server error status from the probe as a reachable server', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) => request.fail());
    globalThis.fetch = (async () => new Response('', { status: 502 })) as unknown as typeof fetch;

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow(t('submit.error.rejected'));
    expect(await getPendingCount()).toBe(0);
  });

  it('sends the submission ID and accepts a duplicate response as success', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    let sentId: unknown;
    installMockXMLHttpRequest((request) => {
      sentId = JSON.parse((request.body as FormData).get('data') as string).submissionId;
      request.respond(200, JSON.stringify({ success: true, reportId: 'rpt_1', duplicate: true }));
    });

    const { submitReport } = await import('../../src/api/submit');
    const result = await submitReport({
      submissionId: 'submission-repeat',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    expect(sentId).toBe('submission-repeat');
    expect(result).toMatchObject({ success: true, reportId: 'rpt_1', duplicate: true });
    expect(result.queued).toBeUndefined();
  });

  it('generates a submission ID when the caller does not provide one', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    let sentId: unknown;
    installMockXMLHttpRequest((request) => {
      sentId = JSON.parse((request.body as FormData).get('data') as string).submissionId;
      request.respond(200, JSON.stringify({ success: true, reportId: 'rpt_1' }));
    });

    const { submitReport } = await import('../../src/api/submit');
    await submitReport({
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    expect(sentId).toEqual(expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/));
  });

  it('throws for server errors', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) => {
      request.respond(400, JSON.stringify({ success: false, message: 'Nope' }));
    });

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow('Nope');
    expect(await getPendingCount()).toBe(0);
  });

  it('reports a useful error for a non-JSON 413 response', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) => request.respond(413, ''));

    const { submitReport } = await import('../../src/api/submit');

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow('too large');
  });

  it('localizes the video quota error code', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) =>
      request.respond(
        429,
        JSON.stringify({
          success: false,
          error: 'VIDEO_QUOTA_EXCEEDED',
          message: 'Server quota message',
        })
      )
    );

    const { submitReport } = await import('../../src/api/submit');
    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      })
    ).rejects.toThrow('Video uploads are paused for this project');
  });

  it('aborts without buffering the report', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest(() => undefined);

    const { submitReport } = await import('../../src/api/submit');
    const { clearBuffer, getPendingCount } = await import('../../src/storage/report-buffer');
    await clearBuffer();
    const controller = new AbortController();
    const submission = submitReport(
      {
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
      },
      { signal: controller.signal }
    );

    controller.abort();

    await expect(submission).rejects.toMatchObject({ name: 'AbortError' });
    expect(await getPendingCount()).toBe(0);
  });

  it('rejects an already aborted submission without sending XHR', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    let opened = false;
    installMockXMLHttpRequest(() => {
      opened = true;
    });
    const controller = new AbortController();
    controller.abort();

    const { submitReport } = await import('../../src/api/submit');

    await expect(
      submitReport(
        {
          apiKey: 'proj_key',
          serverUrl: 'https://example.com',
          title: 'Bug report',
          priority: 'medium',
          metadata: baseMetadata,
        },
        { signal: controller.signal }
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(opened).toBe(false);
  });
});

describe('submit API (reachability probes)', () => {
  const report = { apiKey: 'proj_key', serverUrl: 'https://example.com', title: 'Bug report' };

  beforeEach(async () => {
    const { clearBuffer } = await import('../../src/storage/report-buffer');
    await clearBuffer();
    globalThis.navigator = { onLine: true } as Navigator;
    installMockXMLHttpRequest((request) => request.fail());
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function stallProbes(firstResponse?: Response) {
    const signals: AbortSignal[] = [];
    return new Promise<AbortSignal[]>((started) => {
      globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init!.signal!;
        signals.push(signal);
        if (signals.length === 1 && firstResponse) return Promise.resolve(firstResponse);
        if (signals.length === 2) started(signals);
        return new Promise<Response>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }) as typeof fetch;
    });
  }

  it('skips both probes when canceled between XHR failure and its catch handler', async () => {
    const { submitReport } = await import('../../src/api/submit');
    const { getPendingCount } = await import('../../src/storage/report-buffer');
    const controller = new AbortController();
    const fetch = jest.fn(async () => new Response());
    globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
    const submission = submitReport(report, { signal: controller.signal });
    controller.abort();

    await expect(submission).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
    expect(await getPendingCount()).toBe(0);
  });

  it('cancels both stalled probes without waiting for the timeout or buffering', async () => {
    const { submitReport } = await import('../../src/api/submit');
    const { getPendingCount } = await import('../../src/storage/report-buffer');
    const controller = new AbortController();
    const started = stallProbes();
    const submission = submitReport(report, { signal: controller.signal });
    const signals = await started;
    controller.abort();

    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    await expect(submission).rejects.toMatchObject({ name: 'AbortError' });
    expect(jest.getTimerCount()).toBe(0);
    expect(await getPendingCount()).toBe(0);
  });

  it('keeps cancellation tied to the original signal if the caller reuses the options', async () => {
    const { submitReport } = await import('../../src/api/submit');
    const { getPendingCount } = await import('../../src/storage/report-buffer');
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const started = stallProbes();
    const submission = submitReport(report, options);
    await started;
    options.signal = new AbortController().signal;
    controller.abort();

    await expect(submission).rejects.toMatchObject({ name: 'AbortError' });
    expect(await getPendingCount()).toBe(0);
  });

  it('detaches a completed probe and cancels the remaining one', async () => {
    const { submitReport } = await import('../../src/api/submit');
    const controller = new AbortController();
    const started = stallProbes(new Response());
    const submission = submitReport(report, { signal: controller.signal });
    const signals = await started;
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1);
    controller.abort();

    await expect(submission).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('still buffers when both probes time out without caller cancellation', async () => {
    const { submitReport } = await import('../../src/api/submit');
    const { getPendingCount } = await import('../../src/storage/report-buffer');
    const controller = new AbortController();
    const started = stallProbes();
    const submission = submitReport(report, { signal: controller.signal });
    const signals = await started;
    globalThis.navigator = { onLine: false } as Navigator;
    jest.advanceTimersByTime(4999);
    expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
    jest.advanceTimersByTime(1);

    await expect(submission).resolves.toMatchObject({ success: true, queued: true });
    expect(controller.signal.aborted).toBe(false);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    expect(await getPendingCount()).toBe(1);
  });
});

describe('submit API (media + config)', () => {
  it('pairs metadata with filenames across mixed uploads and recordings', async () => {
    const { buildSubmitFormData } = await import('../../src/api/submit-form');
    const { formData } = buildSubmitFormData({
      title: 'Mixed media',
      priority: 'medium',
      metadata: baseMetadata,
      media: [
        {
          blob: new Blob([new Uint8Array([1])], { type: 'video/webm' }),
          mimeType: 'video/webm',
          source: 'recording',
          recordingQuality: 'high',
          timestamp: new Date('2026-11-08T14:00:00Z'),
          width: 1920,
          height: 1080,
          durationMs: 24000,
        },
        { dataUrl: 'data:image/png;base64,AA==', mimeType: 'image/png', width: 800, height: 600 },
        { blob: new Blob([new Uint8Array([2])]), mimeType: 'video/mp4', recordingQuality: 'low' },
      ],
    });
    expect(JSON.parse(formData.get('data') as string).mediaMetadata).toEqual([
      {
        filename: 'recording-0.webm',
        capturedAt: '2026-11-08T14:00:00.000Z',
        width: 1920,
        height: 1080,
        durationMs: 24000,
        recordingQuality: 'high',
      },
      { filename: 'screenshot-1.png', width: 800, height: 600 },
      { filename: 'video-2.mp4' },
    ]);
  });

  it('uploads media attachments and annotations', async () => {
    globalThis.navigator = { onLine: true } as Navigator;

    let capturedNames: string[] = [];
    let capturedRecordings: string[] = [];
    let capturedData: {
      mediaCount?: number;
      annotations?: unknown;
      mediaAnnotations?: unknown;
    } | null = null;
    const progress: number[] = [];

    installMockXMLHttpRequest((request) => {
      const body = request.body as FormData | null;
      if (body) {
        const entries = body.getAll('media');
        capturedNames = entries.map((entry) => (entry as File).name ?? 'unknown');
        capturedRecordings = body
          .getAll('recording')
          .map((entry) => (entry as File).name ?? 'unknown');
        const rawData = body.get('data');
        if (typeof rawData === 'string') {
          capturedData = JSON.parse(rawData);
        }
      }
      request.progress(50, 100);
      request.respond(200, JSON.stringify({ success: true, reportId: 'rpt_2' }));
    });

    const { submitReport } = await import('../../src/api/submit');

    await submitReport(
      {
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
        media: [
          {
            dataUrl: 'data:image/jpeg;base64,AA==',
            mimeType: 'image/jpeg',
            annotations: { objects: [{ type: 'rect' }] },
          },
          {
            dataUrl: 'data:image/png;base64,AA==',
            mimeType: 'image/png',
          },
          {
            blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/quicktime' }),
            mimeType: 'video/quicktime',
          },
          {
            blob: new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'video/mp4' }),
            mimeType: 'video/mp4',
            source: 'recording',
          },
        ],
      },
      { onProgress: (fraction) => progress.push(fraction) }
    );

    expect(capturedNames.some((name) => name.startsWith('screenshot-0.'))).toBe(true);
    expect(capturedNames.some((name) => name.startsWith('screenshot-1.'))).toBe(true);
    expect(capturedNames).toContain('video-2.mov');
    expect(capturedRecordings).toEqual(['recording-3.mp4']);
    expect((capturedData as unknown as { mediaCount?: number })?.mediaCount).toBe(4);
    expect((capturedData as unknown as { annotations?: unknown })?.annotations).toEqual({
      version: 1,
      canvasAnnotations: [{ filename: 'screenshot-0.jpg', objects: [{ type: 'rect' }] }],
    });
    expect(capturedData).not.toHaveProperty('mediaAnnotations');
    expect(progress).toEqual([0.5]);
  });

  it('includes the submission ID in the data field', async () => {
    const { buildSubmitFormData } = await import('../../src/api/submit-form');
    const { formData } = buildSubmitFormData({
      submissionId: 'submission-form',
      title: 'Bug report',
      priority: 'medium',
      metadata: baseMetadata,
    });

    expect(JSON.parse(formData.get('data') as string).submissionId).toBe('submission-form');
  });

  it('creates submission IDs the server accepts, with or without randomUUID', async () => {
    const { createSubmissionId } = await import('../../src/api/submit-form');
    const pattern = /^[A-Za-z0-9_-]{8,64}$/;
    expect(createSubmissionId()).toMatch(pattern);

    const originalCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: { getRandomValues: originalCrypto.getRandomValues.bind(originalCrypto) },
      configurable: true,
    });
    try {
      const first = createSubmissionId();
      expect(first).toMatch(pattern);
      expect(createSubmissionId()).not.toBe(first);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: originalCrypto, configurable: true });
    }
  });

  it('counts the JSON field in the request size', async () => {
    const { buildSubmitFormData } = await import('../../src/api/submit-form');
    const { formData, byteSize } = buildSubmitFormData({
      title: 'Bug report',
      description: 'Description',
      priority: 'medium',
      metadata: baseMetadata,
      media: [
        {
          blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' }),
          mimeType: 'video/mp4',
        },
      ],
    });
    const data = formData.get('data');

    expect(typeof data).toBe('string');
    expect(byteSize).toBe(new TextEncoder().encode(data as string).byteLength + 3);
  });

  it('rejects media larger than the request limit before opening XHR', async () => {
    globalThis.navigator = { onLine: true } as Navigator;
    let opened = false;
    installMockXMLHttpRequest(() => {
      opened = true;
    });
    const oversized = new Blob([]);
    Object.defineProperty(oversized, 'size', { value: 256 * 1024 * 1024 + 1 });

    const { submitReport } = await import('../../src/api/submit');

    await expect(
      submitReport({
        apiKey: 'proj_key',
        serverUrl: 'https://example.com',
        title: 'Bug report',
        priority: 'medium',
        metadata: baseMetadata,
        media: [{ blob: oversized, mimeType: 'video/mp4' }],
      })
    ).rejects.toThrow('too large');
    expect(opened).toBe(false);
  });

  it('throws when widget config fetch fails', async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({ success: false, message: 'No config' }), { status: 500 });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const { fetchWidgetConfig } = await import('../../src/api/submit');

    await expect(fetchWidgetConfig('proj_key', 'https://example.com')).rejects.toThrow('No config');
  });
});
