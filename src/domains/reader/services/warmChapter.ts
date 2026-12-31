/**
 * Chapters made ready before the tap (1.46.0).
 *
 * The chapter to go on with (Home, a series page) and a chapter a finger lands on are fetched with the pages
 * around the place they open at, so the reader opens on them: it takes the chapter kept here, asks for the
 * very same pictures (`warmVariant`: the copy chosen here is the one it shows, so nothing is downloaded
 * twice) and shows no blurred stand-in for a picture that is already on the device (`isWarm`).
 *
 * Nothing here marks a chapter as read or moves a place. On mobile data only the chapter to go on with is
 * fetched. The apps say the pictures are for later (`Purpose: prefetch`), so the server makes them after
 * whatever somebody waits for.
 */
import { PixelRatio } from 'react-native';

import { pagedSlices, startPlace, stripItems } from '../model/layout';
import { openingPlace } from '../model/place';
import type { ChapterDetail } from '../model/types';
import { WARM_PICTURES, warmItems } from '../model/warm';
import { offlineChapter } from './offline';
import { type PageSource, pageSource, pageVariant, withVariant } from './pageSource';
import { notePage } from './pictureCache';
import { anyShowing, fetchAhead, isShowing } from './pictureLoads';
import { progressSaver } from './progress';
import { cached, keep, load } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';
import { isCellular, isOnline, pageQuality } from '@/shared/lib/connection';

export type WarmScreen = {
  /** How wide a page is shown, and the screen's height (points). */
  width: number;
  height: number;
  mode: (chapter: ChapterDetail) => 'vertical' | 'paged';
};

/** A chapter fetched this lately opens from here; its place is asked for on its own. */
const KEEP_MS = 30 * 60_000;
const MOST = 300;

export const chapterKey = (id: number) => `chapter-${id}`;

/** The copy chosen for a picture, by item and width. */
const variants = new Map<string, string>();
/** Pictures on the device (their addresses). */
const ready = new Set<string>();
const busy = new Set<string>();
let paused = false;

/** Pauses chapter pre-warming while the reader is open so it never competes with active page loads. */
export function setWarmPaused(now: boolean): void {
  paused = now;
}

function trim(m: { size: number; keys(): IterableIterator<string>; delete(k: string): boolean }) {
  for (const k of m.keys()) {
    if (m.size <= MOST) return;
    m.delete(k);
  }
}

const variantKey = (itemKey: string, width: number) => `${itemKey}|${Math.round(width)}`;
/** The copy of a picture that was fetched ahead at this width, if any: the reader shows that one. */
export const warmVariant = (itemKey: string, width: number): string | undefined => variants.get(variantKey(itemKey, width));
/** This picture is on the device: it shows at once, without a stand-in. */
export const isWarm = (uri: string): boolean => ready.has(uri);

/** The chapter as it was fetched ahead, while that is recent enough to open. */
export function warmedChapter(client: Client | null, id: number): ChapterDetail | null {
  const c = cached<ChapterDetail>(client, chapterKey(id));
  return c && Date.now() - c.at < KEEP_MS ? c.data : null;
}

/** Updates the warmed chapter cache once fresher metadata (e.g. newly computed slices) arrives. */
export function refreshWarmedChapter(client: Client | null, chapter: ChapterDetail): void {
  if (!client) return;
  keep(client, chapterKey(chapter.id), chapter);
}

/** Tests start with nothing fetched. */
export function forgetWarm(): void {
  variants.clear();
  ready.clear();
  busy.clear();
  paused = false;
}

/**
 * Fetches a chapter and the pages it opens at. `sure`: the chapter to go on with, which is worth it on mobile
 * data too; one that was only touched is not. Never fails: the reader says what is wrong when it is opened.
 */
export async function warmChapter(client: Client | null, id: number, screen: WarmScreen, sure = false): Promise<void> {
  if (!client || paused || anyShowing() || !isOnline() || (isCellular() && !sure)) return;
  try {
    if (await offlineChapter(id)) return; // on this device already
    if (paused || anyShowing()) return;
    const chapter = warmedChapter(client, id) ?? (await load(client, chapterKey(id), () => client.chapter(id)));
    if (paused || anyShowing()) return;
    const kept = await progressSaver(client).place(id);
    if (paused || anyShowing()) return;
    const at = startPlace(openingPlace(kept, chapter.progress), chapter.pages.length);
    const items = stripItems([chapter], { expandSlices: screen.mode(chapter) === 'vertical' });
    const quality = pageQuality();
    const todo: PageSource[] = [];
    let picked = 0;
    const queue = (itemKey: string, pageWidth: number | null | undefined, url: string) => {
      if (picked >= WARM_PICTURES) return false;
      picked++;
      const key = variantKey(itemKey, screen.width);
      const variant = variants.get(key) ?? pageVariant(pageWidth, screen.width, PixelRatio.get(), quality);
      variants.set(key, variant);
      const src = pageSource(client, withVariant(url, variant));
      if (ready.has(src.uri) || busy.has(src.uri)) return true;
      busy.add(src.uri);
      notePage(id, src.cacheKey ?? src.uri, true);
      todo.push(src);
      return true;
    };
    for (const it of warmItems(items, at, screen.width, screen.height)) {
      const slices = pagedSlices(it, screen.width, screen.height);
      if (slices) {
        for (const sl of slices) {
          if (sl.kind !== 'img') continue;
          if (!queue(`${it.key}:s${sl.slice}`, it.data.width, sl.url)) break;
        }
      } else {
        if (!queue(it.key, it.data.width, it.slice ? it.slice.url : it.data.url)) break;
      }
    }
    trim(variants);
    const remaining = new Set(todo.map((s) => s.uri));
    try {
      // one after the other, the page it opens at first; stop as soon as the reader opens or loads a visible page
      for (const src of todo) {
        if (paused || anyShowing()) break;
        const ok = !isShowing(src.uri) && (await fetchAhead(src));
        busy.delete(src.uri);
        remaining.delete(src.uri);
        if (ok) ready.add(src.uri);
      }
    } finally {
      for (const uri of remaining) busy.delete(uri);
    }
    trim(ready);
  } catch {
    // the reader asks again, and says so when it can't
  }
}
