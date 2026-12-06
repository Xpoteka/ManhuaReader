/** The date written out: "Thursday 3 December" (with the year when it is not this year). */
export function longDate(d: Date, now = new Date()): string {
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long' });
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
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
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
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
