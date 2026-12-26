import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { installDom } from '../helpers/dom';
import { installFakeIndexedDB } from '../helpers/fake-indexeddb';

const PENDING_KEY_PREFIX = 'bugpin-recording-pending-';
const HEARTBEAT_KEY_PREFIX = 'bugpin-recording-heartbeat-';
const STORAGE_USED_KEY = 'bugpin-recording-storage-used';
let restoreDom: (() => void) | null = null;

function openRecordingDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('bugpin-recordings');
    request.addEventListener('upgradeneeded', () => {
      if (!request.result.objectStoreNames.contains('sessions')) {
        request.result.createObjectStore('sessions', { keyPath: 'id' });
      }
      if (!request.result.objectStoreNames.contains('chunks')) {
        request.result.createObjectStore('chunks', { keyPath: 'id' });
      }
    });
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

async function countRecords(storeName: string): Promise<number> {
  const database = await openRecordingDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(storeName).objectStore(storeName).count();
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

async function putRecord(storeName: string, value: unknown): Promise<void> {
  const database = await openRecordingDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.addEventListener('complete', () => resolve());
    transaction.addEventListener('error', () => reject(transaction.error));
    transaction.objectStore(storeName).put(value);
  });
}

beforeEach(() => {
  restoreDom = installDom();
  installFakeIndexedDB();
  localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
});

describe('recording store', () => {
  it('does not open IndexedDB when there is no pending flag', async () => {
    const open = spyOn(globalThis.indexedDB, 'open');
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?no-pending');
    expect(await recordingStore.recover('no-pending')).toBeNull();
    expect(open).toHaveBeenCalledTimes(0);
  });

  it('does not open IndexedDB for expiry when storage was never used', async () => {
    const open = spyOn(globalThis.indexedDB, 'open');
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?unused-expiry');
    expect(await recordingStore.expire()).toBe(false);
    expect(open).toHaveBeenCalledTimes(0);
  });

  it('keeps the pending flag when recovery storage cannot be read', async () => {
    const apiKey = 'recording-recovery-failure';
    const pendingKey = `${PENDING_KEY_PREFIX}${apiKey}`;
    localStorage.setItem(pendingKey, '1-session');
    const availableIndexedDB = globalThis.indexedDB;
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    try {
      // @ts-expect-error - Query params isolate the module-level database handle.
      const { recordingStore } = await import('../../src/storage/recording-store?recovery-failure');
      expect(await recordingStore.recover(apiKey)).toBeNull();
      expect(localStorage.getItem(pendingKey)).toBe('1-session');
    } finally {
      globalThis.indexedDB = availableIndexedDB;
    }
  });

  it('stores chunks and rebuilds them in index order', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?ordered-chunks');
    const apiKey = 'recording-recovery';
    const sessionId = await recordingStore.begin({
      apiKey,
      ownerEmail: ' Owner@Example.com ',
      mimeType: 'video/webm;codecs=vp9',
      hasAudio: true,
      recordingQuality: 'high',
      width: 1920,
      height: 1080,
    });
    expect(sessionId).not.toBeNull();

    await recordingStore.addChunk(
      sessionId as string,
      1,
      new Blob([new Uint8Array([3, 4])]),
      2000.4
    );
    await recordingStore.addChunk(
      sessionId as string,
      0,
      new Blob([new Uint8Array([1, 2])]),
      1000.7
    );
    localStorage.setItem(`${HEARTBEAT_KEY_PREFIX}${apiKey}`, '1');

    // @ts-expect-error - Query params simulate the page after a reload.
    const reloaded = await import('../../src/storage/recording-store?ordered-chunks-reload');
    const recovered = await reloaded.recordingStore.recover(apiKey, 'owner@example.COM');
    expect(recovered).toMatchObject({
      sessionId,
      mimeType: 'video/webm',
      durationMs: 2000.4,
      hasAudio: true,
      recordingQuality: 'high',
      width: 1920,
      height: 1080,
    });
    expect([...new Uint8Array(await recovered!.blob.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    const { buildSubmitFormData } = await import('../../src/api/submit-form');
    const { formData } = buildSubmitFormData({
      title: 'Recovered recording',
      priority: 'medium',
      metadata: {},
      media: [{ ...recovered!, source: 'recording' }],
    });
    expect(JSON.parse(formData.get('data') as string).mediaMetadata[0]).toMatchObject({
      durationMs: 2000,
      recordingQuality: 'high',
    });
  });

  it('deletes a pending recording owned by another reporter', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?owner-mismatch');
    const apiKey = 'recording-owner-mismatch';
    const sessionId = await recordingStore.begin({
      apiKey,
      ownerEmail: 'old@example.com',
      mimeType: 'video/mp4',
      hasAudio: false,
    });
    await recordingStore.addChunk(sessionId as string, 0, new Blob([new Uint8Array([1])]), 1000);
    localStorage.setItem(`${HEARTBEAT_KEY_PREFIX}${apiKey}`, '1');

    // @ts-expect-error - Query params simulate the page after a reload.
    const reloaded = await import('../../src/storage/recording-store?owner-mismatch-reload');
    expect(await reloaded.recordingStore.recover(apiKey, 'new@example.com')).toBeNull();
    expect(localStorage.getItem(`${PENDING_KEY_PREFIX}${apiKey}`)).toBeNull();
    expect(await reloaded.recordingStore.recover(apiKey, 'old@example.com')).toBeNull();
  });

  it('clears completed sessions and blocks a second recent recording', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?cleanup');
    const apiKey = 'recording-cleanup';
    const sessionId = await recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    expect(recordingStore.isStartBlocked(apiKey)).toBe(true);
    expect(
      await recordingStore.begin({ apiKey, mimeType: 'video/webm', hasAudio: false })
    ).toBeNull();

    await recordingStore.remove(apiKey, sessionId as string);
    expect(recordingStore.isStartBlocked(apiKey)).toBe(false);
    expect(await recordingStore.recover(apiKey)).toBeNull();
  });

  it('lets a new recording start over an abandoned session and still recovers it', async () => {
    const apiKey = 'recording-abandoned';
    // @ts-expect-error - Query params simulate the tab that crashed.
    const crashed = await import('../../src/storage/recording-store?abandoned-crashed');
    const abandonedId = await crashed.recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    await crashed.recordingStore.addChunk(abandonedId as string, 0, new Blob(['old']), 1000);
    localStorage.setItem(`${HEARTBEAT_KEY_PREFIX}${apiKey}`, String(Date.now() - 91 * 1000));

    // @ts-expect-error - Query params simulate a second tab that stayed open.
    const { recordingStore } = await import('../../src/storage/recording-store?abandoned-second');
    expect(recordingStore.isStartBlocked(apiKey)).toBe(false);
    const sessionId = await recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    expect(sessionId).not.toBeNull();
    expect(sessionId).not.toBe(abandonedId);
    expect(localStorage.getItem(`${PENDING_KEY_PREFIX}${apiKey}`)).toBe(sessionId);

    expect((await recordingStore.recover(apiKey))?.sessionId).toBe(abandonedId);
  });

  it('blocks a second start only while the pending session keeps a heartbeat', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?liveness');
    const apiKey = 'recording-liveness';
    await recordingStore.begin({ apiKey, mimeType: 'video/webm', hasAudio: false });
    expect(recordingStore.isStartBlocked(apiKey)).toBe(true);

    localStorage.setItem(`${HEARTBEAT_KEY_PREFIX}${apiKey}`, String(Date.now() - 89 * 1000));
    expect(recordingStore.isStartBlocked(apiKey)).toBe(true);
    localStorage.setItem(`${HEARTBEAT_KEY_PREFIX}${apiKey}`, String(Date.now() - 91 * 1000));
    expect(recordingStore.isStartBlocked(apiKey)).toBe(false);
  });

  it('released sessions stop blocking new recordings but stay recoverable', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?release');
    const apiKey = 'recording-release';
    const sessionId = await recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    await recordingStore.addChunk(sessionId as string, 0, new Blob(['clip']), 1000);

    recordingStore.release(sessionId as string);
    expect(recordingStore.isStartBlocked(apiKey)).toBe(false);
    expect((await recordingStore.recover(apiKey))?.sessionId).toBe(sessionId);

    await recordingStore.remove(apiKey, sessionId as string);
    expect(await recordingStore.recover(apiKey)).toBeNull();
  });

  it('clears the heartbeat on page hide so a reload recovers without waiting', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?pagehide');
    const apiKey = 'recording-pagehide';
    const sessionId = await recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    await recordingStore.addChunk(sessionId as string, 0, new Blob(['clip']), 1000);
    expect(localStorage.getItem(`${HEARTBEAT_KEY_PREFIX}${apiKey}`)).not.toBeNull();

    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem(`${HEARTBEAT_KEY_PREFIX}${apiKey}`)).toBeNull();
    expect(localStorage.getItem(`${PENDING_KEY_PREFIX}${apiKey}`)).toBe(sessionId);
  });

  it('does not let a duplicated tab take over a live recording', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?duplicate-original');
    const apiKey = 'recording-duplicate';
    const sessionId = await recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    await recordingStore.addChunk(sessionId as string, 0, new Blob(['clip']), 1000);
    window.sessionStorage.setItem('bugpin-recording-tab-id', 'copied-from-original');

    // @ts-expect-error - Query params simulate the duplicated tab.
    const duplicate = await import('../../src/storage/recording-store?duplicate-copy');
    let settled = false;
    const recovery = duplicate.recordingStore.recover(apiKey).then((result: unknown) => {
      settled = true;
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    expect(duplicate.recordingStore.isStartBlocked(apiKey)).toBe(true);

    await recordingStore.remove(apiKey, sessionId as string);
    void recovery;
  });

  it('waits for another tab heartbeat to expire and then recovers', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?active-owner');
    const apiKey = 'recording-active-tab';
    const sessionId = await recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    await recordingStore.addChunk(sessionId as string, 0, new Blob(['video']), 1000);
    const availableSetTimeout = globalThis.setTimeout;
    const availableDateNow = Date.now;
    let now = Date.now();
    Date.now = () => now;
    globalThis.setTimeout = ((handler: TimerHandler) => {
      now += 90 * 1000 + 20;
      if (typeof handler === 'function') handler();
      return 1;
    }) as typeof setTimeout;
    try {
      // @ts-expect-error - Query params simulate a separate tab module instance.
      const secondTabModule = await import('../../src/storage/recording-store?second-tab');
      const secondTabStore = secondTabModule.recordingStore;
      expect((await secondTabStore.recover(apiKey))?.sessionId).toBe(sessionId);
    } finally {
      globalThis.setTimeout = availableSetTimeout;
      Date.now = availableDateNow;
    }
  });

  it('does not accept chunk writes after cleanup starts', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?cleanup-race');
    const apiKey = 'recording-cleanup-race';
    const sessionId = await recordingStore.begin({
      apiKey,
      mimeType: 'video/webm',
      hasAudio: false,
    });
    const firstWrite = recordingStore.addChunk(sessionId as string, 0, new Blob(['first']), 1000);
    const removal = recordingStore.remove(apiKey, sessionId as string);
    await recordingStore.addChunk(sessionId as string, 1, new Blob(['late']), 2000);
    await Promise.all([firstWrite, removal]);

    expect(await countRecords('sessions')).toBe(0);
    expect(await countRecords('chunks')).toBe(0);
  });

  it('expires abandoned recording sessions and chunks after seven days', async () => {
    const oldSessionId = `${Date.now() - 8 * 24 * 60 * 60 * 1000}-expired`;
    await putRecord('sessions', {
      id: oldSessionId,
      apiKey: 'recording-expiry',
      mimeType: 'video/webm',
      startedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
      hasAudio: false,
    });
    await putRecord('chunks', {
      id: `${oldSessionId}:0`,
      sessionId: oldSessionId,
      index: 0,
      blob: new Blob(['expired']),
      durationMs: 1000,
    });
    localStorage.setItem(STORAGE_USED_KEY, 'true');

    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?expiry');
    expect(await recordingStore.expire()).toBe(true);
    expect(await countRecords('sessions')).toBe(0);
    expect(await countRecords('chunks')).toBe(0);
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBeNull();
  });

  it('checks both stores in one snapshot before clearing the storage flag', async () => {
    localStorage.setItem(STORAGE_USED_KEY, 'true');
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?empty-check');
    const count = spyOn(IDBObjectStore.prototype, 'count');
    try {
      expect(await recordingStore.expire()).toBe(false);
      const [sessions, chunks] = count.mock.contexts as IDBObjectStore[];
      expect(sessions.transaction).toBeDefined();
      expect(chunks.transaction).toBe(sessions.transaction);
      expect(localStorage.getItem(STORAGE_USED_KEY)).toBeNull();
    } finally {
      count.mockRestore();
    }
  });

  it('scans fresh recordings without opening a write transaction', async () => {
    const id = `${Date.now()}-fresh`;
    await putRecord('sessions', { id, apiKey: 'fresh', startedAt: new Date().toISOString() });
    await putRecord('chunks', { id: `${id}:0`, sessionId: id, index: 0, blob: new Blob(['clip']) });
    localStorage.setItem(STORAGE_USED_KEY, 'true');
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?fresh-scan');
    const transaction = spyOn(IDBDatabase.prototype, 'transaction');
    try {
      expect(await recordingStore.expire()).toBe(false);
      expect(transaction.mock.calls).toEqual([[['sessions', 'chunks'], 'readonly']]);
    } finally {
      transaction.mockRestore();
    }
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBe('true');
  });

  it('rechecks a heartbeat renewed between the scan and deletion', async () => {
    const id = '1-renewed';
    const apiKey = 'renewed';
    await putRecord('sessions', { id, apiKey, startedAt: new Date(1).toISOString() });
    await putRecord('chunks', { id: `${id}:0`, sessionId: id, index: 0, blob: new Blob(['keep']) });
    localStorage.setItem(STORAGE_USED_KEY, 'true');
    localStorage.setItem(PENDING_KEY_PREFIX + apiKey, id);
    localStorage.setItem(HEARTBEAT_KEY_PREFIX + apiKey, '1');
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?renewed');
    const original = IDBDatabase.prototype.transaction;
    const transaction = spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      stores,
      mode
    ) {
      if (mode === 'readwrite')
        localStorage.setItem(HEARTBEAT_KEY_PREFIX + apiKey, String(Date.now()));
      return original.call(this, stores, mode);
    });
    try {
      expect(await recordingStore.expire()).toBe(false);
      expect(recordingStore.isStartBlocked(apiKey)).toBe(true);
    } finally {
      transaction.mockRestore();
    }
    expect(await countRecords('sessions')).toBe(1);
    expect(await countRecords('chunks')).toBe(1);
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBe('true');
  });

  it('restores the storage flag even if the writer still reads a stale value after expiry', async () => {
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?queued');
    const apiKey = 'queued';
    const start = recordingStore.begin({ apiKey, mimeType: 'video/webm', hasAudio: false });
    localStorage.removeItem(STORAGE_USED_KEY);
    const getItem = localStorage.getItem.bind(localStorage);
    const staleRead = spyOn(window.Storage.prototype, 'getItem').mockImplementation((key) =>
      key === STORAGE_USED_KEY ? 'true' : getItem(key)
    );
    const id = await start.finally(() => staleRead.mockRestore());
    expect(id).not.toBeNull();
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBe('true');
    expect(localStorage.getItem(PENDING_KEY_PREFIX + apiKey)).toBe(id);
    expect(recordingStore.isStartBlocked(apiKey)).toBe(true);
  });

  it('rechecks stale ranges in a single write transaction without reading video values', async () => {
    const apiKey = 'batch';
    const id = '1-expired';
    await putRecord('sessions', { id, apiKey, startedAt: new Date(1).toISOString() });
    for (let index = 0; index < 60; index++) {
      await putRecord('chunks', {
        id: `${id}:${index}`,
        sessionId: id,
        index,
        blob: new Blob(['clip']),
      });
    }
    localStorage.setItem(STORAGE_USED_KEY, 'true');
    localStorage.setItem(PENDING_KEY_PREFIX + apiKey, id);
    localStorage.setItem(HEARTBEAT_KEY_PREFIX + apiKey, '1');

    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?batch');
    const transaction = spyOn(IDBDatabase.prototype, 'transaction');
    const getAll = spyOn(IDBObjectStore.prototype, 'getAll');
    const remove = spyOn(IDBObjectStore.prototype, 'delete');
    try {
      expect(await recordingStore.expire()).toBe(true);
      expect(transaction.mock.calls.filter(([, mode]) => mode === 'readwrite')).toEqual([
        [['sessions', 'chunks'], 'readwrite'],
      ]);
      expect(getAll).toHaveBeenCalledTimes(2);
      expect(remove).toHaveBeenCalledTimes(2);
    } finally {
      transaction.mockRestore();
      getAll.mockRestore();
      remove.mockRestore();
    }
    expect(await countRecords('sessions')).toBe(0);
    expect(await countRecords('chunks')).toBe(0);
    expect(localStorage.getItem(PENDING_KEY_PREFIX + apiKey)).toBeNull();
    expect(localStorage.getItem(HEARTBEAT_KEY_PREFIX + apiKey)).toBeNull();
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBeNull();
  });

  it('expires invalid dates and stale orphans while keeping fresh orphans and recoverable media', async () => {
    const now = Date.now();
    const id = `${now}-fresh`;
    const invalid = `${now}-invalid`;
    const orphan = `${now}-orphan`;
    await putRecord('sessions', {
      id,
      apiKey: 'mixed',
      startedAt: new Date(now).toISOString(),
      mimeType: 'video/webm',
    });
    await putRecord('sessions', { id: invalid, apiKey: 'mixed', startedAt: 'bad-date' });
    for (const sessionId of [id, invalid, orphan, 'invalid-orphan', '1-orphan']) {
      await putRecord('chunks', {
        id: `${sessionId}:0`,
        sessionId,
        index: 0,
        durationMs: 1000,
        blob: new Blob([sessionId]),
      });
    }
    localStorage.setItem(STORAGE_USED_KEY, 'true');
    localStorage.setItem(PENDING_KEY_PREFIX + 'mixed', id);
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?mixed');
    expect(await recordingStore.expire()).toBe(true);
    expect(await recordingStore.expire()).toBe(false);
    expect(await countRecords('sessions')).toBe(1);
    expect(await countRecords('chunks')).toBe(2);
    expect(localStorage.getItem(PENDING_KEY_PREFIX + 'mixed')).toBe(id);
    expect(await (await recordingStore.recover('mixed'))?.blob.text()).toBe(id);
    await recordingStore.remove('mixed', id);
    expect(await recordingStore.expire()).toBe(false);
    expect(await countRecords('chunks')).toBe(1);
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBe('true');
  });

  it('keeps an active recording in another tab even if its timestamps look expired', async () => {
    const id = '1-active';
    const apiKey = 'active-expiry';
    await putRecord('sessions', { id, apiKey, startedAt: new Date(1).toISOString() });
    await putRecord('chunks', { id: `${id}:0`, sessionId: id, index: 0, blob: new Blob(['clip']) });
    localStorage.setItem(STORAGE_USED_KEY, 'true');
    localStorage.setItem(PENDING_KEY_PREFIX + apiKey, id);
    localStorage.setItem(HEARTBEAT_KEY_PREFIX + apiKey, String(Date.now()));
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?active-expiry');
    expect(await recordingStore.expire()).toBe(false);
    expect(recordingStore.isStartBlocked(apiKey)).toBe(true);
    expect(await countRecords('sessions')).toBe(1);
    expect(await countRecords('chunks')).toBe(1);
    localStorage.setItem(HEARTBEAT_KEY_PREFIX + apiKey, '1');
    expect(await recordingStore.expire()).toBe(true);
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBeNull();
  });

  it('keeps recovery flags when expiry cannot read the chunk keys', async () => {
    const id = '1-retry';
    const apiKey = 'retry';
    await putRecord('sessions', { id, apiKey, startedAt: new Date(1).toISOString() });
    localStorage.setItem(STORAGE_USED_KEY, 'true');
    localStorage.setItem(PENDING_KEY_PREFIX + apiKey, id);
    localStorage.setItem(HEARTBEAT_KEY_PREFIX + apiKey, '1');
    // @ts-expect-error - Query params isolate the module-level database handle.
    const { recordingStore } = await import('../../src/storage/recording-store?retry');
    const read = spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementationOnce(() => {
      throw new DOMException('Storage unavailable', 'UnknownError');
    });
    try {
      expect(await recordingStore.expire()).toBe(false);
    } finally {
      read.mockRestore();
    }
    expect(await countRecords('sessions')).toBe(1);
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBe('true');
    expect(localStorage.getItem(PENDING_KEY_PREFIX + apiKey)).toBe(id);
    expect(localStorage.getItem(HEARTBEAT_KEY_PREFIX + apiKey)).toBe('1');
    expect(await recordingStore.expire()).toBe(true);
    expect(localStorage.getItem(STORAGE_USED_KEY)).toBeNull();
  });
});
