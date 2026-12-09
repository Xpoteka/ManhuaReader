/** Words for the reader's AniList and MyAnimeList: statuses, scores out of 10, what a sync did. */
import type { ListContent, ListLink, ListRef, ListStatus, ListSyncSummary, SeriesListInfo } from './api';

export const LIST_STATUSES: { value: ListStatus; label: string }[] = [
  { value: 'reading', label: 'Reading' },
  { value: 'planning', label: 'Planning' },
  { value: 'completed', label: 'Completed' },
  { value: 'paused', label: 'Paused' },
  { value: 'dropped', label: 'Dropped' },
];

/** What syncs with one account, for the choice in Settings, Lists. */
export const LIST_CONTENTS: { value: ListContent; label: string; text: string }[] = [
  { value: 'all', label: 'Everything', text: '18+ series sync like any other.' },
  {
    value: 'safe',
    label: 'No 18+',
    text: "18+ series stay out of the sync, both ways. They don't come into your library, and their progress and ratings stay where they are.",
  },
  {
    value: 'adult',
    label: 'Only 18+',
    text: 'Only 18+ series sync with this account. Everything else stays out, both ways: handy for a second account you keep for 18+.',
  },
];

/** What a linked account syncs; a server before 1.18.0 only says whether 18+ is in. */
export function contentOf(l: Pick<ListLink, 'content' | 'sync_adult'>): ListContent {
  return l.content ?? (l.sync_adult === false ? 'safe' : 'all');
}

/** The id to call a linked account by: its own (1.18.0), or its site's (older servers have one account per site). */
export function listRef(l: { id?: number | null; service: ListLink['service'] }): ListRef {
  return l.id ?? l.service;
}

/** "AniList", or "AniList (alice)" when the reader linked more than one AniList account. */
export function accountName(l: { name: string; account?: string | null }, several: boolean): string {
  return several && l.account ? `${l.name} (${l.account})` : l.name;
}

export function statusLabel(s: ListStatus | null): string {
  return LIST_STATUSES.find((x) => x.value === s)?.label ?? 'Not on the list';
}

/** A score of 1 to 100 as the reader sees it, out of 10: 80 is "8", 85 is "8.5". */
export function scoreText(score: number | null | undefined): string | null {
  if (!score) return null;
  const x = Math.round(score) / 10;
  return Number.isInteger(x) ? String(x) : x.toFixed(1);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Added 3 series to your library, marked 12 chapters read." or "Nothing new." */
export function summaryText(s: ListSyncSummary, name: string): string {
  const parts: string[] = [];
  if (s.added) parts.push(`added ${plural(s.added, 'series', 'series')} to your library`);
  if (s.listed) parts.push(`put ${plural(s.listed, 'series', 'series')} on ${name}`);
  if (s.read_here) parts.push(`marked ${plural(s.read_here, 'chapter')} read here`);
  if (s.read_there) parts.push(`sent progress for ${plural(s.read_there, 'series', 'series')}`);
  if (s.rated_here + s.rated_there) parts.push(`synced ${plural(s.rated_here + s.rated_there, 'rating')}`);
  const out = [
    s.skipped_adult ? plural(s.skipped_adult, '18+ series', '18+ series') : null,
    s.skipped_other ? `${plural(s.skipped_other, 'series', 'series')} that ${s.skipped_other === 1 ? "isn't" : "aren't"} 18+` : null,
  ].filter(Boolean);
  const left = out.length ? ` Left out ${out.join(' and ')}.` : '';
  if (!parts.length) return `Nothing new.${left}`;
  const text = parts.join(', ');
  return `${text[0].toUpperCase()}${text.slice(1)}.${left}`;
}

/** "Signed in as alice, synced 5 minutes ago" for the Lists card. */
export function linkLine(l: ListLink, now = Date.now()): string {
  if (!l.linked) return l.available ? 'Not linked' : 'Not set up on this server yet';
  const who = l.account ? `Signed in as ${l.account}` : 'Linked';
  return l.last_sync_at ? `${who}, synced ${ago(l.last_sync_at, now)}` : who;
}

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${plural(m, 'minute')} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${plural(h, 'hour')} ago`;
  return `${plural(Math.round(h / 24), 'day')} ago`;
}

/** "Reading, chapter 12 of 40, 8.5" for one list on a series page. */
export function entryLine(i: SeriesListInfo): string {
  if (i.left_out === 'other') return `Not 18+, and this ${i.name} account is for 18+ only`;
  if (i.adult_off) return `18+, not synced with ${i.name}`;
  if (i.matched_by === 'none') return `Not on ${i.name}`;
  if (!i.remote_id) return `Not found on ${i.name}, so it doesn't sync`;
  if (!i.on_list) return `Not on your ${i.name} list yet`;
  const parts = [statusLabel(i.status)];
  if (i.progress) parts.push(i.total_chapters ? `chapter ${i.progress} of ${i.total_chapters}` : `chapter ${i.progress}`);
  const sc = scoreText(i.score);
  if (sc) parts.push(`${sc} out of 10`);
  return parts.join(', ');
}
