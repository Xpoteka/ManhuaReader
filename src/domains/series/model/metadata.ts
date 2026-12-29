/**
 * Helpers for the rich series metadata of ManhuaScraper 2.2.0 (artwork, cast, tags, chapter names).
 * Pure functions, unit tested; the screens decide how to show the results.
 */
import type { ChapterBrief } from '@/domains/reader/model/types';
import type { ChapterItem, Person, Relation, SeriesCard, SeriesDetail, Tag } from './types';
import { locale, t } from '@/shared/i18n/i18n';

/** The best cover to show: the sharp poster when the server has one, else the regular cover. */
export function coverPath(s: Pick<SeriesCard, 'id' | 'cover' | 'poster'>): string {
  return s.poster || s.cover || `/api/series/${s.id}/cover`;
}

/** "Chapter 12, The Return", or just "Chapter 12" when it has no name. */
export function chapterDisplay(ch: Pick<ChapterBrief, 'label' | 'title'>): string {
  return ch.title && ch.title !== ch.label ? t('{chapter}, {title}', { chapter: ch.label, title: ch.title }) : ch.label;
}

/** "Volume 3", or null. */
export function volumeLabel(ch: Pick<ChapterBrief, 'volume'>): string | null {
  return ch.volume ? t('Volume {n}', { n: ch.volume }) : null;
}

/**
 * The headings of a chapter list, by the chapter each stands above, in the order given (1.47.0). A volume has one,
 * although some chapters in it don't name it; the newest chapters, which no volume has yet, and the side
 * stories set after the main story have one of their own.
 */
export function chapterHeadings(chapters: Pick<ChapterItem, 'id' | 'number' | 'volume' | 'aside'>[]): Map<number, string> {
  const out = new Map<number, string>();
  const inVolume = chapters.filter((c) => c.volume && !c.aside).map((c) => c.number);
  const newest = inVolume.length ? Math.max(...inVolume) : Infinity;
  let last: string | null = null;
  for (const ch of chapters) {
    const label = ch.aside ? t('Side stories') : (volumeLabel(ch) ?? (ch.number > newest ? t('Not in a volume yet') : null));
    if (!label || label === last) continue;
    last = label;
    out.set(ch.id, label);
  }
  // without volumes the main story after its side stories still needs a name of its own
  if (!inVolume.length && chapters.some((c) => c.aside)) {
    const i = chapters.findIndex((c, k) => !c.aside && k > 0 && chapters[k - 1].aside);
    if (i > 0) out.set(chapters[i].id, t('Main story'));
  }
  return out;
}

/**
 * The chapter with the number typed ("57", "12,5"), or the last one before it when there is none; the main
 * story before side stories (1.49.0). Null when no number was typed.
 */
export function chapterNear<T extends Pick<ChapterItem, 'number' | 'aside'>>(chapters: T[], typed: string): T | null {
  const text = typed.trim().replace(',', '.');
  if (!/^\d+(\.\d*)?$/.test(text) || !chapters.length) return null;
  const n = Number(text);
  const main = chapters.filter((c) => !c.aside);
  const from = main.length ? main : chapters;
  const exact = from.find((c) => c.number === n) ?? chapters.find((c) => c.number === n);
  if (exact) return exact;
  const sorted = [...from].sort((a, b) => a.number - b.number);
  return sorted.filter((c) => c.number <= n).pop() ?? sorted[0];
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

const dateFormats = new Map<string, Intl.DateTimeFormat>();
function formatIn(d: Date, options: Intl.DateTimeFormatOptions): string {
  const key = `${locale()} ${JSON.stringify(options)}`;
  let f = dateFormats.get(key);
  if (!f) dateFormats.set(key, (f = new Intl.DateTimeFormat(locale() === 'en-GB' ? 'en-US' : locale(), options)));
  return f.format(d);
}

/** "2018-03-04" -> "Mar 4, 2018"; "2018-03" -> "Mar 2018"; "2018" -> "2018". */
export function formatPartialDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const [y, m, d] = value.split('-').map((x) => parseInt(x, 10));
  if (!y) return null;
  if (!m) return String(y);
  if (!d) return formatIn(new Date(y, m - 1, 1), { month: 'short', year: 'numeric' });
  return formatIn(new Date(y, m - 1, d), { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "Mar 2018 – May 2023", "Since Mar 2018", or null. Months only: days are noise here. */
export function publishedRange(s: Pick<SeriesDetail, 'start_date' | 'end_date' | 'status'>): string | null {
  const short = (v: string | null | undefined) => (v ? formatPartialDate(v.slice(0, 7)) : null);
  const start = short(s.start_date);
  const end = short(s.end_date);
  if (start && end) return start === end ? start : `${start} – ${end}`;
  if (start) return s.status === 'completed' || s.status === 'cancelled' ? start : t('Since {date}', { date: start });
  return end;
}

/** "84%" (AniList) or "8.5 / 10" (MangaUpdates), or null. */
export function scoreLabel(s: Pick<SeriesDetail, 'score' | 'rating'>): string | null {
  if (s.score != null) return `${s.score}%`;
  if (s.rating != null) return t('{score} / 10', { score: Number(s.rating.toFixed(1)) });
  return null;
}

/** "Sequel", "Side story", "Anime adaptation" ... for a related entry. */
export function relationLabel(r: Pick<Relation, 'relation' | 'type'>): string {
  const rel = r.relation ?? t('Related');
  if (rel === 'Adaptation' && r.type && r.type !== 'Manga') return t('{type} adaptation', { type: t(r.type) });
  return t(rel);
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
