/** Pull to refresh: how far a pull has to go (1.21.0). PullToRefresh listens to the finger, RefreshMark draws it. */

/** The browser: the finger's way down counts half (the pull feels heavier than the page), up to this much (room for the spirit, PEEK_AT). */
const WEB_DAMPING = 0.5;
const WEB_MAX = 176;
/** The browser: how far the damped pull has to go before letting go loads again. */
export const WEB_THRESHOLD = 64;
/** iPhone and iPad: how far the list has to be pulled past its top (the list's own rubber band damps the finger). */
export const IOS_THRESHOLD = 72;

/** The browser: the pull as RefreshMark wants it (1 is far enough), from how far down the finger went. */
export function webPull(dy: number): number {
  if (dy <= 0) return 0;
  return Math.min(WEB_MAX, dy * WEB_DAMPING) / WEB_THRESHOLD;
}

/**
 * The browser: what a finger's move at the top of a list is. `pulling` says whether this touch already is a
 * pull. A move down that is not mostly sideways is a pull; a move up ends it ('stop'), and so does a move
 * that is mostly sideways before the pull began (a row of covers is being swiped). Back at the start is 'rest'.
 */
export function webMove(dx: number, dy: number, pulling: boolean): 'pull' | 'rest' | 'stop' {
  if (dy < 0) return 'stop';
  if (!pulling && Math.abs(dx) > dy) return 'stop';
  return dy === 0 ? 'rest' : 'pull';
}

/** iPhone and iPad: the pull from where the list is scrolled to (`y` under 0 is past its top). */
export function iosPull(y: number, insetTop = 0): number {
  const past = -(y + insetTop);
  return past <= 0 ? 0 : past / IOS_THRESHOLD;
}

/** How far under a list's top edge the sign sits so the status bar doesn't cover it: `listTop` is where the list starts on the screen. */
export function markTop(safeTop: number, listTop: number): number {
  return Math.max(0, Math.round(safeTop - listTop));
}

/**
 * Pulled too far (1.31.0): this far past "far enough", a little ink spirit peeks down from the top (Home's
 * easter egg). 1.32.0: two and a half times far enough (was one and a half), so an ordinary pull never meets it.
 */
export const PEEK_AT = 2.5;

/** Whether a pull this long (as RefreshMark gets it) is long enough for the spirit to peek. */
export function peeks(amount: number): boolean {
  return amount >= PEEK_AT;
}
