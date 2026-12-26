import { openDB } from 'idb';
import { getPendingCount, nextRecovery, saveRecovery } from '../../src/storage/report-buffer';

async function checkRecovery() {
  const draft = {
    submissionId: 'draft',
    apiKey: 'key',
    serverUrl: 'https://example.com',
    createdAt: '2026-01-01T00:00:00Z',
    retryCount: 0,
    recoverUntil: Number.MAX_SAFE_INTEGER,
  };
  await saveRecovery({ ...draft, id: 'a', recoverUntil: 0 });
  await saveRecovery({ ...draft, id: 'b' });

  const other = await openDB('bugpin-reports');
  const open = IDBIndex.prototype.openCursor;
  const next = () => nextRecovery(draft.apiKey, draft.serverUrl);
  let abort = true;
  let write: Promise<unknown> | undefined;
  try {
    IDBIndex.prototype.openCursor = function (...args) {
      const request = open.apply(this, args);
      request.addEventListener('success', () => {
        if (abort && request.result?.primaryKey === 'b') request.transaction?.abort();
        if (!abort && request.result?.primaryKey === 'a') {
          // A second connection replaces the later draft while recovery scans the expired prefix.
          write = other.put('pending-reports', {
            ...draft,
            id: 'b',
            ownerEmail: 'other@example.com',
          });
        }
      });
      return request;
    };

    if ((await next()) || (await getPendingCount()) !== 2)
      throw new Error('An aborted cursor returned a draft or deleted the expired prefix');

    abort = false;
    if ((await next())?.id !== 'b' || !write)
      throw new Error('Recovery did not use one snapshot across tied timestamps');
    await write;
    if ((await next()) || (await getPendingCount()) !== 1)
      throw new Error('The next lookup missed the concurrent write or expiry cleanup');
  } finally {
    IDBIndex.prototype.openCursor = open;
    other.close();
  }
}

checkRecovery().then(
  () => document.documentElement.setAttribute('data-result', 'passed'),
  (error) => document.documentElement.setAttribute('data-error', String(error))
);
