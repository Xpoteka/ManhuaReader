/**
 * The reader keeps a few things per page while a chapter is open (its picture object, the copy chosen,
 * a note for the picture cache). Chapters read long ago leave the strip (chaptersToDrop, 1.28.0): what
 * was kept for their pages goes with them, so a long read doesn't keep something for every page it saw.
 */

/** The chapter a kept entry belongs to: its key starts with the chapter id (`12:3`, `12:server:12:3`). */
export function chapterOfKey(key: string): number {
  return Number(key.slice(0, key.indexOf(':')));
}

/** Drops the entries of chapters no longer open; returns how many went. */
export function keepOpenChapters<V>(kept: Map<string, V>, open: ReadonlySet<number>, chapterOf: (key: string, value: V) => number = chapterOfKey): number {
  let dropped = 0;
  for (const [key, value] of kept) {
    if (open.has(chapterOf(key, value))) continue;
    kept.delete(key);
    dropped++;
  }
  return dropped;
}
