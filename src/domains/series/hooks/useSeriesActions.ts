/**
 * What the series page does to a series: mark chapters read or unread, put it on the shelf or take it off,
 * pick the reader's own status. Changes show at once and go back when the server refuses.
 */
import { type Dispatch, type SetStateAction, useState } from 'react';

import type { SeriesDetail } from '../model/types';
import type { Client } from '@/shared/api/client';
import type { ListStatus } from '@/domains/lists/model/types';
import { myStatusLabel } from '@/domains/library/model/library';
import { type Ask, askSeriesRemoval } from '@/domains/library/services/removal';
import { useForgetPlaces } from '@/domains/reader/hooks/usePlaces';
import type { useShelf } from '@/domains/library/hooks/shelf';
import { useSession } from '@/shared/session/session';
import { t } from '@/shared/i18n/i18n';

export type MarkBody = Parameters<Client['mark']>[0];

export function useSeriesActions({
  data,
  setData,
  reload,
  shelf,
  say,
  ask,
}: {
  data: SeriesDetail | null;
  setData: Dispatch<SetStateAction<SeriesDetail | null>>;
  reload: () => Promise<unknown>;
  shelf: ReturnType<typeof useShelf>;
  say: (text: string) => void;
  /** The page's confirm dialog: taking a series off the shelf asks first (1.45.0). */
  ask: Ask;
}) {
  const { client, handleError } = useSession();
  const forget = useForgetPlaces();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function mark(body: MarkBody) {
    setBusy(true);
    try {
      await client!.mark(body);
      const all = data?.chapter_list ?? [];
      forget(body.chapter_ids ?? all.filter((c) => body.up_to === undefined || c.number <= body.up_to).map((c) => c.id));
      await reload();
    } catch (e) {
      setNotice(handleError(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleLibrary() {
    if (!data) return; // the page is still on what the list knew
    const s = data;
    const want = !s.in_library;
    if (!want && !(await askSeriesRemoval(client, ask, s))) return;
    const was = s.my_status ?? null;
    // the server says the same: Reading once a chapter is read, else Plan to read (Completed shows after reload)
    setData((cur) => (cur ? { ...cur, in_library: want, my_status: want ? (cur.read > 0 ? 'reading' : 'planning') : null } : cur));
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) setData((cur) => (cur ? { ...cur, in_library: !want, my_status: was } : cur));
    else say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
  }

  async function setStatus(status: ListStatus) {
    if (!data) return;
    const s = data;
    const was = { in_library: s.in_library, my_status: s.my_status ?? null };
    setData((cur) => (cur ? { ...cur, in_library: true, my_status: status } : cur));
    try {
      await client!.setMyStatus(s.id, status);
      say(t('Marked {myStatusLabel}.', { myStatusLabel: myStatusLabel(status) }));
    } catch (e) {
      setData((cur) => (cur ? { ...cur, ...was } : cur));
      setNotice(handleError(e));
    }
  }

  return { busy, notice, mark, toggleLibrary, setStatus };
}
