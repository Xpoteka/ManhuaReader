/**
 * Saving chapters by itself (apps, 1.49.0): one choice in place of the commute buffer, smart downloads and
 * their settings. What an older app kept is carried over. Pure, unit tested.
 */

/** Nothing; the next few chapters of the series being read, which leave once read; or every unread one of them. */
export type AutoSave = 'off' | 'next' | 'all';

export type AutoSavePrefs = {
  autoSave: AutoSave;
  /** What chapters saved by themselves may take together, in MB (0 = no limit). */
  autoSaveMb: number;
  /**
   * How many series "all" looks after: those smart downloads were set to before 1.49.0, unread ones never
   * opened among them. 0: every series being read.
   */
  autoSaveSeries: number;
  /** Chapters are saved by themselves only without mobile data. */
  wifiOnlySync: boolean;
};

export const AUTO_SAVE_LIMITS = [100, 500, 2000, 0] as const;
/** "All unread" starts with at least this much room. */
const ROOM_FOR_ALL = 2000;

export const DEFAULT_AUTO_SAVE: AutoSavePrefs = { autoSave: 'next', autoSaveMb: 100, autoSaveSeries: 0, wifiOnlySync: true };

/** What is kept on the device, from this version or an older one. */
export function savedAutoSave(p: Partial<AutoSavePrefs> & { commuteBufferMb?: unknown; smartSeries?: unknown }): AutoSavePrefs {
  const wifiOnlySync = p.wifiOnlySync ?? DEFAULT_AUTO_SAVE.wifiOnlySync;
  if (p.autoSave) return { autoSave: p.autoSave, autoSaveMb: p.autoSaveMb ?? DEFAULT_AUTO_SAVE.autoSaveMb, autoSaveSeries: p.autoSaveSeries ?? 0, wifiOnlySync };
  const smart = Number(p.smartSeries) || 0;
  // smart downloads had no limit, and never used mobile data whatever the other switch said
  if (smart > 0) return { autoSave: 'all', autoSaveMb: 0, autoSaveSeries: smart, wifiOnlySync: true };
  const buffer = p.commuteBufferMb === undefined ? DEFAULT_AUTO_SAVE.autoSaveMb : Number(p.commuteBufferMb) || 0;
  return { autoSave: buffer > 0 ? 'next' : 'off', autoSaveMb: buffer > 0 ? buffer : DEFAULT_AUTO_SAVE.autoSaveMb, autoSaveSeries: 0, wifiOnlySync };
}

/** What changes when the reader picks a way of saving. */
export function pickAutoSave(now: AutoSavePrefs, autoSave: AutoSave): Partial<AutoSavePrefs> {
  if (autoSave === now.autoSave) return {};
  if (autoSave !== 'all') return { autoSave, autoSaveSeries: 0 };
  return { autoSave, autoSaveSeries: 0, autoSaveMb: now.autoSaveMb && Math.max(now.autoSaveMb, ROOM_FOR_ALL) };
}

/** The limits to pick from, with the one an older app had. */
export function limitChoices(now: number): number[] {
  const all: number[] = [...AUTO_SAVE_LIMITS];
  if (!all.includes(now)) all.push(now);
  return all.sort((a, b) => (a || Infinity) - (b || Infinity));
}
