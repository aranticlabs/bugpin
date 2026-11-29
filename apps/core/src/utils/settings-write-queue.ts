function createSerialQueue() {
  let tail: Promise<void> = Promise.resolve();
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    const previous = tail;
    let release = () => {};
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await task();
    } finally {
      release();
    }
  };
}

/**
 * Instance settings, project settings and workflow writes validate against the state they read,
 * and a project workflow is checked against the global one, so these writes run one at a time.
 * Report writes that set a status, priority or channel take the same turn, since they rely on
 * those settings.
 * The queue is not reentrant: a queued task must not queue another one and wait for it.
 */
export const runSettingsWrite = createSerialQueue();
