/**
 * How often the metadata sites are asked, and who goes first (1.13.0).
 *
 * Each site has a bucket of tokens: one comes back every `gapMs`, up to `burst` of them, and a request
 * takes one. What nobody is waiting for ("idle": the look-up queue, the warm-up of people's pages) only
 * takes a token from a full bucket, so it runs at the steady pace the site allows and leaves the rest of
 * the bucket for what somebody is waiting for ("now": the page they opened) or about to open ("soon":
 * the people of the series they are looking at). Those go first, and without waiting for a gap.
 *
 * Before 1.13.0 every request stood in one line with a fixed gap, so a page somebody opened waited behind
 * the background queue, two seconds a request.
 */

export type Urgency = 'now' | 'soon' | 'idle';

/** A request's place in the line; `urgency` may be raised while it waits (somebody opened the page). */
export type Ticket = { urgency: Urgency };

const RANK: Record<Urgency, number> = { now: 0, soon: 1, idle: 2 };

/** Whether `a` goes before `b`. */
export function moreUrgent(a: Urgency, b: Urgency): boolean {
  return RANK[a] < RANK[b];
}

type Waiter = { ticket: Ticket; seq: number; go: () => void };

export class Throttle {
  private gapMs: number;
  private burst: number;
  private tokens: number;
  private at = Date.now();
  private pausedUntil = 0;
  private line: Waiter[] = [];
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /**
   * `gapMs` 0: no limit (the tests). `start`: the tokens in the bucket at first. A server that was just
   * restarted doesn't know what the one before it used of the site's count, so it starts with less than
   * a full bucket.
   */
  constructor(gapMs: number, burst = 1, start = burst) {
    this.gapMs = gapMs;
    this.burst = Math.max(1, burst);
    this.tokens = Math.min(this.burst, Math.max(0, start));
  }

  /** Tokens a request leaves in the bucket for the more urgent ones. */
  private spare(u: Urgency): number {
    if (u === 'now') return 0;
    if (u === 'soon') return Math.min(2, this.burst - 1);
    return this.burst - 1;
  }

  /** Resolves when this request may go. */
  wait(who: Urgency | Ticket = 'idle'): Promise<void> {
    if (this.gapMs <= 0) return Promise.resolve();
    const ticket = typeof who === 'string' ? { urgency: who } : who;
    return new Promise((go) => {
      this.line.push({ ticket, seq: this.seq++, go });
      this.pump();
    });
  }

  /** The site said "too many requests": nothing goes for `ms`, and the bucket starts empty after it. */
  pause(ms: number): void {
    if (this.gapMs <= 0) return;
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
    this.tokens = 0;
    this.at = this.pausedUntil;
    this.pump();
  }

  /** Looks at the line again (a ticket became more urgent). */
  nudge(): void {
    if (this.line.length) this.pump();
  }

  /**
   * What the site says is left of its own count (AniList sends it with every answer): others use the same
   * count (ManhuaScraper on the same network, a browser), so the bucket never holds more than the site has
   * left, less two.
   */
  observe(remaining: number): void {
    if (this.gapMs <= 0 || !Number.isFinite(remaining)) return;
    this.refill(Date.now());
    this.tokens = Math.min(this.tokens, Math.max(0, remaining - 2));
  }

  private refill(now: number): void {
    if (now <= this.at) return;
    this.tokens = Math.min(this.burst, this.tokens + (now - this.at) / this.gapMs);
    this.at = now;
  }

  private pump(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const now = Date.now();
    let waitMs = 0;
    if (now < this.pausedUntil) waitMs = this.pausedUntil - now;
    else {
      this.refill(now);
      this.line.sort((a, b) => RANK[a.ticket.urgency] - RANK[b.ticket.urgency] || a.seq - b.seq);
      while (this.line.length) {
        const need = 1 + this.spare(this.line[0].ticket.urgency);
        // (a hair of slack: the timer below may fire a millisecond early)
        if (this.tokens + 1e-3 < need) {
          waitMs = Math.ceil((need - this.tokens) * this.gapMs);
          break;
        }
        this.tokens = Math.max(0, this.tokens - 1);
        this.line.shift()!.go();
      }
    }
    if (this.line.length) {
      this.timer = setTimeout(() => this.pump(), Math.max(1, waitMs));
      this.timer.unref?.();
    }
  }
}

/** Runs at most `limit` of the given jobs at a time; the others wait their turn. */
export class Gate {
  private limit: number;
  private running = 0;
  private line: (() => void)[] = [];

  constructor(limit: number) {
    this.limit = Math.max(1, limit);
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.running >= this.limit) await new Promise<void>((go) => this.line.push(go));
    this.running++;
    try {
      return await job();
    } finally {
      this.running--;
      this.line.shift()?.();
    }
  }
}
