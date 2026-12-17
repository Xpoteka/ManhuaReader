/**
 * Small helpers for work that waits: a time limit on a promise, signals that end together, waits that
 * a signal ends early, trying again with backoff, and a lock that runs steps one after another.
 */
import { t } from '@/shared/i18n/i18n';

/** What `withTimeout` and a timed-out request reject with. */
export class TimeoutError extends Error {
  constructor(message: string = t('Timed out')) {
    super(message);
    this.name = 'TimeoutError';
  }
}

/**
 * `promise`, or a TimeoutError once `ms` have passed without an answer. The work itself goes on (a
 * promise can't be stopped): use it where waiting longer is worse than not knowing (saving the place
 * in a chapter while the app leaves the screen).
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message?: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** A signal that aborts when any of `signals` does (AbortSignal.any where the platform has it). */
export function anySignal(signals: (AbortSignal | undefined | null)[]): AbortSignal {
  const list = signals.filter((s): s is AbortSignal => !!s);
  if (list.length === 1) return list[0];
  const native = (AbortSignal as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (typeof native === 'function') return native.call(AbortSignal, list);
  const ctl = new AbortController();
  for (const s of list) {
    if (s.aborted) {
      ctl.abort(s.reason);
      return ctl.signal;
    }
  }
  const onAbort = (e: Event) => {
    ctl.abort((e.target as AbortSignal).reason);
    for (const s of list) s.removeEventListener('abort', onAbort);
  };
  for (const s of list) s.addEventListener('abort', onAbort);
  return ctl.signal;
}

/**
 * A signal that aborts after `ms`, or earlier with `signal` (the caller's). `timedOut()` tells the two
 * apart; `clear()` stops the clock once the work is done.
 */
export function timeoutSignal(ms: number, signal?: AbortSignal | null): { signal: AbortSignal; timedOut: () => boolean; clear: () => void } {
  const clock = new AbortController();
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
    clock.abort(new TimeoutError());
  }, ms);
  return { signal: anySignal([signal, clock.signal]), timedOut: () => fired, clear: () => clearTimeout(timer) };
}

/** Waits `ms`; rejects with the signal's reason when it aborts first. */
export function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error(t('Cancelled')));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error(t('Cancelled')));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export type RetryOptions = {
  /** Tries in all (the first one included). */
  attempts: number;
  /** The wait before the second try; it doubles before each one after. */
  delayMs: number;
  /** No more tries once this aborts. */
  signal?: AbortSignal | null;
  /** False: the error is final (a 404), don't try again. */
  shouldRetry?: (e: unknown) => boolean;
  /** How to wait (tests). */
  wait?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
};

/** Runs `work` until it succeeds, at most `attempts` times, with a growing wait in between. */
export async function retry<T>(work: (attempt: number) => Promise<T>, { attempts, delayMs, signal, shouldRetry, wait = sleep }: RetryOptions): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work(attempt);
    } catch (e) {
      if (attempt >= attempts || signal?.aborted || (shouldRetry && !shouldRetry(e))) throw e;
      await wait(delayMs * 2 ** (attempt - 1), signal);
    }
  }
}

/**
 * A lock: each step given to it starts after the one before has finished (or failed), so steps that
 * read, change and write the same thing never overwrite each other.
 */
export function createMutex(): <T>(step: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(step: () => Promise<T>) => {
    const run = tail.then(step, step);
    tail = run.catch(() => undefined);
    return run;
  };
}
