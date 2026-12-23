/**
 * Activity-reset screen wake lock controller (docs/resilient-reading-paper.md §3.5 / B8).
 *
 * Holding `activateKeepAwakeAsync` indefinitely drains a phone overnight if the reader falls asleep
 * mid-chapter. This keeps the screen awake while actively reading and releases the wake lock after
 * `idleMs` (default 4 minutes) without interaction, re-activating on the next scroll or tap.
 */
export const DEFAULT_IDLE_WAKE_MS = 4 * 60_000;

export class IdleWakeController {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private disposed = false;

  constructor(
    private readonly onActivate: () => void,
    private readonly onDeactivate: () => void,
    private readonly idleMs = DEFAULT_IDLE_WAKE_MS,
  ) {}

  /** Call on open and on every reading gesture (scroll, tap, page turn). */
  touch(): void {
    if (this.disposed) return;
    if (!this.active) {
      this.active = true;
      this.onActivate();
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.active) {
        this.active = false;
        this.onDeactivate();
      }
    }, this.idleMs);
  }

  /** Whether the wake lock is currently held. */
  isActive(): boolean {
    return this.active;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.active) {
      this.active = false;
      this.onDeactivate();
    }
  }
}
