/**
 * Timing marks (1.46.0): how long after a tap something is on the screen. Only in development and in test
 * builds (EXPO_PUBLIC_TIMING=1); they stay on the device: read them in the log ("[timing] ...") or, on the
 * web, in `globalThis.__timing`. A normal build does nothing here.
 */
export const TIMING = __DEV__ || process.env.EXPO_PUBLIC_TIMING === '1';

export type Mark = { what: string; ms: number; at: number };

const KEEP = 200;
const marks: Mark[] = [];
const started = Date.now();
let tap = started;
let said = new Set<string>();

if (TIMING) (globalThis as { __timing?: Mark[] }).__timing = marks;

/** A finger went down (or a key): what shows next is measured from here. */
export function tapped(now = Date.now()): void {
  if (!TIMING) return;
  tap = now;
  said = new Set();
}

/** `what` is on the screen: once for each tap, the first time. */
export function shown(what: string, now = Date.now()): void {
  if (!TIMING || said.has(what)) return;
  said.add(what);
  marks.push({ what, ms: now - tap, at: now });
  if (marks.length > KEEP) marks.shift();
  console.log(`[timing] ${what} ${now - tap}`);
}

/** The marks so far, for tests. */
export const timings = (): readonly Mark[] => marks;
