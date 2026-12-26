import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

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

class BasicEvent {
  type: string;
  constructor(type: string) {
    this.type = type;
  }
}

class BasicCustomEvent<T = unknown> extends BasicEvent {
  detail?: T;
  constructor(type: string, init?: { detail?: T }) {
    super(type);
    this.detail = init?.detail;
  }
}

function setupWidgetEnv() {
  const listeners = new Map<string, Array<(event?: unknown) => void>>();

  globalThis.window = {
    Event: BasicEvent,
    CustomEvent: BasicCustomEvent,
    addEventListener: (event: string, handler: (event?: unknown) => void) => {
      const current = listeners.get(event) ?? [];
      current.push(handler);
      listeners.set(event, current);
    },
    removeEventListener: (event: string, handler: (event?: unknown) => void) => {
      const current = listeners.get(event);
      if (!current) return;
      listeners.set(
        event,
        current.filter((fn) => fn !== handler)
      );
    },
    dispatchEvent: (event: string | { type?: string }, payload?: unknown) => {
      const eventName = typeof event === 'string' ? event : event?.type;
      if (!eventName) return false;
      const current = listeners.get(eventName) ?? [];
      const payloadValue = typeof event === 'string' ? payload : event;
      current.forEach((handler) => handler(payloadValue));
      return current.length > 0;
    },
  } as unknown as typeof globalThis.window;

  globalThis.navigator = {
    onLine: false,
  } as Navigator;

  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  globalThis.clearInterval = (() => undefined) as unknown as typeof clearInterval;
}

beforeEach(() => {
  setupWidgetEnv();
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
});

describe('report buffer', () => {
  it('returns empty results when IndexedDB is unavailable', async () => {
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    globalThis.IDBDatabase = undefined as unknown as typeof IDBDatabase;
    globalThis.IDBTransaction = undefined as unknown as typeof IDBTransaction;
    globalThis.IDBObjectStore = undefined as unknown as typeof IDBObjectStore;
    globalThis.IDBIndex = undefined as unknown as typeof IDBIndex;
    globalThis.IDBRequest = undefined as unknown as typeof IDBRequest;
    globalThis.IDBCursor = undefined as unknown as typeof IDBCursor;

    const { getPendingReports, getPendingCount, nextRecovery, removeBufferedReport, clearBuffer } =
      await import('../../src/storage/report-buffer');
    const reports = await getPendingReports();
    const count = await getPendingCount();

    expect(reports).toEqual([]);
    expect(await nextRecovery('key', 'https://example.com')).toBeUndefined();
    expect(count).toBe(0);

    await removeBufferedReport('missing');
    await clearBuffer();
  });

  it('preserves recording metadata through offline storage and retry', async () => {
    const { bufferReport, getPendingCount, getPendingReports, clearBuffer, syncPendingReports } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();

    const id = await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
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
      ],
    });

    const count = await getPendingCount();
    const pending = await getPendingReports();

    expect(count).toBe(1);
    expect(pending[0].id).toBe(id);
    expect(pending[0].media?.[0].recordingQuality).toBe('high');
    let submittedMetadata: unknown;
    globalThis.navigator = { onLine: true } as Navigator;
    globalThis.fetch = (async (_input, init) => {
      submittedMetadata = JSON.parse((init?.body as FormData).get('data') as string).mediaMetadata;
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    expect(await syncPendingReports()).toMatchObject({ synced: 1, failed: 0 });
    expect(submittedMetadata).toEqual([
      {
        filename: 'recording-0.webm',
        recordingQuality: 'high',
        capturedAt: '2026-11-08T14:00:00.000Z',
        width: 1920,
        height: 1080,
        durationMs: 24000,
      },
    ]);
  });

  it('queues baked Live annotation images and syncs the same annotations without baking again', async () => {
    const { buildSubmitFormData } = await import('../../src/api/submit-form');
    const { bufferReport, getPendingReports, clearBuffer, syncPendingReports } =
      await import('../../src/storage/report-buffer');
    const composeModule = await import('../../src/capture/compose-marks');
    const compose = spyOn(composeModule, 'composeMarks');
    await clearBuffer();

    const baked = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const pageMarks = {
      page: {
        url: 'https://shop.example.com/checkout',
        scrollX: 0,
        scrollY: 40,
        viewportWidth: 1280,
        viewportHeight: 720,
        devicePixelRatio: 2,
      },
      marks: [{ number: 1, note: 'Total', rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } }],
    };
    const report = {
      submissionId: 'submission-marks',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
      media: [
        { dataUrl: 'data:image/png;base64,AA==', mimeType: 'image/png' },
        { blob: new Blob([baked], { type: 'image/png' }), mimeType: 'image/png', pageMarks },
      ],
    };
    const expected = JSON.parse(buildSubmitFormData(report).formData.get('data') as string);
    await bufferReport(report);

    const [pending] = await getPendingReports();
    expect(pending.media?.[1]?.pageMarks).toEqual(pageMarks);

    let submitted: { data?: { annotations?: unknown }; image?: Uint8Array } = {};
    globalThis.navigator = { onLine: true } as Navigator;
    globalThis.fetch = (async (_input, init) => {
      const body = init?.body as FormData;
      const image = body.getAll('media')[1] as File;
      submitted = {
        data: JSON.parse(body.get('data') as string),
        image: new Uint8Array(await image.arrayBuffer()),
      };
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    expect(await syncPendingReports()).toMatchObject({ synced: 1, failed: 0 });

    expect(submitted.data?.annotations).toEqual(expected.annotations);
    expect(submitted.data?.annotations).toEqual({
      version: 1,
      pageMarks: [{ filename: 'screenshot-1.png', ...pageMarks }],
    });
    expect(submitted.image).toEqual(baked);
    expect(compose).not.toHaveBeenCalled();
    compose.mockRestore();
  });

  it('skips sync when offline', async () => {
    const { syncPendingReports } = await import('../../src/storage/report-buffer');
    const result = await syncPendingReports();
    expect(result.synced).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('syncs pending reports and clears buffer', async () => {
    const { bufferReport, syncPendingReports, getPendingCount, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();

    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    globalThis.navigator = { onLine: true } as Navigator;
    const requests: Array<{ url: string; apiKey?: string }> = [];
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        apiKey: (init?.headers as Record<string, string> | undefined)?.['x-api-key'],
      });
      return new Response(null, { status: 200 });
    };
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const result = await syncPendingReports();
    expect(result.synced).toBe(1);
    expect(requests).toEqual([
      { url: 'https://example.com/api/v2/widget/submit', apiKey: 'proj_key' },
    ]);
    expect(await getPendingCount()).toBe(0);
  });

  it('removes report after max retry attempts', async () => {
    const { bufferReport, syncPendingReports, getPendingCount, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();

    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    globalThis.navigator = { onLine: true } as Navigator;
    const mockFetch = async () =>
      new Response(JSON.stringify({ message: 'Server error' }), { status: 500 });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const originalNow = Date.now;
    let now = Date.now();
    Date.now = () => now;
    const consoleError = spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        await expect(syncPendingReports()).resolves.toMatchObject({ synced: 0 });
        now += 600000;
      }

      expect(await getPendingCount()).toBe(0);
      expect(consoleError).toHaveBeenCalledWith(
        '[BugPin] Max retries exceeded, removing report:',
        expect.any(String)
      );
    } finally {
      Date.now = originalNow;
      consoleError.mockRestore();
    }
  });

  it('submits a quota-limited buffered report without its video', async () => {
    const { bufferReport, syncPendingReports, getPendingCount, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();

    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
      media: [
        { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', mimeType: 'image/png' },
        { dataUrl: 'data:video/mp4;base64,AAAAAGZ0eXA=', mimeType: 'video/mp4' },
      ],
    });

    globalThis.navigator = { onLine: true } as Navigator;
    const mediaTypes: string[][] = [];
    let requestCount = 0;
    globalThis.fetch = (async (_input, init) => {
      const formData = init?.body as FormData;
      mediaTypes.push(
        formData.getAll('media').map((value) => (value instanceof File ? value.type : ''))
      );
      requestCount++;
      if (requestCount === 1) {
        return new Response(
          JSON.stringify({
            error: 'VIDEO_QUOTA_EXCEEDED',
            message: 'The daily video upload limit has been reached for this project.',
          }),
          { status: 429 }
        );
      }
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    const result = await syncPendingReports();

    expect(result).toEqual({ synced: 1, failed: 0 });
    expect(mediaTypes).toEqual([['image/png', 'video/mp4'], ['image/png']]);
    expect(await getPendingCount()).toBe(0);
  });

  it('starts and stops auto sync', async () => {
    const { startAutoSync, stopAutoSync } = await import('../../src/storage/report-buffer');
    // The interval of beforeEach has the ID 0, which must stop like any other. Importing api/submit
    // starts auto sync too, so another test file may have left one running.
    startAutoSync();
    stopAutoSync();

    let intervalStarted = false;
    let intervalCleared = false;
    globalThis.setInterval = (() => {
      intervalStarted = true;
      return 1 as never;
    }) as unknown as typeof setInterval;
    globalThis.clearInterval = (() => {
      intervalCleared = true;
      return undefined as never;
    }) as unknown as typeof clearInterval;

    startAutoSync();
    stopAutoSync();

    expect(intervalStarted).toBe(true);
    expect(intervalCleared).toBe(true);
  });

  it('syncs pending reports when online event fires', async () => {
    const { bufferReport, clearBuffer, getPendingCount, startAutoSync, stopAutoSync } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    globalThis.navigator = { onLine: true } as Navigator;
    const mockFetch = async () => new Response(null, { status: 200 });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    startAutoSync();
    window.dispatchEvent(new window.Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(await getPendingCount()).toBe(0);
    stopAutoSync();
  });

  it('reuses the stored submission ID on every retry', async () => {
    const { bufferReport, syncPendingReports, getPendingReports, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await bufferReport({
      submissionId: 'submission-retry',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    globalThis.navigator = { onLine: true } as Navigator;
    const sentIds: string[] = [];
    let attempt = 0;
    globalThis.fetch = (async (_input, init) => {
      const data = JSON.parse((init?.body as FormData).get('data') as string);
      sentIds.push(data.submissionId);
      attempt++;
      return attempt === 1
        ? new Response(JSON.stringify({ message: 'Bad gateway' }), { status: 502 })
        : new Response(null, { status: 200 });
    }) as typeof fetch;

    const originalNow = Date.now;
    let now = Date.now();
    Date.now = () => now;
    try {
      await syncPendingReports();
      expect((await getPendingReports())[0]?.submissionId).toBe('submission-retry');
      now += 600000;
      await syncPendingReports();
    } finally {
      Date.now = originalNow;
    }

    expect(sentIds).toEqual(['submission-retry', 'submission-retry']);
    expect(await getPendingReports()).toEqual([]);
  });

  it('assigns and keeps a submission ID for reports buffered without one', async () => {
    const { bufferReport, syncPendingReports, getPendingReports, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await bufferReport({
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    } as Parameters<typeof bufferReport>[0]);

    globalThis.navigator = { onLine: true } as Navigator;
    const sentIds: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      sentIds.push(JSON.parse((init?.body as FormData).get('data') as string).submissionId);
      return new Response(null, { status: 503 });
    }) as typeof fetch;

    await syncPendingReports();

    const stored = (await getPendingReports())[0]?.submissionId;
    expect(stored).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(sentIds).toEqual([stored as string]);
  });

  it('treats a duplicate submission response as success', async () => {
    const { bufferReport, syncPendingReports, getPendingCount, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    globalThis.navigator = { onLine: true } as Navigator;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: true, reportId: 'rpt_1', duplicate: true }), {
        status: 200,
      })) as unknown as typeof fetch;

    expect(await syncPendingReports()).toEqual({ synced: 1, failed: 0 });
    expect(await getPendingCount()).toBe(0);
  });

  it('does not start a second sync while one is in flight', async () => {
    const { bufferReport, syncPendingReports, getPendingCount, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    globalThis.navigator = { onLine: true } as Navigator;
    let releaseUpload!: () => void;
    const uploadDone = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    let requests = 0;
    globalThis.fetch = (async () => {
      requests++;
      await uploadDone;
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;

    const first = syncPendingReports();
    for (let i = 0; i < 10 && requests === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const second = await syncPendingReports();
    releaseUpload();

    expect(second).toEqual({ synced: 0, failed: 0 });
    expect(await first).toEqual({ synced: 1, failed: 0 });
    expect(requests).toBe(1);
    expect(await getPendingCount()).toBe(0);
  });

  it('skips the sync while another tab holds the sync lock', async () => {
    const { bufferReport, syncPendingReports, getPendingCount, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    const requestedLocks: Array<{ name: string; ifAvailable?: boolean }> = [];
    let lockHeld = true;
    const locks = {
      request: async (
        name: string,
        options: LockOptions,
        callback: (lock: Lock | null) => unknown
      ) => {
        requestedLocks.push({ name, ifAvailable: options.ifAvailable });
        return callback(lockHeld ? null : ({ name, mode: 'exclusive' } as Lock));
      },
    };
    globalThis.navigator = { onLine: true, locks } as unknown as Navigator;
    let requests = 0;
    globalThis.fetch = (async () => {
      requests++;
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;

    expect(await syncPendingReports()).toEqual({ synced: 0, failed: 0 });
    expect(requests).toBe(0);
    expect(await getPendingCount()).toBe(1);

    lockHeld = false;
    expect(await syncPendingReports()).toEqual({ synced: 1, failed: 0 });
    expect(requests).toBe(1);
    expect(requestedLocks).toEqual([
      { name: 'bugpin-report-sync', ifAvailable: true },
      { name: 'bugpin-report-sync', ifAvailable: true },
    ]);
  });

  it('syncs without the lock when the lock request is rejected', async () => {
    const { bufferReport, syncPendingReports, getPendingCount, clearBuffer } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await bufferReport({
      submissionId: 'submission-1',
      apiKey: 'proj_key',
      serverUrl: 'https://example.com',
      title: 'Bug report',
      priority: 'medium',
      metadata: { url: 'https://example.com' },
    });

    const locks = {
      request: async () => {
        throw new DOMException('Opaque origin', 'SecurityError');
      },
    };
    globalThis.navigator = { onLine: true, locks } as unknown as Navigator;
    globalThis.fetch = (async () => new Response(null, { status: 200 })) as unknown as typeof fetch;

    expect(await syncPendingReports()).toEqual({ synced: 1, failed: 0 });
    expect(await getPendingCount()).toBe(0);
  });
});

it('deduplicates offline ratings and retains a private, project-scoped recovery for seven days', async () => {
  const {
    bufferReport,
    clearBuffer,
    getPendingCount,
    nextRecovery,
    saveRecovery,
    syncPendingReports,
  } = await import('../../src/storage/report-buffer');
  await clearBuffer();
  const report = {
    submissionId: 'rating-once',
    ownerEmail: 'owner@example.net',
    apiKey: 'proj_key',
    serverUrl: 'https://example.com',
    categoryId: 'product',
    rating: 4,
    expectedDestination: 'feedback' as const,
    promptId: 'checkout',
    promptQuestion: 'How was it?',
    description: 'Very good',
    metadata: { url: 'https://example.com/private' },
    media: [
      {
        mimeType: 'image/png',
        dataUrl: 'data:image/png;base64,QQ==',
        imagePixelRatio: 2,
        pageMarks: {
          page: {
            url: 'private',
            scrollX: 1,
            scrollY: 2,
            viewportWidth: 640,
            viewportHeight: 480,
            devicePixelRatio: 2,
          },
          marks: [
            {
              number: 1,
              note: 'Here',
              rect: { x: 0, y: 0, width: 1, height: 1 },
              element: { tag: 'p', selector: '#private' },
            },
          ],
        },
      },
    ],
  };
  await bufferReport(report);
  await bufferReport(report);
  expect(await getPendingCount()).toBe(1);
  globalThis.navigator = { onLine: true } as Navigator;
  const sent: unknown[] = [];
  globalThis.fetch = (async (_input, init) => {
    sent.push(JSON.parse((init?.body as FormData).get('data') as string));
    return Response.json({ error: 'CATEGORY_CHANGED' }, { status: 409 });
  }) as typeof fetch;
  const clock = spyOn(Date, 'now').mockReturnValue(1000);
  try {
    expect(await syncPendingReports()).toEqual({ synced: 0, failed: 1 });
    await syncPendingReports();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      submissionId: 'rating-once',
      categoryId: 'product',
      rating: 4,
      expectedDestination: 'feedback',
      invitationId: 'checkout',
      invitationQuestion: 'How was it?',
    });
    expect(await nextRecovery('other', report.serverUrl)).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain('owner@example.net');
    expect(await nextRecovery(report.apiKey, report.serverUrl)).toBeUndefined();
    expect(
      await nextRecovery(report.apiKey, report.serverUrl, 'other@example.net')
    ).toBeUndefined();
    const draft = await nextRecovery(report.apiKey, report.serverUrl, ' Owner@example.net ');
    expect(draft?.media?.[0]?.pageMarks?.marks[0]?.note).toBe('Here');
    expect(JSON.stringify(draft)).not.toContain('private');
    expect(draft?.metadata).toBeUndefined();
    if (!draft) throw new Error('Missing recovery draft');
    clock.mockReturnValue(1000 + 5 * 86400000);
    await saveRecovery({ ...draft, categoryId: 'replacement', description: 'Revised' });
    await syncPendingReports();
    expect(sent).toHaveLength(1);
    expect(await nextRecovery(report.apiKey, report.serverUrl, report.ownerEmail)).toMatchObject({
      submissionId: 'rating-once',
      categoryId: 'replacement',
      description: 'Revised',
    });
    clock.mockReturnValue(1000 + 7 * 86400000);
    expect(await nextRecovery(report.apiKey, report.serverUrl)).toBeUndefined();
    expect(await getPendingCount()).toBe(0);
  } finally {
    clock.mockRestore();
  }
});

describe('recovery lookup', () => {
  const draft = {
    submissionId: 'draft',
    apiKey: 'key',
    serverUrl: 'https://example.com',
    createdAt: '2026-01-01T00:00:00Z',
    retryCount: 0,
    recoverUntil: Number.MAX_SAFE_INTEGER,
    expectedDestination: 'reports' as const,
    ownerEmail: 'owner@example.net',
    media: [{ mimeType: 'image/png', dataUrl: 'data:image/png;base64,QQ==' }],
  };

  it('only reads the oldest value for a match and upgrades and sanitizes legacy data', async () => {
    // @ts-expect-error - Isolate the cached handle so openDB uses this test's database.
    const { saveRecovery, nextRecovery } = await import('../../src/storage/report-buffer?legacy');
    await saveRecovery({ ...draft, id: 'later', createdAt: '2026-01-02T00:00:00Z' });
    // Seed a pre-sanitization record, bypassing saveRecovery's write-time cleanup.
    const { openDB } = await import('idb');
    const database = await openDB('bugpin-reports');
    await database.put('pending-reports', {
      ...draft,
      id: 'oldest',
      promptId: 'checkout',
      promptQuestion: 'How was it?',
      metadata: { url: 'private' },
      media: [{ ...draft.media[0], imagePixelRatio: 2 }],
    });
    const open = IDBIndex.prototype.openCursor;
    let reads = 0;
    const cursor = spyOn(IDBIndex.prototype, 'openCursor').mockImplementation(function (
      this: IDBIndex
    ) {
      const request = open.call(this);
      request.addEventListener('success', () => reads++);
      return request;
    });
    try {
      const match = await nextRecovery('key', draft.serverUrl, ' Owner@example.net ', 'reports');
      expect(match).toMatchObject({
        id: 'oldest',
        invitationId: 'checkout',
        invitationQuestion: 'How was it?',
      });
      expect(match).not.toHaveProperty('promptId');
      expect(match?.metadata).toBeUndefined();
      expect(match?.media).toEqual(draft.media);
      expect(reads).toBe(1);
    } finally {
      cursor.mockRestore();
    }
  });

  it('keeps timestamp ties in primary key order in one transaction', async () => {
    const { clearBuffer, saveRecovery, nextRecovery } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    await saveRecovery({ ...draft, id: 'c' });
    await saveRecovery({ ...draft, id: 'b' });
    await saveRecovery({ ...draft, id: 'a', expectedDestination: 'feedback' });
    const transaction = spyOn(IDBDatabase.prototype, 'transaction');
    try {
      const match = await nextRecovery('key', draft.serverUrl, draft.ownerEmail, 'reports');
      expect(match?.id).toBe('b');
      expect(transaction).toHaveBeenCalledTimes(1);
    } finally {
      transaction.mockRestore();
    }
  });

  it('expires only in-scope drafts before the match and skips pending submissions', async () => {
    const { clearBuffer, saveRecovery, nextRecovery, getPendingReports } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    const expired = { ...draft, recoverUntil: 0 };
    await saveRecovery({
      ...expired,
      id: 'a',
      ownerEmail: undefined,
      expectedDestination: 'feedback',
    });
    const later = { ...draft, createdAt: '2026-01-02T00:00:00Z' };
    await saveRecovery({ ...later, id: 'b', apiKey: 'other', recoverUntil: 0 });
    await saveRecovery({ ...later, id: 'c', serverUrl: 'https://other.example', recoverUntil: 0 });
    await saveRecovery({ ...later, id: 'd', recoverUntil: undefined });
    await saveRecovery({ ...later, id: 'e', ownerEmail: undefined });
    await saveRecovery({ ...later, id: 'f' });
    await saveRecovery({ ...later, id: 'g', recoverUntil: 0 });

    const match = await nextRecovery('key', draft.serverUrl, draft.ownerEmail, 'reports');
    expect(match?.id).toBe('f');
    expect((await getPendingReports()).map((r) => r.id)).toEqual(['b', 'c', 'd', 'e', 'f', 'g']);
  });

  it('scans pending media and late matches without a bulk value read', async () => {
    const { clearBuffer, saveRecovery, nextRecovery } =
      await import('../../src/storage/report-buffer');
    await clearBuffer();
    for (let i = 0; i < 20; i++) {
      await saveRecovery({ ...draft, id: String(i), recoverUntil: undefined });
    }
    const bulkRead = spyOn(IDBIndex.prototype, 'getAll');
    try {
      expect(await nextRecovery('key', draft.serverUrl, draft.ownerEmail)).toBeUndefined();
      await saveRecovery({ ...draft, id: 'last', createdAt: '2026-01-03T00:00:00Z' });
      expect((await nextRecovery('key', draft.serverUrl, draft.ownerEmail))?.id).toBe('last');
      expect(bulkRead).not.toHaveBeenCalled();
    } finally {
      bulkRead.mockRestore();
      await clearBuffer();
    }
  });
});
