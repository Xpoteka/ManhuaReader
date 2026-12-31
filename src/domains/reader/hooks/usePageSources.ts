/**
 * Page & slice image sources with Buffer-Driven ABR and Burst-and-Sleep prefetching
 * (docs/resilient-reading-paper.md §7.4).
 *
 * - Picks a stable variant per page/slice (`pageSource.ts`), memoized so iOS never re-decodes on scroll.
 * - Tracks rolling scroll velocity (`VelocityTracker`) and loaded/prefetched pixel horizon ahead of the
 *   viewport to compute `bufferSeconds`.
 * - Runs `decideAbr`: stays radio-silent in SLEEP (`buffer >= 150 s`), refills in one coalesced BURST
 *   when `buffer < 45 s` up to `180 s` (calling `onBurst` so `ProgressSaver` piggybacks pending progress
 *   onto the same radio wake), fetches a whole burst in PANIC (`buffer < 12 s`; lighter pictures only on a
 *   slow connection), and backs off in DEFER during dead zones (resuming when `subscribeReachability` fires).
 * - Plans again at every picture read, loaded, fetched or failed (1.52.0), not only when the page changes: a
 *   webtoon page is several pictures. Only pictures that have arrived count as ahead (`PrefetchLine`), and
 *   what a page on the screen loads itself is left to it (`pictureLoads.ts`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { PixelRatio, Platform } from 'react-native';

import type { ChapterDetail, PageSlice } from '../model/types';
import { bufferSeconds, decideAbr, VelocityTracker } from '../model/abr';
import { pagedSlices, resolveReadingItem, stripItemHeight, type StripItem } from '../model/layout';
import { keepOpenChapters } from '../model/openChapters';
import { pageSource, type PageSource, pageVariant, withVariant } from '../services/pageSource';
import { setPagesLoading } from '../services/pagesLoading';
import { notePage } from '../services/pictureCache';
import { anyShowing, isShowing, subscribeShowing } from '../services/pictureLoads';
import { PrefetchLine } from '../services/prefetchLine';
import { isWarm, setWarmPaused, warmVariant } from '../services/warmChapter';
import type { ReadingPlaceStore } from './readingPlace';
import type { Client } from '@/shared/api/client';
import { setAheadPicturesPaused } from '@/shared/lib/aheadPictures';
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

/** Changes that come together are planned for once (ms). */
const PLAN_AFTER_MS = 30;

type Seg = { chapter: ChapterDetail; offline: boolean };

export function usePageSources({
  client,
  segs,
  items,
  shownPoints,
  viewportHeight,
  place,
  onBurst,
}: {
  client: Client | null;
  segs: Seg[];
  items: StripItem[];
  /** How wide a page is shown (points). */
  shownPoints: number;
  /** Viewport height (points), used in paged mode to match `PagedReader`'s tall-page slicing. */
  viewportHeight?: number;
  /** The page being read: drives buffer-time ABR and burst prefetching. */
  place: ReadingPlaceStore;
  /** Called right when a network prefetch burst fires so pending progress piggybacks on the same radio wake. */
  onBurst?: () => void;
}) {
  // Chosen variant per item key: fixed once shown so connection shifts never re-fetch an already-visible page
  const variants = useRef(new Map<string, string>());
  /** Pictures planned to be fetched ahead, and those that have arrived, by URI -> chapterId. */
  const planned = useRef(new Map<string, number>());
  const prefetched = useRef(new Map<string, number>());
  /** The picture being read, in the strip it belongs to (a page can be many pictures). */
  const reading = useRef<{ items: StripItem[]; index: number } | null>(null);
  const loadedKeys = useRef(new Set<string>());
  const pageNotes = useRef(new Map<string, { chapterId: number; key: string }>());
  const velocity = useRef(new VelocityTracker());
  const bursting = useRef(false);
  const consecutiveErrors = useRef(0);
  const deferTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    (it: StripItem & { kind: 'page' }, slice: Extract<PageSlice, { kind: 'img' }>, tierOverride?: PageTier): PageSource => {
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
        const url = withVariant(slice.url, variantFor(sliceKey, it.data.width, tierOverride));
        src = pageSource(client!, url);
        pageNotes.current.set(sliceKey, { chapterId: seg.chapter.id, key: src.cacheKey ?? src.uri });
      }
      map.set(id, src);
      return src;
    },
    [segs, client, pageUrl, variantFor],
  );

  const planRef = useRef<() => void>(() => {});
  const planTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const planSoon = useCallback(() => {
    planTimer.current ??= setTimeout(() => {
      planTimer.current = null;
      planRef.current();
    }, PLAN_AFTER_MS);
  }, []);
  const [line] = useState(() => new PrefetchLine());
  useEffect(() => {
    line.listen((uri) => {
      const chapterId = planned.current.get(uri);
      if (chapterId !== undefined) prefetched.current.set(uri, chapterId);
    }, planSoon);
  }, [line, planSoon]);

  const onPageLoaded = useCallback((itemKey: string) => {
    loadedKeys.current.add(itemKey);
    consecutiveErrors.current = 0;
    const entry = pageNotes.current.get(itemKey);
    if (entry) notePage(entry.chapterId, entry.key);
    line.revive();
    planSoon();
  }, [line, planSoon]);

  /** The reader is at this item of the strip. */
  const onReading = useCallback(
    (index: number) => {
      if (reading.current?.items === items && reading.current.index === index) return;
      reading.current = { items, index };
      planSoon();
    },
    [items, planSoon],
  );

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
    keepOpenChapters(planned.current, open, (_, chapterId) => chapterId);
    for (const k of [...loadedKeys.current]) {
      const cid = Number(k.slice(0, k.indexOf(':')));
      if (!open.has(cid)) loadedKeys.current.delete(k);
    }
  }, [segs]);

  // Buffer-driven ABR & Burst-and-Sleep prefetch scheduler
  const plan = useCallback(() => {
    const at = place.get();
    if (!client || !segs.length || at.seg >= segs.length || segs[at.seg]?.offline) {
      setPagesLoading(false);
      return;
    }
    const readingItem = resolveReadingItem(items, at, reading.current);

    // Compute cached/prefetched pixel horizon ahead of the reading item
    type UncachedUnit = { item: StripItem & { kind: 'page' }; slice?: Extract<PageSlice, { kind: 'img' }>; px: number };
    let cachedPxAhead = 0;
    const uncached: UncachedUnit[] = [];
    for (let i = readingItem + 1; i < items.length && uncached.length < 14; i++) {
      const it = items[i];
      if (it.kind === 'end') continue;
      const seg = segs[it.seg];
      if (!seg) continue;
      if (it.kind === 'gutter' || seg.offline) {
        if (!uncached.length) cachedPxAhead += stripItemHeight(it, shownPoints);
        continue;
      }
      const slices = pagedSlices(it, shownPoints, viewportHeight);
      if (slices) {
        const w = it.data.width!;
        for (const sl of slices) {
          if (uncached.length >= 14) break;
          const px = Math.max(1, Math.round((shownPoints * sl.h) / w));
          if (sl.kind === 'gutter') {
            if (!uncached.length) cachedPxAhead += px;
            continue;
          }
          const sliceKey = `${it.key}:s${sl.slice}`;
          let here = loadedKeys.current.has(sliceKey);
          let failed = false;
          if (!here) {
            const variant = variants.current.get(sliceKey) ?? warmVariant(sliceKey, shownPoints);
            const uri = variant !== undefined ? pageSource(client, withVariant(sl.url, variant)).uri : null;
            here = uri !== null && (prefetched.current.has(uri) || isWarm(uri));
            failed = !here && uri !== null && line.state(uri) === 'failed';
          }
          if (here) {
            if (!uncached.length) cachedPxAhead += px;
          } else if (!failed) {
            uncached.push({ item: it, slice: sl, px });
          }
        }
        continue;
      }
      const px = stripItemHeight(it, shownPoints);
      let here = loadedKeys.current.has(it.key);
      let failed = false;
      if (!here) {
        // Check if it was already fetched under its chosen URI
        const variant = variants.current.get(it.key) ?? warmVariant(it.key, shownPoints);
        const uri = variant !== undefined ? pageSource(client, withVariant(it.slice ? it.slice.url : it.data.url, variant)).uri : null;
        here = uri !== null && (prefetched.current.has(uri) || isWarm(uri));
        failed = !here && uri !== null && line.state(uri) === 'failed';
      }
      if (here) {
        if (!uncached.length) cachedPxAhead += px;
      } else if (!failed) {
        uncached.push({ item: it, px });
      }
    }
    setPagesLoading(uncached.length > 0 || anyShowing());

    if (!uncached.length) {
      bursting.current = false;
      line.want([]);
      return;
    }

    const decision = decideAbr({
      bufferSeconds: bufferSeconds(cachedPxAhead, velocity.current.get()),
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
      line.want([]);
      setPagesLoading(anyShowing());
      return;
    }
    if (decision.mode === 'defer') {
      bursting.current = false;
      line.want([]);
      if (deferTimer.current) return; // backing off already
      consecutiveErrors.current++;
      deferTimer.current = setTimeout(() => {
        deferTimer.current = null;
        planRef.current();
      }, decision.backoffMs);
      return;
    }

    bursting.current = true;
    const targetPx = decision.targetBufferSeconds * velocity.current.get();
    let plannedPx = cachedPxAhead;
    const ahead: PageSource[] = [];
    for (const unit of uncached) {
      if (ahead.length >= decision.maxItems) break;
      if (ahead.length > 0 && plannedPx >= targetPx) break;
      const src = unit.slice ? sliceSource(unit.item, unit.slice, decision.tier) : source(unit.item, decision.tier);
      plannedPx += unit.px;
      if (isShowing(src.uri) || line.state(src.uri) === 'resting') continue;
      const chapterId = segs[unit.item.seg].chapter.id;
      planned.current.set(src.uri, chapterId);
      notePage(chapterId, src.cacheKey ?? src.uri);
      ahead.push(src);
    }
    // On Android, yield prefetch starts while visible on-screen pages are still loading so <PageImage> keeps full OkHttp/Glide priority.
    const pause = Platform.OS === 'android' && anyShowing();
    if (pause) line.setPaused(true);
    const idle = line.active === 0;
    // Replace queued line before unpausing so stale items that just finished on screen are never started.
    let started = line.want(ahead);
    if (!pause) started += line.setPaused(false);
    // Piggyback pending reading progress onto this active radio wake
    if (started > 0 && idle) onBurstRef.current?.();

    const again = line.nextTry();
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = again === null ? null : setTimeout(planSoon, again);
  }, [items, segs, client, shownPoints, viewportHeight, source, sliceSource, place, line, planSoon]);

  useEffect(() => {
    planRef.current = plan;
    // On Android, debounce the initial plan slightly so mounted <PageImage> views register showing() before prefetching starts.
    if (Platform.OS === 'android') planSoon();
    else plan();
    const unsubPlace = place.subscribe(planSoon);
    const unsubShowing = subscribeShowing((nowShowing) => {
      if (Platform.OS === 'android' && nowShowing) line.setPaused(true);
      planSoon();
    });
    const unsubNet = subscribeReachability((nowOnline) => {
      if (nowOnline) {
        consecutiveErrors.current = 0;
        if (deferTimer.current) {
          clearTimeout(deferTimer.current);
          deferTimer.current = null;
        }
        line.forgive();
        planSoon();
      }
    });
    return () => {
      unsubPlace();
      unsubShowing();
      unsubNet();
      for (const timer of [deferTimer, planTimer, retryTimer]) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [place, plan, planSoon, line]);

  // Pause background chapter warming and cover prefetching while the reader is open;
  // on leave, stop fetching ahead and let background work resume.
  useEffect(() => {
    setWarmPaused(true);
    setAheadPicturesPaused(true);
    return () => {
      line.stop();
      setPagesLoading(false);
      setWarmPaused(false);
      setAheadPicturesPaused(false);
    };
  }, [line]);

  return { source, sliceSource, onPageLoaded, recordScrollY, onReading };
}
