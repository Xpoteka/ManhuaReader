import { locale, t } from '@/shared/i18n/i18n';

// Formatters are slow to make (each toLocaleDateString with options makes one): keep each kind once (1.11.0),
// in the app's language (1.24.0; English is written the British way: "Thursday 3 December").
const FORMATS = {
  weekday: { weekday: 'long' },
  date: { day: 'numeric', month: 'long' },
  dateYear: { day: 'numeric', month: 'long', year: 'numeric' },
  fullDate: { weekday: 'long', day: 'numeric', month: 'long' },
  fullDateYear: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  short: { day: 'numeric', month: 'short' },
  shortYear: { day: 'numeric', month: 'short', year: 'numeric' },
  monthYear: { month: 'short', year: 'numeric' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;
const formats = new Map<string, Intl.DateTimeFormat>();
function format(d: Date, kind: keyof typeof FORMATS): string {
  const lang = locale();
  const key = `${lang} ${kind}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.DateTimeFormat(lang, FORMATS[kind])));
  return f.format(d);
}

/** The date written out: "Thursday 3 December" (with the year when it is not this year). */
export function longDate(d: Date, now = new Date()): string {
  const thisYear = d.getFullYear() === now.getFullYear();
  if (locale() !== 'en-GB') return format(d, thisYear ? 'fullDate' : 'fullDateYear');
  return `${format(d, 'weekday')} ${format(d, thisYear ? 'date' : 'dateYear')}`;
}

/** Day headings: "Today", "Yesterday", then the date written out ("Thursday 3 December"). */
export function dayHeading(iso: string | null, now = new Date()): string {
  const short = dayLabel(iso, now);
  if (!iso || short === t('Today') || short === t('Yesterday')) return short;
  return longDate(new Date(iso), now);
}

/** "Today", "Yesterday", "Monday", or a date, for a row's short day. */
export function dayLabel(iso: string | null, now = new Date()): string {
  if (!iso) return t('Earlier');
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days <= 0) return t('Today');
  if (days === 1) return t('Yesterday');
  if (days < 7) return format(d, 'weekday');
  return format(d, d.getFullYear() === now.getFullYear() ? 'short' : 'shortYear');
}

/** A month of another year, short enough for the line under a cover: "Nov 2025". */
export const monthLabel = (d: Date): string => format(d, 'monthYear');

/** "2 Dec", or "2 Dec 2024" in another year, using the cached Intl.DateTimeFormat pool. */
export function shortDate(iso: string | null, includeOtherYear = true, now = new Date()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return format(d, includeOtherYear && d.getFullYear() !== now.getFullYear() ? 'shortYear' : 'short');
}

/** Items grouped under day labels, in the order they come. */
export function groupByDay<T>(items: T[], when: (t: T) => string | null, now = new Date()): { title: string; data: T[] }[] {
  const out: { title: string; data: T[] }[] = [];
  for (const it of items) {
    const title = dayHeading(when(it), now);
    const last = out[out.length - 1];
    if (last && last.title === title) last.data.push(it);
    else out.push({ title, data: [it] });
  }
  return out;
}

/** Is this moment today, where the reader is? */
export function isToday(iso: string | null, now = new Date()): boolean {
  return !!iso && new Date(iso).toDateString() === now.toDateString();
}
