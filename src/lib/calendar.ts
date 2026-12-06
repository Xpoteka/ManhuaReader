/**
 * The Calendar's "Coming up" agenda from ManhuaScraper's release calendar: series that are late first, then
 * each day from today with the chapters expected on it, then series on a break. Pure, unit tested.
 */
import type { CalendarEntry, ReleaseCalendar, WatchItem } from './api';
import { longDate } from './dates';

export type AgendaSection =
  | { key: string; kind: 'late'; title: string; data: WatchItem[] }
  | { key: string; kind: 'day'; title: string; data: CalendarEntry[] }
  | { key: string; kind: 'break'; title: string; data: WatchItem[] };

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** "Today", "Tomorrow", then the date written out. */
export function aheadHeading(iso: string, now = new Date()): string {
  const days = Math.round((startOfDay(new Date(iso)).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return longDate(new Date(iso), now);
}

/** "Chapter 61", "Chapters 61 and 62", "Chapters 61 to 64". */
export function chaptersLabel(numbers: number[] | undefined): string {
  const n = (numbers ?? []).map((x) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 10) / 10)));
  if (!n.length) return 'Next chapter';
  if (n.length === 1) return `Chapter ${n[0]}`;
  if (n.length === 2) return `Chapters ${n[0]} and ${n[1]}`;
  return `Chapters ${n[0]} to ${n[n.length - 1]}`;
}

/** What the badge on an expected chapter says. */
export function entryNote(e: CalendarEntry, now = new Date()): { label: string; variant: 'outline' | 'wash' | 'solid' } {
  if (e.kind === 'known') {
    const at = new Date(e.at);
    const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    return { label: at.getTime() <= now.getTime() ? 'Free now' : `Free at ${time}`, variant: 'solid' };
  }
  if (e.due || new Date(e.at).getTime() <= now.getTime()) return { label: 'Due now', variant: 'outline' };
  if (e.confidence === 'high') return { label: 'Likely', variant: 'outline' };
  if (e.confidence === 'medium') return { label: 'Maybe', variant: 'wash' };
  return { label: 'A guess', variant: 'wash' };
}

/** "Chapter 61, 3 days late" for a late series. */
export function lateLine(w: WatchItem): string {
  const days = Math.max(1, Math.round(w.overdue_days ?? 0));
  const what = w.next_chapter != null ? chaptersLabel([w.next_chapter]) : 'The next chapter';
  return `${what}, ${days} ${days === 1 ? 'day' : 'days'} late`;
}

export function agenda(cal: ReleaseCalendar, now = new Date()): AgendaSection[] {
  const out: AgendaSection[] = [];
  const late = cal.watch.filter((w) => w.status === 'delayed');
  if (late.length) out.push({ key: 'late', kind: 'late', title: 'Late', data: late });
  const today = startOfDay(now).getTime();
  const days = new Map<number, CalendarEntry[]>();
  for (const e of cal.entries) {
    if (e.kind !== 'known' && e.kind !== 'estimate') continue; // released: see Arrived; late: in Late
    const at = new Date(e.at);
    if (Number.isNaN(at.getTime())) continue;
    // a chapter due earlier and not out yet is due today
    const day = Math.max(startOfDay(at).getTime(), today);
    if (startOfDay(at).getTime() < today && !e.due && e.kind !== 'known') continue;
    const list = days.get(day) ?? [];
    list.push(e);
    days.set(day, list);
  }
  for (const day of [...days.keys()].sort((a, b) => a - b)) {
    const list = days.get(day)!.sort((a, b) => a.at.localeCompare(b.at) || a.title.localeCompare(b.title));
    out.push({ key: `d${day}`, kind: 'day', title: aheadHeading(new Date(day).toISOString(), now), data: list });
  }
  const pause = cal.watch.filter((w) => w.status === 'hiatus');
  if (pause.length) out.push({ key: 'break', kind: 'break', title: 'On a break', data: pause });
  return out;
}
