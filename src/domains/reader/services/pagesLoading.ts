/**
 * Whether the reader is waiting for pages right now (1.52.0): on the screen, or the ones just ahead.
 * Automatic saving holds back meanwhile (hooks/downloads.tsx): it would take the connection, and the
 * server's time, from the page somebody looks at.
 */
let loading = false;
const listeners = new Set<() => void>();

export const pagesLoading = (): boolean => loading;

export function setPagesLoading(now: boolean): void {
  if (now === loading) return;
  loading = now;
  for (const l of [...listeners]) l();
}

export function subscribePagesLoading(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Resolves once no page is waited for (or `signal` aborts). */
export function pagesSettled(signal?: AbortSignal): Promise<void> {
  if (!loading || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      unsubscribe();
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const unsubscribe = subscribePagesLoading(() => {
      if (!loading) done();
    });
    signal?.addEventListener('abort', done, { once: true });
  });
}
