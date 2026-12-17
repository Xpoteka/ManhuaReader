/**
 * The pictures of the reader's pages: which copy of each page to load (pageSource.ts), one kept picture
 * object per page, the pages loaded ahead of the reader, and notes for the picture cache (pictureCache.ts).
 * What is kept for a chapter goes when the chapter leaves the strip (openChapters.ts).
 */
import { Image } from 'expo-image';
import { useCallback, useEffect, useRef } from 'react';
import { PixelRatio, Platform } from 'react-native';

import type { ChapterDetail } from '../model/types';
import { itemOf, type StripItem } from '../model/layout';
import { keepOpenChapters } from '../model/openChapters';
import { pageSource, type PageSource, pageVariant, withVariant } from '../services/pageSource';
import { notePage } from '../services/pictureCache';
import type { ReadingPlace, ReadingPlaceStore } from './readingPlace';
import type { Client } from '@/shared/api/client';
import { pageQuality, pagesAhead } from '@/shared/lib/connection';

type Seg = { chapter: ChapterDetail; offline: boolean };

export function usePageSources({
  client,
  segs,
  items,
  shownPoints,
  place,
}: {
  client: Client | null;
  segs: Seg[];
  items: StripItem[];
  /** How wide a page is shown (points). */
  shownPoints: number;
  /** The page being read: the pages after it are loaded ahead. */
  place: ReadingPlaceStore;
}) {
  // which copy of each page (1.25.0, pageSource.ts): chosen once, so a change of connection doesn't load a shown page again
  const variants = useRef(new Map<string, string>());
  /** Pictures loaded ahead, by address, with their chapter. */
  const prefetched = useRef(new Map<string, number>());
  const pageNotes = useRef(new Map<string, { chapterId: number; key: string }>());
  useEffect(() => {
    prefetched.current.clear();
  }, [client, shownPoints]);
  const pageUrl = useCallback(
    (it: StripItem & { kind: 'page' }) => {
      let v = variants.current.get(it.key);
      if (v === undefined) {
        v = pageVariant(it.data.width, shownPoints, PixelRatio.get(), pageQuality());
        variants.current.set(it.key, v);
      }
      return withVariant(it.data.url, v);
    },
    [shownPoints],
  );
  // One picture object per page, kept: the picture views load a page again whenever they get a new
  // object, even an equal one (PageImage.tsx, the 1.27.0 iPad restarts).
  const sources = useRef<{ client: unknown; pageUrl: unknown; map: Map<string, PageSource> }>({ client: null, pageUrl: null, map: new Map() });
  const source = useCallback(
    (it: StripItem & { kind: 'page' }): PageSource => {
      const kept = sources.current;
      if (kept.client !== client || kept.pageUrl !== pageUrl) sources.current = { client, pageUrl, map: new Map() };
      const map = sources.current.map;
      const seg = segs[it.seg];
      const id = `${seg?.chapter.id}:${seg?.offline ? 'here' : 'server'}:${it.key}`;
      let src = map.get(id);
      if (src) return src;
      if (!seg || seg.offline) src = { uri: it.data.url };
      else {
        src = pageSource(client!, pageUrl(it));
        pageNotes.current.set(it.key, { chapterId: seg.chapter.id, key: src.cacheKey ?? src.uri });
      }
      map.set(id, src);
      return src;
    },
    [segs, client, pageUrl],
  );
  // Stable callback so PageImage memoization never breaks when new chapters join the strip.
  const onPageLoaded = useCallback((itemKey: string) => {
    const entry = pageNotes.current.get(itemKey);
    if (entry) notePage(entry.chapterId, entry.key);
  }, []);

  // chapters read long ago left the strip: what was kept for their pages goes too
  useEffect(() => {
    const open = new Set(segs.map((s) => s.chapter.id));
    keepOpenChapters(sources.current.map, open);
    keepOpenChapters(variants.current, open);
    keepOpenChapters(pageNotes.current, open, (_, note) => note.chapterId);
    keepOpenChapters(prefetched.current, open, (_, chapterId) => chapterId);
  }, [segs]);

  // pages ahead of the one being read: when the page turns (without drawing the reader again) and when chapters join
  const prefetch = useCallback(
    (at: ReadingPlace) => {
      if (!client || !segs.length || at.seg >= segs.length) return;
      const readingItem = itemOf(items, at.seg, at.page);
      // fewer pages ahead on mobile data and slow connections (connection.ts); deduplicated so each URL prefetches once
      const ahead: PageSource[] = [];
      for (const it of items.slice(readingItem + 1, readingItem + 1 + pagesAhead())) {
        if (it.kind !== 'page' || segs[it.seg]?.offline) continue;
        const src = source(it);
        if (prefetched.current.has(src.uri)) continue;
        const chapterId = segs[it.seg].chapter.id;
        prefetched.current.set(src.uri, chapterId);
        notePage(chapterId, src.cacheKey ?? src.uri);
        ahead.push(src);
      }
      if (!ahead.length) return;
      if (Platform.OS === 'web') void Image.prefetch(ahead.map((a) => a.uri), 'disk').catch(() => {});
      // "Purpose: prefetch": the server makes the pages being looked at first (1.25.0)
      else void Image.prefetch(ahead.map((a) => a.uri), { cachePolicy: 'disk', headers: { ...ahead[0].headers, Purpose: 'prefetch' } }).catch(() => {});
    },
    [items, segs, client, source],
  );
  useEffect(() => {
    prefetch(place.get());
    return place.subscribe(prefetch);
  }, [place, prefetch]);

  return { source, onPageLoaded };
}
