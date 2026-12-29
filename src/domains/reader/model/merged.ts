/**
 * Chapters saved on this device whose folder an admin merged into another series (1.50.0, server/doubles.ts):
 * they go along, so the series page marks them and they open offline. Pure; services/offline.ts moves the files.
 */
import type { OfflineIndex } from './offline-types';

/** What the server says (/api/merged): series that went into another one, and chapters that show as their twin there. */
export type Merged = { series: { from: number; to: number; title: string }[]; chapters: { from: number; to: number }[] };

/** One saved chapter to rewrite: its new series, and its new number when the other folder's chapter shows for it. */
export type Move = { from: number; to: number; seriesId: number; seriesTitle: string };

/** What has to change; a chapter saved from both folders keeps the one that shows (`drop`: the other). */
export function movesFor(index: OfflineIndex, merged: Merged): { moves: Move[]; drop: number[] } {
  const series = new Map(merged.series.map((s) => [s.from, s]));
  const twins = new Map(merged.chapters.map((c) => [c.from, c.to]));
  const moves: Move[] = [];
  const drop: number[] = [];
  for (const e of Object.values(index)) {
    const s = series.get(e.seriesId);
    if (!s) continue;
    const to = twins.get(e.chapterId) ?? e.chapterId;
    if (to !== e.chapterId && index[String(to)]) drop.push(e.chapterId);
    else moves.push({ from: e.chapterId, to, seriesId: s.to, seriesTitle: s.title });
  }
  return { moves, drop };
}

/** A choice kept by series id ("Keep on this device", the reading mode): the merged series' goes to the one that shows. */
export function byNewSeries<T>(kept: Record<string, T>, merged: Merged): Record<string, T> {
  let out = kept;
  for (const { from, to } of merged.series) {
    if (!(String(from) in out)) continue;
    const { [String(from)]: value, ...rest } = out;
    out = String(to) in rest ? rest : { ...rest, [String(to)]: value };
  }
  return out;
}
