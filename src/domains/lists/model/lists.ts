/** Words for the reader's AniList and MyAnimeList: statuses, scores out of 10, what a sync did. */
import { andList, N_, t, tn, translated } from '@/shared/i18n/i18n';
import type { ListContent, ListLink, ListRef, ListStatus, ListSyncSummary, SeriesListInfo } from './types';

export const LIST_STATUSES: { value: ListStatus; label: string }[] = translated([
  { value: 'reading', label: N_('Reading') },
  { value: 'planning', label: N_('Planning') },
  { value: 'completed', label: N_('Completed') },
  { value: 'paused', label: N_('Paused') },
  { value: 'dropped', label: N_('Dropped') },
]);

/** What syncs with one account, for the choice in Settings, Lists. */
export const LIST_CONTENTS: { value: ListContent; label: string; text: string }[] = translated(
  [
    { value: 'all', label: N_('Everything'), text: N_('18+ series sync like any other.') },
    {
      value: 'safe',
      label: N_('No 18+'),
      text: N_("18+ series stay out of the sync, both ways. They don't come into your library, and their progress and ratings stay where they are."),
    },
    {
      value: 'adult',
      label: N_('Only 18+'),
      text: N_('Only 18+ series sync with this account. Everything else stays out, both ways: handy for a second account you keep for 18+.'),
    },
  ],
  ['label', 'text'],
);

/** What a linked account syncs; a server before 1.19.0 only says whether 18+ is in. */
export function contentOf(l: Pick<ListLink, 'content' | 'sync_adult'>): ListContent {
  return l.content ?? (l.sync_adult === false ? 'safe' : 'all');
}

/** The id to call a linked account by: its own (1.19.0), or its site's (older servers have one account per site). */
export function listRef(l: { id?: number | null; service: ListLink['service'] }): ListRef {
  return l.id ?? l.service;
}

/** "AniList", or "AniList (alice)" when the reader linked more than one AniList account. */
export function accountName(l: { name: string; account?: string | null }, several: boolean): string {
  return several && l.account ? `${l.name} (${l.account})` : l.name;
}

export function statusLabel(s: ListStatus | null): string {
  return LIST_STATUSES.find((x) => x.value === s)?.label ?? t('Not on the list');
}

/** A score of 1 to 100 as the reader sees it, out of 10: 80 is "8", 85 is "8.5". */
export function scoreText(score: number | null | undefined): string | null {
  if (!score) return null;
  const x = Math.round(score) / 10;
  return Number.isInteger(x) ? String(x) : x.toFixed(1);
}

/** "Added 3 series to your library, marked 12 chapters read." or "Nothing new." */
export function summaryText(s: ListSyncSummary, name: string): string {
  const parts: string[] = [];
  if (s.added) parts.push(tn('added {n} series to your library', s.added));
  if (s.listed) parts.push(tn('put {n} series on {name}', s.listed, { name }));
  if (s.read_here) parts.push(tn('marked {n} chapters read here', s.read_here));
  if (s.read_there) parts.push(tn('sent progress for {n} series', s.read_there));
  if (s.rated_here + s.rated_there) parts.push(tn('synced {n} ratings', s.rated_here + s.rated_there));
  const out = [
    s.skipped_adult ? tn('{n} 18+ series', s.skipped_adult) : null,
    s.skipped_other ? tn("{n} series that aren't 18+", s.skipped_other) : null,
  ].filter((x): x is string => !!x);
  const left = out.length ? ' ' + t('Left out {what}.', { what: andList(out) }) : '';
  if (!parts.length) return t('Nothing new.') + left;
  const text = parts.join(', ');
  return `${text[0].toUpperCase()}${text.slice(1)}.${left}`;
}

/** "Signed in as alice, synced 5 minutes ago" for the Lists card. */
export function linkLine(l: ListLink, now = Date.now()): string {
  if (!l.linked) return l.available ? t('Not linked') : t('Not set up on this server yet');
  const who = l.account ? t('Signed in as {name}', { name: l.account }) : t('Linked');
  return l.last_sync_at ? t('{who}, synced {when}', { who, when: ago(l.last_sync_at, now) }) : who;
}

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return t('just now');
  const m = Math.round(s / 60);
  if (m < 60) return tn('{n} minutes ago', m);
  const h = Math.round(m / 60);
  if (h < 24) return tn('{n} hours ago', h);
  return tn('{n} days ago', Math.round(h / 24));
}

/** "Reading, chapter 12 of 40, 8.5" for one list on a series page. */
export function entryLine(i: SeriesListInfo): string {
  if (i.left_out === 'other') return t('Not 18+, and this {name} account is for 18+ only', { name: i.name });
  if (i.adult_off) return t('18+, not synced with {name}', { name: i.name });
  if (i.matched_by === 'none') return t('Not on {name}', { name: i.name });
  if (!i.remote_id) return t("Not found on {name}, so it doesn't sync", { name: i.name });
  if (!i.on_list) return t('Not on your {name} list yet', { name: i.name });
  const parts = [statusLabel(i.status)];
  if (i.progress) parts.push(i.total_chapters ? t('chapter {n} of {total}', { n: i.progress, total: i.total_chapters }) : t('chapter {n}', { n: i.progress }));
  const sc = scoreText(i.score);
  if (sc) parts.push(t('{score} out of 10', { score: sc }));
  return parts.join(', ');
}
