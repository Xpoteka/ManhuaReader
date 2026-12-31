/**
 * The pictures fetched ahead of the page being read (1.52.0): a short line that is planned anew each time
 * something changes, so what is asked for next is always what is read next. A picture counts as here only
 * once it has arrived; one that failed is tried again after a while (model/pictureRetry.ts).
 */
import { retryDelay } from '../model/pictureRetry';
import type { PageSource } from './pageSource';
import { fetchAhead } from './pictureLoads';

/** Fetched at the same time. */
const PARALLEL = 3;
/**
 * Android asks a server for 5 pictures at a time, and one that hangs can't be stopped from here. Hung ones
 * are replaced only up to this many in all, so a page on the screen always gets through.
 */
const MOST = 4;

export type AheadState = 'free' | 'busy' | 'resting' | 'failed';

export class PrefetchLine {
  private line: PageSource[] = [];
  private busy = new Set<string>();
  private hung = 0;
  private failures = new Map<string, { times: number; until: number }>();
  private stopped = false;
  private onArrived: (uri: string) => void = () => {};
  private onSettled: () => void = () => {};

  /** `onArrived`: a picture is on the device. `onSettled`: one arrived or failed, time to plan again. */
  listen(onArrived: (uri: string) => void, onSettled: () => void): void {
    this.onArrived = onArrived;
    this.onSettled = onSettled;
  }

  state(uri: string): AheadState {
    if (this.busy.has(uri)) return 'busy';
    const f = this.failures.get(uri);
    if (!f) return 'free';
    if (f.until === Infinity) return 'failed';
    return Date.now() < f.until ? 'resting' : 'free';
  }

  /** These are wanted next, in this order; what waited before and is not among them is dropped. Returns how many were started. */
  want(next: PageSource[]): number {
    this.stopped = false;
    this.line = next.filter((s) => this.state(s.uri) === 'free');
    return this.start();
  }

  get active(): number {
    return this.busy.size;
  }

  /** How long until a picture that failed may be tried again (ms), or null. */
  nextTry(): number | null {
    let at = Infinity;
    for (const f of this.failures.values()) at = Math.min(at, f.until);
    return at === Infinity ? null : Math.max(0, at - Date.now());
  }

  /** Something did arrive: what was given up may be tried again. */
  revive(): void {
    for (const [uri, f] of this.failures) if (f.until === Infinity) this.failures.delete(uri);
  }

  /** The connection is back: failures so far don't count. */
  forgive(): void {
    this.failures.clear();
  }

  stop(): void {
    this.stopped = true;
    this.line = [];
  }

  private start(): number {
    let started = 0;
    while (this.line.length && this.busy.size < PARALLEL && this.busy.size + this.hung < MOST) {
      const src = this.line.shift()!;
      started++;
      this.busy.add(src.uri);
      const onHung = (settled: Promise<unknown>) => {
        this.hung++;
        void settled.then(() => {
          this.hung--;
          if (!this.stopped) this.onSettled();
        });
      };
      void fetchAhead(src, onHung).then((ok) => {
        this.busy.delete(src.uri);
        if (ok) {
          this.failures.delete(src.uri);
          this.onArrived(src.uri);
        } else {
          const times = (this.failures.get(src.uri)?.times ?? 0) + 1;
          const wait = retryDelay(times);
          this.failures.set(src.uri, { times, until: wait === null ? Infinity : Date.now() + wait });
        }
        if (this.stopped) return;
        this.start();
        this.onSettled();
      });
    }
    return started;
  }
}
