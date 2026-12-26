import { strict as assert } from 'node:assert';
import type { Browser } from 'playwright-core';

export async function checkRecordingExpiry(browser: Browser, script: string) {
  const context = await browser.newContext();
  try {
    await context.route('https://widget.test/**', (route) =>
      route.fulfill(
        route.request().url().endsWith('/store.js')
          ? { contentType: 'text/javascript', body: script }
          : { contentType: 'text/html', body: '<!doctype html>' }
      )
    );
    await context.clock.setFixedTime(new Date('2026-01-01T00:00:00Z'));
    const openTab = async () => {
      const page = await context.newPage();
      await page.goto('https://widget.test/');
      return page.evaluateHandle(async (url) => {
        const module: typeof import('../../src/storage/recording-store') = await import(url);
        return module.recordingStore;
      }, 'https://widget.test/store.js');
    };
    const [writer, cleaner] = await Promise.all([openTab(), openTab()]);
    const activeId = await writer.evaluate(async (store) => {
      const input = { apiKey: 'project', mimeType: 'video/webm', hasAudio: false };
      const stale = await store.begin(input);
      if (!stale) throw new Error('Failed to start abandoned recording');
      await store.addChunk(stale, 0, new Blob(['expired']), 1000);
      store.release(stale);
      const active = await store.begin(input);
      if (!active) throw new Error('Failed to start active recording');
      await store.addChunk(active, 0, new Blob(['first']), 1000);
      return active;
    });

    // Both timestamps look expired. Only the writer's pending session is live.
    await context.clock.setFixedTime(new Date('2026-01-09T00:00:00Z'));
    await writer.evaluate((store, id) => store.touch(id), activeId);
    const [first, second] = await Promise.all([
      cleaner.evaluate((store) => store.expire()),
      writer.evaluate((store) => store.expire()),
      writer.evaluate((store, id) => store.addChunk(id, 1, new Blob(['second']), 2000), activeId),
    ]);
    assert.notEqual(first, second, 'Exactly one tab should expire the abandoned recording');
    assert.ok(await cleaner.evaluate((store) => store.isStartBlocked('project')));
    await writer.evaluate((store, id) => store.release(id), activeId);
    const recovered = await cleaner.evaluate(async (store) => {
      const result = await store.recover('project');
      return {
        id: result?.sessionId,
        text: await result?.blob.text(),
        used: localStorage.getItem('bugpin-recording-storage-used'),
      };
    });
    assert.deepEqual(recovered, { id: activeId, text: 'firstsecond', used: 'true' });
    const empty = await cleaner.evaluate(async (store, id) => {
      await store.remove('project', id);
      return (await store.recover('project')) === null;
    }, activeId);
    assert.ok(empty, 'The abandoned recording should no longer be recoverable');
    console.log('Concurrent expiry kept the active recording across two tabs.');
  } finally {
    await context.close();
  }
}
