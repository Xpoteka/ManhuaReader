// Formatters are slow to make (each toLocaleDateString with options makes one): keep each kind once (1.11.0).
const FORMATS = {
  weekdayGB: ['en-GB', { weekday: 'long' }],
  dateGB: ['en-GB', { day: 'numeric', month: 'long' }],
  dateYearGB: ['en-GB', { day: 'numeric', month: 'long', year: 'numeric' }],
  weekday: [undefined, { weekday: 'long' }],
  short: [undefined, { day: 'numeric', month: 'short' }],
  shortYear: [undefined, { day: 'numeric', month: 'short', year: 'numeric' }],
  monthYear: [undefined, { month: 'short', year: 'numeric' }],
} as const satisfies Record<string, [string | undefined, Intl.DateTimeFormatOptions]>;
const formats = new Map<keyof typeof FORMATS, Intl.DateTimeFormat>();
function format(d: Date, kind: keyof typeof FORMATS): string {
  let f = formats.get(kind);
  if (!f) formats.set(kind, (f = new Intl.DateTimeFormat(FORMATS[kind][0], FORMATS[kind][1])));
  return f.format(d);
}

/** The date written out: "Thursday 3 December" (with the year when it is not this year). */
export function longDate(d: Date, now = new Date()): string {
  const weekday = format(d, 'weekdayGB');
  const date = format(d, d.getFullYear() === now.getFullYear() ? 'dateGB' : 'dateYearGB');
  return `${weekday} ${date}`;
}

/** Day headings: "Today", "Yesterday", then the date written out ("Thursday 3 December"). */
export function dayHeading(iso: string | null, now = new Date()): string {
  const short = dayLabel(iso, now);
  if (!iso || short === 'Today' || short === 'Yesterday') return short;
  return longDate(new Date(iso), now);
}

/** "Today", "Yesterday", "Monday", or a date, for a row's short day. */
export function dayLabel(iso: string | null, now = new Date()): string {
  if (!iso) return 'Earlier';
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return format(d, 'weekday');
  return format(d, d.getFullYear() === now.getFullYear() ? 'short' : 'shortYear');
}

/** A month of another year, short enough for the line under a cover: "Nov 2025". */
export const monthLabel = (d: Date): string => format(d, 'monthYear');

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
