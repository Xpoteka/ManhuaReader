/**
 * Helpers for the rich series metadata of ManhuaScraper 2.2.0 (artwork, cast, tags, chapter names).
 * Pure functions, unit tested; the screens decide how to show the results.
 */
import type { ChapterBrief, Person, Relation, SeriesCard, SeriesDetail, Tag } from './api';

/** The best cover to show: the sharp poster when the server has one, else the regular cover. */
export function coverPath(s: Pick<SeriesCard, 'id' | 'cover' | 'poster'>): string {
  return s.poster || s.cover || `/api/reader/series/${s.id}/cover`;
}

/** "Chapter 12 · The Return", or just "Chapter 12" when it has no name. */
export function chapterDisplay(ch: Pick<ChapterBrief, 'label' | 'title'>): string {
  return ch.title && ch.title !== ch.label ? `${ch.label} · ${ch.title}` : ch.label;
}

/** "Vol. 3", or null. */
export function volumeLabel(ch: Pick<ChapterBrief, 'volume'>): string | null {
  return ch.volume ? `Vol. ${ch.volume}` : null;
}

/**
 * Chapters grouped by volume, in the order given. Chapters without a volume form groups of their own
 * (key null) between the volumes, so the reading order never changes. One group when nothing has a volume.
 */
export function groupByVolume<T extends Pick<ChapterBrief, 'volume'>>(chapters: T[]): { volume: string | null; chapters: T[] }[] {
  const out: { volume: string | null; chapters: T[] }[] = [];
  for (const ch of chapters) {
    const v = ch.volume ?? null;
    const last = out[out.length - 1];
    if (last && last.volume === v) last.chapters.push(ch);
    else out.push({ volume: v, chapters: [ch] });
  }
  return out;
}

/** Tags to show: spoilers only when asked, best ranked first (MangaUpdates tags keep their order). */
export function visibleTags(tags: Tag[] | undefined, showSpoilers = false, limit?: number): Tag[] {
  const list = (tags ?? []).filter((t) => showSpoilers || !t.spoiler);
  const sorted = list.some((t) => t.rank != null) ? [...list].sort((a, b) => (b.rank ?? -1) - (a.rank ?? -1)) : list;
  return limit ? sorted.slice(0, limit) : sorted;
}

export function spoilerCount(tags: Tag[] | undefined): number {
  return (tags ?? []).filter((t) => t.spoiler).length;
}

/** Characters with the main ones first (the server already sorts them, this keeps it if it doesn't). */
export function mainCastFirst(characters: Person[] | undefined): Person[] {
  const rank = (p: Person) => (p.role === 'Main' ? 0 : p.role === 'Supporting' ? 1 : 2);
  return [...(characters ?? [])].sort((a, b) => rank(a) - rank(b));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2018-03-04" -> "Mar 4, 2018"; "2018-03" -> "Mar 2018"; "2018" -> "2018". */
export function formatPartialDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const [y, m, d] = value.split('-').map((x) => parseInt(x, 10));
  if (!y) return null;
  if (!m) return String(y);
  if (!d) return `${MONTHS[m - 1]} ${y}`;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** "Mar 2018 – May 2023", "Since Mar 2018", or null. Months only: days are noise here. */
export function publishedRange(s: Pick<SeriesDetail, 'start_date' | 'end_date' | 'status'>): string | null {
  const short = (v: string | null | undefined) => (v ? formatPartialDate(v.slice(0, 7)) : null);
  const start = short(s.start_date);
  const end = short(s.end_date);
  if (start && end) return start === end ? start : `${start} – ${end}`;
  if (start) return s.status === 'completed' || s.status === 'cancelled' ? start : `Since ${start}`;
  return end;
}

/** "84%" (AniList) or "8.5 / 10" (MangaUpdates), or null. */
export function scoreLabel(s: Pick<SeriesDetail, 'score' | 'rating'>): string | null {
  if (s.score != null) return `${s.score}%`;
  if (s.rating != null) return `${Number(s.rating.toFixed(1))} / 10`;
  return null;
}

/** "Sequel", "Side story", "Anime adaptation" ... for a related entry. */
export function relationLabel(r: Pick<Relation, 'relation' | 'type'>): string {
  const rel = r.relation ?? 'Related';
  if (rel === 'Adaptation' && r.type && r.type !== 'Manga') return `${r.type} adaptation`;
  return rel;
}

/** Staff grouped by name: "Chugong — Original Story, Story". */
export function staffByName(staff: Person[] | undefined): { name: string; roles: string[]; person: Person }[] {
  const out = new Map<string, { name: string; roles: string[]; person: Person }>();
  for (const p of staff ?? []) {
    const e = out.get(p.name) ?? { name: p.name, roles: [], person: p };
    if (p.role && !e.roles.includes(p.role)) e.roles.push(p.role);
    if (!e.person.image && p.image) e.person = p;
    out.set(p.name, e);
  }
  return [...out.values()];
}
