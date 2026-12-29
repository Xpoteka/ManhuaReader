/**
 * Page & slice image sources with Buffer-Driven ABR and Burst-and-Sleep prefetching
 * (docs/resilient-reading-paper.md §7.4).
 *
 * - Picks a stable variant per page/slice (`pageSource.ts`), memoized so iOS never re-decodes on scroll.
 * - Tracks rolling scroll velocity (`VelocityTracker`) and loaded/prefetched pixel horizon ahead of the
 *   viewport to compute `bufferSeconds`.
 * - Runs `decideAbr`: stays radio-silent in SLEEP (`buffer >= 150 s`), refills in one coalesced BURST
 *   when `buffer < 45 s` up to `180 s` (calling `onBurst` so `ProgressSaver` piggybacks pending progress
 *   onto the same radio wake), drops to `'ultra'` tier in PANIC (`buffer < 12 s`), and backs off in DEFER
 *   during dead zones (resuming immediately when `subscribeReachability` fires online).
 */
import { Image } from 'expo-image';
import { useCallback, useEffect, useRef } from 'react';
import { PixelRatio, Platform } from 'react-native';

import type { ChapterDetail, PageSlice } from '../model/types';
import { bufferSeconds, decideAbr, VelocityTracker } from '../model/abr';
import { itemOf, stripItemHeight, type StripItem } from '../model/layout';
import { keepOpenChapters } from '../model/openChapters';
import { pageSource, type PageSource, pageVariant, withVariant } from '../services/pageSource';
import { notePage } from '../services/pictureCache';
import { isFetched, warmVariant } from '../services/warmChapter';
import type { ReadingPlace, ReadingPlaceStore } from './readingPlace';
import type { Client } from '@/shared/api/client';
import {
  errorRate,
  isCellular,
  isOnline,
  pageQuality,
  type PageTier,
  pictureQualitySetting,
  subscribeReachability,
  throughputKBps,
} from '@/shared/lib/connection';

type Seg = { chapter: ChapterDetail; offline: boolean };

export function usePageSources({
  client,
  segs,
  items,
  shownPoints,
  place,
  onBurst,
}: {
  client: Client | null;
  segs: Seg[];
  items: StripItem[];
  /** How wide a page is shown (points). */
  shownPoints: number;
  /** The page being read: drives buffer-time ABR and burst prefetching. */
  place: ReadingPlaceStore;
  /** Called right when a network prefetch burst fires so pending progress piggybacks on the same radio wake. */
  onBurst?: () => void;
}) {
  // Chosen variant per item key: fixed once shown so connection shifts never re-fetch an already-visible page
  const variants = useRef(new Map<string, string>());
  /** Pictures prefetched or loaded, by URI -> chapterId. */
  const prefetched = useRef(new Map<string, number>());
  const loadedKeys = useRef(new Set<string>());
  const pageNotes = useRef(new Map<string, { chapterId: number; key: string }>());
  const velocity = useRef(new VelocityTracker());
  const bursting = useRef(false);
  const consecutiveErrors = useRef(0);
  const deferTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onBurstRef = useRef(onBurst);
  useEffect(() => {
    onBurstRef.current = onBurst;
  }, [onBurst]);

  useEffect(() => {
    prefetched.current.clear();
  }, [client, shownPoints]);

  const variantFor = useCallback(
    (key: string, pageWidth: number | null | undefined, tierOverride?: PageTier) => {
      let v = variants.current.get(key);
      if (v === undefined) {
        // what was fetched before the chapter was opened is what is shown (1.46.0)
        v = warmVariant(key, shownPoints) ?? pageVariant(pageWidth, shownPoints, PixelRatio.get(), tierOverride ?? pageQuality());
        variants.current.set(key, v);
      }
      return v;
    },
    [shownPoints],
  );

  const pageUrl = useCallback(
    (it: StripItem & { kind: 'page' }, tierOverride?: PageTier) => {
      const base = it.slice ? it.slice.url : it.data.url;
      return withVariant(base, variantFor(it.key, it.data.width, tierOverride));
    },
    [variantFor],
  );

  // One picture object per item, kept: expo-image reloads on a new object reference on iOS
  const sources = useRef<{ client: unknown; pageUrl: unknown; map: Map<string, PageSource> }>({ client: null, pageUrl: null, map: new Map() });

  const source = useCallback(
    (it: StripItem & { kind: 'page' }, tierOverride?: PageTier): PageSource => {
      const kept = sources.current;
      if (kept.client !== client || kept.pageUrl !== pageUrl) sources.current = { client, pageUrl, map: new Map() };
      const map = sources.current.map;
      const seg = segs[it.seg];
      const id = `${seg?.chapter.id}:${seg?.offline ? 'here' : 'server'}:${it.key}`;
      let src = map.get(id);
      if (src) return src;
      if (!seg || seg.offline) {
        src = { uri: it.data.url };
      } else {
        src = pageSource(client!, pageUrl(it, tierOverride));
        pageNotes.current.set(it.key, { chapterId: seg.chapter.id, key: src.cacheKey ?? src.uri });
      }
      map.set(id, src);
      return src;
    },
    [segs, client, pageUrl],
  );

  /** Builds a memoized PageSource for an image slice inside PagedReader's tall-page ScrollView. */
  const sliceSource = useCallback(
    (it: StripItem & { kind: 'page' }, slice: Extract<PageSlice, { kind: 'img' }>): PageSource => {
      const kept = sources.current;
      if (kept.client !== client || kept.pageUrl !== pageUrl) sources.current = { client, pageUrl, map: new Map() };
      const map = sources.current.map;
      const seg = segs[it.seg];
      const sliceKey = `${it.key}:s${slice.slice}`;
      const id = `${seg?.chapter.id}:${seg?.offline ? 'here' : 'server'}:${sliceKey}`;
      let src = map.get(id);
      if (src) return src;
      if (!seg || seg.offline) {
        src = { uri: it.data.url };
      } else {
        const url = withVariant(slice.url, variantFor(sliceKey, it.data.width));
        src = pageSource(client!, url);
        pageNotes.current.set(sliceKey, { chapterId: seg.chapter.id, key: src.cacheKey ?? src.uri });
      }
      map.set(id, src);
      return src;
    },
    [segs, client, pageUrl, variantFor],
  );

  const onPageLoaded = useCallback((itemKey: string) => {
    loadedKeys.current.add(itemKey);
    consecutiveErrors.current = 0;
    const entry = pageNotes.current.get(itemKey);
    if (entry) notePage(entry.chapterId, entry.key);
  }, []);

  const recordScrollY = useCallback((y: number) => {
    velocity.current.record(y, Date.now());
  }, []);

  // Drop entries for chapters that left the top of the strip
  useEffect(() => {
    const open = new Set(segs.map((s) => s.chapter.id));
    keepOpenChapters(sources.current.map, open);
    keepOpenChapters(variants.current, open);
    keepOpenChapters(pageNotes.current, open, (_, note) => note.chapterId);
    keepOpenChapters(prefetched.current, open, (_, chapterId) => chapterId);
    for (const k of [...loadedKeys.current]) {
      const cid = Number(k.slice(0, k.indexOf(':')));
      if (!open.has(cid)) loadedKeys.current.delete(k);
    }
  }, [segs]);

  const prefetchRef = useRef<(at: ReadingPlace) => void>(() => {});

  // Buffer-driven ABR & Burst-and-Sleep prefetch scheduler
  const prefetch = useCallback(
    (at: ReadingPlace) => {
      if (!client || !segs.length || at.seg >= segs.length) return;
      if (segs[at.seg]?.offline) return;
      const readingItem = itemOf(items, at.seg, at.page);

      // Compute cached/prefetched pixel horizon ahead of the reading item
      let cachedPxAhead = 0;
      const uncached: (StripItem & { kind: 'page' })[] = [];
      let scanningCached = true;
      for (let i = readingItem + 1; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'end') continue;
        if (it.kind === 'gutter') {
          if (scanningCached) cachedPxAhead += stripItemHeight(it, shownPoints);
          continue;
        }
        const seg = segs[it.seg];
        if (!seg) continue;
        const h = stripItemHeight(it, shownPoints);
        if (seg.offline || loadedKeys.current.has(it.key)) {
          if (scanningCached) cachedPxAhead += h;
          continue;
        }
        // Check if already prefetched under its chosen URI
        const existingVar = variants.current.get(it.key) ?? warmVariant(it.key, shownPoints);
        const existingUri = existingVar !== undefined ? pageSource(client, withVariant(it.slice ? it.slice.url : it.data.url, existingVar)).uri : null;
        if (existingUri && (prefetched.current.has(existingUri) || isFetched(existingUri))) {
          if (scanningCached) cachedPxAhead += h;
          continue;
        }
        scanningCached = false;
        uncached.push(it);
        if (uncached.length >= 14) break;
      }

      if (!uncached.length) {
        bursting.current = false;
        return;
      }

      const bufSec = bufferSeconds(cachedPxAhead, velocity.current.get());
      const decision = decideAbr({
        bufferSeconds: bufSec,
        throughputKBps: throughputKBps(),
        errorRate: errorRate(),
        cellular: isCellular(),
        offline: !isOnline(),
        qualityPref: pictureQualitySetting(),
        wasBursting: bursting.current,
        consecutiveErrors: consecutiveErrors.current,
      });

      if (decision.mode === 'sleep') {
        bursting.current = false;
        return;
      }
      if (decision.mode === 'defer') {
        bursting.current = false;
        consecutiveErrors.current++;
        if (deferTimer.current) clearTimeout(deferTimer.current);
        deferTimer.current = setTimeout(() => {
          deferTimer.current = null;
          prefetchRef.current(place.get());
        }, decision.backoffMs);
        return;
      }

      bursting.current = decision.mode === 'burst';
      const targetPx = decision.targetBufferSeconds * velocity.current.get();
      let plannedPx = cachedPxAhead;
      const ahead: PageSource[] = [];
      for (const it of uncached) {
        if (ahead.length >= decision.maxItems) break;
        if (ahead.length > 0 && plannedPx >= targetPx) break;
        const src = source(it, decision.tier);
        if (prefetched.current.has(src.uri)) continue;
        const chapterId = segs[it.seg].chapter.id;
        prefetched.current.set(src.uri, chapterId);
        notePage(chapterId, src.cacheKey ?? src.uri);
        ahead.push(src);
        plannedPx += stripItemHeight(it, shownPoints);
      }
      if (!ahead.length) return;

      // Piggyback pending reading progress onto this active radio wake
      onBurstRef.current?.();

      if (Platform.OS === 'web') {
        void Image.prefetch(
          ahead.map((a) => a.uri),
          'disk',
        ).catch(() => {});
      } else {
        void Image.prefetch(
          ahead.map((a) => a.uri),
          { cachePolicy: 'disk', headers: { ...ahead[0].headers, Purpose: 'prefetch' } },
        ).catch(() => {});
      }
    },
    [items, segs, client, shownPoints, source, place],
  );

  useEffect(() => {
    prefetchRef.current = prefetch;
    prefetch(place.get());
    const unsubPlace = place.subscribe(prefetch);
    const unsubNet = subscribeReachability((nowOnline) => {
      if (nowOnline) {
        consecutiveErrors.current = 0;
        if (deferTimer.current) {
          clearTimeout(deferTimer.current);
          deferTimer.current = null;
        }
        prefetch(place.get());
      }
    });
    return () => {
      unsubPlace();
      unsubNet();
      if (deferTimer.current) {
        clearTimeout(deferTimer.current);
        deferTimer.current = null;
      }
    };
  }, [place, prefetch]);

  return { source, sliceSource, onPageLoaded, recordScrollY };
}
