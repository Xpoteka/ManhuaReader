/**
 * The Calendar's agenda: one list of every release, what arrived on the days before (from this server)
 * above Today, what is expected after it below (from ManhuaScraper's release calendar, when connected), and
 * series on a break at the end. Pure, unit tested.
 */
import type { ArrivedDay, CalendarEntry, ReleaseCalendar, ReleaseDay, ReleaseGroup, WatchItem } from './types';
import type { BookCard, UpcomingBook } from '@/domains/books/model/types';
import { longDate } from '@/shared/lib/dates';
import { locale, t, tn } from '@/shared/i18n/i18n';

export type AgendaRow =
  | { type: 'arrived'; key: string; g: ReleaseGroup }
  | { type: 'due'; key: string; e: CalendarEntry }
  | { type: 'late'; key: string; w: WatchItem }
  | { type: 'break'; key: string; w: WatchItem }
  | { type: 'book'; key: string; b: BookCard }
  | { type: 'upcoming'; key: string; u: UpcomingBook };

/** Books and audiobooks on the agenda (1.6.0): what arrived (this server), what Chaptarr expects. */
export type AgendaBooks = { arrived: ArrivedDay[]; upcoming: UpcomingBook[] };

export type AgendaSection = { key: string; when: 'past' | 'today' | 'future' | 'break'; title: string; rows: AgendaRow[] };

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const num = (x: number) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 10) / 10));

/** "Chapter 61", "Chapters 61 and 62", "Chapters 61 to 64". */
export function chaptersLabel(numbers: number[] | undefined): string {
  const n = (numbers ?? []).map(num);
  if (!n.length) return t('Next chapter');
  if (n.length === 1) return t('Chapter {n}', { n: n[0] });
  if (n.length === 2) return t('Chapters {a} and {b}', { a: n[0], b: n[1] });
  return t('Chapters {a} to {b}', { a: n[0], b: n[n.length - 1] });
}

/** What the badge on an expected chapter says. */
export function entryNote(e: CalendarEntry, now = new Date()): { label: string; variant: 'outline' | 'wash' | 'solid' } {
  if (e.kind === 'known') {
    const at = new Date(e.at);
    const time = at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    return { label: at.getTime() <= now.getTime() ? t('Free now') : t('Free at {time}', { time }), variant: 'solid' };
  }
  if (e.due || new Date(e.at).getTime() <= now.getTime()) return { label: t('Due now'), variant: 'outline' };
  if (e.confidence === 'high') return { label: t('Likely'), variant: 'outline' };
  if (e.confidence === 'medium') return { label: t('Maybe'), variant: 'wash' };
  return { label: t('A guess'), variant: 'wash' };
}

/** "Chapter 61, 3 days late" for a late series. */
export function lateLine(w: WatchItem): string {
  const days = Math.max(1, Math.round(w.overdue_days ?? 0));
  const what = w.next_chapter != null ? chaptersLabel([w.next_chapter]) : t('The next chapter');
  return tn('{what}, {n} days late', days, { what });
}

/** A local day as YYYY-MM-DD. */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Today", "Yesterday", "Tomorrow", then the date written out, for a local YYYY-MM-DD. */
export function dayTitle(day: string, now = new Date()): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const diff = Math.round((date.getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff === 0) return t('Today');
  if (diff === -1) return t('Yesterday');
  if (diff === 1) return t('Tomorrow');
  return longDate(date, now);
}

/** "Chapter 61", "Chapters 61 and 62", "Chapters 1 to 50" for what arrived of a series on a day. */
export function arrivedLine(g: ReleaseGroup): string {
  if (g.count === 1) return g.last.label;
  const [a, b] = [g.first.number, g.last.number];
  // side stories have names of their own, and places behind the last number (1.47.0)
  const named = [g.first, g.last].some((c) => c.label && !/^Chapter /.test(c.label));
  if (named || a == null || b == null || Number.isNaN(a) || Number.isNaN(b)) return tn('{n} chapters', g.count);
  if (g.count === 2) return chaptersLabel([a, b]);
  return t('Chapters {a} to {b}', { a: num(a), b: num(b) });
}

/**
 * The whole agenda, oldest first: the days with chapters that arrived (`past`, any order), Today (what
 * arrived today, late series, what is due today), the days ahead from the release calendar (`cal`, null
 * without ManhuaScraper), then series on a break. Today is always there, so the list can open on it.
 */
export function timeline(past: ReleaseDay[], cal: ReleaseCalendar | null, now = new Date(), books?: AgendaBooks): AgendaSection[] {
  const today = ymd(now);
  const mineFirst = (rows: AgendaRow[]) =>
    rows.sort((a, b) => (a.type === 'arrived' && b.type === 'arrived' ? Number(b.g.in_library) - Number(a.g.in_library) : 0));
  const arrived = (d: ReleaseDay): AgendaRow[] => mineFirst(d.items.map((g) => ({ type: 'arrived' as const, key: `a${d.day}-${g.series_id}`, g })));
  // books that arrived go after the day's manhua, each day only once
  const bookDays = new Map<string, AgendaRow[]>();
  for (const d of books?.arrived ?? [])
    if (!bookDays.has(d.day))
      bookDays.set(
        d.day,
        d.items.map((b) => ({ type: 'book' as const, key: `k${d.day}-${b.id}`, b })),
      );
  const seen = new Set<string>();
  const pastDays = new Map<string, AgendaRow[]>();
  for (const d of past) if (d.day < today && !seen.has(d.day) && seen.add(d.day)) pastDays.set(d.day, arrived(d));
  for (const [day, rows] of bookDays) if (day < today) pastDays.set(day, [...(pastDays.get(day) ?? []), ...rows]);
  const before = [...pastDays.keys()]
    .sort()
    .map((day): AgendaSection => ({ key: `d${day}`, when: 'past', title: dayTitle(day, now), rows: pastDays.get(day)! }));

  const todayRows: AgendaRow[] = [...past.filter((d) => d.day === today).flatMap(arrived), ...(bookDays.get(today) ?? [])];
  const ahead = new Map<string, AgendaRow[]>();
  for (const w of cal?.watch ?? []) if (w.status === 'delayed') todayRows.push({ type: 'late', key: `l${w.scraper_series_id}`, w });
  for (const e of cal?.entries ?? []) {
    if (e.kind !== 'known' && e.kind !== 'estimate') continue; // released ones are in what arrived; late ones above
    const at = new Date(e.at);
    if (Number.isNaN(at.getTime())) continue;
    let day = ymd(at);
    if (day < today) {
      if (!e.due && e.kind !== 'known') continue;
      day = today; // due earlier and not out yet: due today
    }
    const row: AgendaRow = { type: 'due', key: `e${e.scraper_series_id}-${e.at}`, e };
    if (day === today) todayRows.push(row);
    else ahead.set(day, [...(ahead.get(day) ?? []), row]);
  }
  // Chaptarr's dates: a day (or midnight UTC); one already on the server is in what arrived
  for (const u of books?.upcoming ?? []) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(u.release_date) ? u.release_date : u.release_date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (day < today && u.has_file)) continue;
    const row: AgendaRow = { type: 'upcoming', key: `u${u.id}`, u };
    if (day <= today) todayRows.push(row);
    else ahead.set(day, [...(ahead.get(day) ?? []), row]);
  }
  const byTime = (a: AgendaRow, b: AgendaRow) =>
    a.type === 'due' && b.type === 'due' ? a.e.at.localeCompare(b.e.at) || a.e.title.localeCompare(b.e.title) : 0;
  const after = [...ahead.keys()]
    .sort()
    .map((day): AgendaSection => ({ key: `d${day}`, when: 'future', title: dayTitle(day, now), rows: ahead.get(day)!.sort(byTime) }));
  const pause = (cal?.watch ?? []).filter((w) => w.status === 'hiatus');
  return [
    ...before,
    { key: 'today', when: 'today', title: t('Today'), rows: todayRows },
    ...after,
    ...(pause.length
      ? [
          {
            key: 'break',
            when: 'break' as const,
            title: t('On a break'),
            rows: pause.map((w) => ({ type: 'break' as const, key: `b${w.scraper_series_id}`, w })),
          },
        ]
      : []),
  ];
}

/** The next thing to come out, for the line above the agenda: Today may be longer than the screen (1.50.0). */
export type NextRelease = { section: string; row: string; title: string; what: string; when: string };

export function nextRelease(sections: AgendaSection[], now = new Date()): NextRelease | null {
  for (const s of sections) {
    if (s.when !== 'today' && s.when !== 'future') continue;
    for (const r of s.rows) {
      // (what is due already or late may take any time: it is no date to wait for)
      const due = r.type === 'due' && !r.e.due && new Date(r.e.at).getTime() > now.getTime();
      const book = r.type === 'upcoming' && !r.u.has_file;
      if (!due && !book) continue;
      const when = s.when === 'today' || s.title === t('Tomorrow') ? s.title.toLowerCase() : s.title;
      const at = { section: s.key, row: r.key, when };
      return r.type === 'due'
        ? { ...at, title: r.e.title, what: chaptersLabel(r.e.numbers) }
        : { ...at, title: r.u.title, what: r.u.kind === 'audiobook' ? t('Audiobook') : t('Book') };
    }
  }
  return null;
}
