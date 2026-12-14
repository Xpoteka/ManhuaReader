/**
 * Secret taps (1.31.0): tapping the same thing quickly several times in a row, like Android's build number.
 * Each tap has to come within `gap` of the one before, or the count starts again.
 */
export const SECRET_TAPS = 7;
export const TAP_GAP_MS = 1_000;

/** The taps so far after one more at `now` (ms), and whether that one was the last needed (the count then starts again). */
export function tap(taps: readonly number[], now: number, need = SECRET_TAPS, gap = TAP_GAP_MS): { taps: number[]; unlocked: boolean } {
  const last = taps[taps.length - 1];
  const run = last !== undefined && now - last <= gap && now >= last ? [...taps, now] : [now];
  return run.length >= need ? { taps: [], unlocked: true } : { taps: run, unlocked: false };
}
