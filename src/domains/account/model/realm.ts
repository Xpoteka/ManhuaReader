/**
 * The cultivation realm (1.31.0), an easter egg behind seven taps on the app's version in Settings, About:
 * the reader's realm from the chapters they have read, as in the cultivation stories they read.
 */
export type RealmKey = 'mortal' | 'qi' | 'foundation' | 'core' | 'soul' | 'ascension';

/** The realms, lowest first, and how many chapters read reach each one. */
export const REALMS: readonly { key: RealmKey; from: number }[] = [
  { key: 'mortal', from: 0 },
  { key: 'qi', from: 100 },
  { key: 'foundation', from: 500 },
  { key: 'core', from: 1_500 },
  { key: 'soul', from: 5_000 },
  { key: 'ascension', from: 15_000 },
];

export type Standing = {
  /** Where in REALMS (0: Mortal). */
  index: number;
  key: RealmKey;
  /** The next realm, null at the top. */
  next: RealmKey | null;
  /** Chapters still to read for the next realm (0 at the top). */
  toNext: number;
  /** How far from this realm to the next, 0 to 1 (1 at the top). */
  progress: number;
};

export function realmOf(chaptersRead: number): Standing {
  const read = Math.max(0, Math.floor(Number.isFinite(chaptersRead) ? chaptersRead : 0));
  let index = 0;
  while (index + 1 < REALMS.length && read >= REALMS[index + 1].from) index++;
  const here = REALMS[index];
  const next = REALMS[index + 1];
  if (!next) return { index, key: here.key, next: null, toNext: 0, progress: 1 };
  return { index, key: here.key, next: next.key, toNext: next.from - read, progress: (read - here.from) / (next.from - here.from) };
}

/**
 * A breakthrough to celebrate: the realm is higher than the one this device last showed (`seen`). The first
 * time (`seen` null) only a realm above Mortal is one.
 */
export function brokeThrough(seen: number | null, now: number): boolean {
  return seen === null ? now > 0 : now > seen;
}
