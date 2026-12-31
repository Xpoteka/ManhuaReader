# Plan: Fix Android Loading, Stalls & False Form Factors (1.50.0 → 1.52.0)

Branch: `fix/1.52.1-loading-and-form-factor` (from `origin/main` `v1.52.0`, commit `e9b826f`).

## Phase 1 — Stop loading failures & false form factors

- [x] **1.1 Fix `usePictureRetry` & `PageImage` lifecycle** — Only arm `STALL_MS` after `onLoadStart` / non-zero layout (never on clipped off-screen mount); disable `removeClippedSubviews` on `VerticalReader` Android; remove `waiting`/`source={null}`/`ARRIVING_MS` delay hack; only attach `X-MR-Try` on silent stall retries (use `reloadAsync()` or clean retry on HTTP errors); track `showing(uri)` only while actively loading; add client-side aspect-ratio sanity check in `PageImage.onLoad` for sliced pages.
  - Done (`1cc1781`): Removed `waiting`/`ARRIVING_MS`/`source={null}`, gated `STALL_MS` & `showing()` on non-zero `onLayout`/`onLoadStart`, disabled `removeClippedSubviews` in `VerticalReader`, scoped `X-MR-Try` to stall/fresh retries, and added >2.5× `isSliceRatioMismatch` uncached retry guard. Verified with typecheck, lint, Vitest, and `PageImage.stories.tsx`.
- [x] **1.2 Invalidate poisoned slice caches & close server whole-page-in-slice holes** — Bump `VERSION = 2` in `pictureCache.ts`; never serve an un-cropped whole page for a `crop` request in `chapters.ts` (even if `!shrinker.enabled`, and return 404/422 instead of infinite 503 if MIME is un-croppable); strip `slices` in `/api/chapters/:id` when `!shrinker.enabled` or `!READS.test(mime)`; don't persist `sized = 1` in `library.ts` when `measure()` fails; add `no_rotate: true` to non-crop `thumbnailBuffer` in `shrinkworker.ts` so EXIF-rotated scans match `imageSize()`.
  - Done (`f483b58`): Bumped `pictureCache.ts` `VERSION = 2`, stripped un-croppable/disabled `slices` in `/api/chapters/:id`, blocked all whole-page fallbacks on `?slice=N` (`404` un-croppable / `503` transient, both `no-store`), guarded `sized = 1` in `library.ts`, and added `no_rotate: true` in `shrinkworker.ts`. Verified with typecheck, lint, `pictureCache.test.ts` (7/7), and `npm run test:server` (296/296).
- [ ] **1.3 Fix stale `warmedChapter` slices, `PagedReader` slice prefetch & backward-scroll bug** — Merge newly available `slices`/`thumbhash` from background `client.chapter()` in `src/app/read/[id].tsx` for upcoming/unmounted pages; prefetch `sliceSource` URLs for tall sliced pages in `PagedReader` and match `${key}:s${slice}` in `loadedKeys`; fix `usePageSources.ts` `readingItem` `Math.max(...)` bug on backward scroll/scrub.

## Phase 2 — Server `Shrinker` throughput & event-loop responsiveness

- [ ] **2.1 Single-pass multi-slice decode, server slice pre-warming & `Shrinker` tuning** — Batch-crop and cache all slices of a tall page in one decode pass in `shrinkworker.ts`/`shrink.ts` (O(S²) → O(S)); pre-warm upcoming slices in `chapters.ts`; raise live `crop` wait timeout (`WAIT_MS`) to 12 s and `QUIET_MS` to 90 s; do not permanently disable `Shrinker` on a single corrupt image crash; use `library.pageAsync` instead of sync `library.page` in `Shrinker` closures.
- [ ] **2.2 Prevent `library.touch()` from blocking page/progress serving on 500k-chapter libraries** — Add fast indexed SQLite `chapterAccess(id)` lookup in `server/library.ts` and use it in `server/routes/chapters.ts` page & progress endpoints so `touch()` never triggers a multi-second synchronous `readBase()` rebuild on active page loads.

## Phase 3 — Android OkHttp/Glide concurrency, auto-downloads & cover visibility

- [ ] **3.1 Re-balance Android prefetch concurrency & fix `PrefetchLine` `hung` deadlock** — On Android, set `PrefetchLine` `PARALLEL = 1` and yield prefetch starts while `anyShowing()` is true; skip immediate viewport items in `usePageSources` so `<PageImage>` owns them directly (no double downloads); reset/decay `this.hung` in `PrefetchLine.forgive()` and after ceiling; tune PANIC `maxItems` to 4; cancel/yield `warmChapter` when reader opens; throttle `aheadPictures` (`ROWS_AHEAD = 4`, small concurrent batches, paused while reader is open).
- [ ] **3.2 Fix automatic saving contention (`CommuteBufferWatcher` & `/pack` streaming hold)** — Make `ringBuffer.ts` respect `pagesLoading()` / `pagesSettled()`; in `offline.ts`, check `hold()` before starting `/pack` instead of awaiting inside `downloadChapterPack`'s `onItem` stream callback.
- [ ] **3.3 Fix `ArrivingImage` permanently hiding covers under `<Activity>` & guard double-tap zoom** — Fix `ArrivingImage` so `<Activity>` re-activation or >120 ms loads never leave covers stuck at `opacity: 0`; prevent accidental `2.2×` double-tap zoom in `VerticalReader` on unloaded/failed pages.

## Phase 4 — Full verification & release prep

- [ ] **4.1 Full verification suite & `1.52.1` release prep** — Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:components`, `npm run test:server`, and `npm run build:web && npm run e2e`; fix any remaining issues; bump version to `1.52.1` in `package.json`, `package-lock.json`, and `app.json`; add `docs/releases/1.52.1.md`.
