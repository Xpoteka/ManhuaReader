import { afterEach, describe, expect, it, vi } from 'vitest';

import { anySignal, createMutex, retry, sleep, TimeoutError, timeoutSignal, withTimeout } from './async';

afterEach(() => vi.useRealTimers());

describe('withTimeout', () => {
  it('gives the answer when it comes in time', async () => {
    await expect(withTimeout(Promise.resolve(4), 50)).resolves.toBe(4);
  });

  it('passes on the promise’s own error', async () => {
    await expect(withTimeout(Promise.reject(new Error('nope')), 50)).rejects.toThrow('nope');
  });

  it('rejects with a TimeoutError when the promise takes too long', async () => {
    vi.useFakeTimers();
    const slow = new Promise<number>(() => {});
    const raced = withTimeout(slow, 1000);
    const check = expect(raced).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await check;
  });

  it('leaves no timer behind once the promise settles', async () => {
    vi.useFakeTimers();
    await withTimeout(Promise.resolve(1), 1000);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('anySignal', () => {
  it.each([
    ['AbortSignal.any', true],
    ['the fallback', false],
  ])('aborts when one of the signals does (%s)', (_name, native) => {
    const any = (AbortSignal as { any?: unknown }).any;
    if (!native) (AbortSignal as { any?: unknown }).any = undefined;
    try {
      const a = new AbortController();
      const b = new AbortController();
      const both = anySignal([a.signal, b.signal, undefined]);
      expect(both.aborted).toBe(false);
      b.abort(new Error('b'));
      expect(both.aborted).toBe(true);
      expect((both.reason as Error).message).toBe('b');
      const already = new AbortController();
      already.abort();
      expect(anySignal([already.signal]).aborted).toBe(true);
    } finally {
      (AbortSignal as { any?: unknown }).any = any;
    }
  });
});

describe('timeoutSignal', () => {
  it('aborts after the time and says it timed out', async () => {
    vi.useFakeTimers();
    const tm = timeoutSignal(100);
    expect(tm.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(tm.signal.aborted).toBe(true);
    expect(tm.timedOut()).toBe(true);
  });

  it('follows the caller’s signal, without calling it a timeout', () => {
    const caller = new AbortController();
    const tm = timeoutSignal(10_000, caller.signal);
    caller.abort();
    expect(tm.signal.aborted).toBe(true);
    expect(tm.timedOut()).toBe(false);
    tm.clear();
  });
});

describe('sleep', () => {
  it('ends early with the signal', async () => {
    const c = new AbortController();
    const s = sleep(10_000, c.signal);
    c.abort(new Error('stop'));
    await expect(s).rejects.toThrow('stop');
  });
});

describe('retry', () => {
  it('tries again with growing waits, then gives up with the last error', async () => {
    const waits: number[] = [];
    const work = vi.fn(async () => {
      throw new Error(`try ${work.mock.calls.length}`);
    });
    await expect(retry(work, { attempts: 3, delayMs: 100, wait: async (ms) => void waits.push(ms) })).rejects.toThrow('try 3');
    expect(work).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([100, 200]);
  });

  it('stops at the first success', async () => {
    let n = 0;
    const answer = await retry(
      async () => {
        if (++n < 2) throw new Error('flaky');
        return 'ok';
      },
      { attempts: 3, delayMs: 0 },
    );
    expect(answer).toBe('ok');
    expect(n).toBe(2);
  });

  it('never tries again once the signal is aborted, or when the error is not worth it', async () => {
    const c = new AbortController();
    const work = vi.fn(async () => {
      c.abort();
      throw new Error('aborted');
    });
    await expect(retry(work, { attempts: 3, delayMs: 0, signal: c.signal })).rejects.toThrow('aborted');
    expect(work).toHaveBeenCalledTimes(1);

    const fatal = vi.fn(async () => {
      throw new Error('fatal');
    });
    await expect(retry(fatal, { attempts: 3, delayMs: 0, shouldRetry: () => false })).rejects.toThrow('fatal');
    expect(fatal).toHaveBeenCalledTimes(1);
  });
});

describe('createMutex', () => {
  it('runs read-modify-write steps one after another, even when one fails', async () => {
    const lock = createMutex();
    let value = 0;
    const log: string[] = [];
    const step = (name: string, fail = false) =>
      lock(async () => {
        const read = value;
        log.push(`${name} start`);
        await new Promise((r) => setTimeout(r, 5));
        if (fail) throw new Error(name);
        value = read + 1;
        log.push(`${name} end`);
      });
    const results = await Promise.allSettled([step('a'), step('b', true), step('c')]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(value).toBe(2);
    expect(log).toEqual(['a start', 'a end', 'b start', 'c start', 'c end']);
  });

  it('gives back what the step returns', async () => {
    const lock = createMutex();
    await expect(lock(async () => 7)).resolves.toBe(7);
  });
});
