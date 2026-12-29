# From good enough to great

The plan after the app test of 1.45.0 (Android 16 emulator, real server) and the speed analysis. Seven steps, each a release of its own, in the order they should be done. Version numbers are the intended ones; they move if something else ships first.

| Step | Release | What the reader gets |
|---|---|---|
| 0 | none | Two server settings changed, a baseline measured on a real phone |
| 1 | 1.46.0 | The app opens and moves at once |
| 2 | 1.47.0 | Offline and ebooks can be relied on |
| 3 | 1.48.0 | Language changes in place |
| 4 | 1.49.0 | A better comic reader and chapter list |
| 5 | 1.50.0 | Home, Library, Search and Calendar show what matters |
| 6 | 1.51.0 | Polish |

**Boxes:** `[x]` is done and tested, `[ ]` with a **Blocked** note is not, and says what it needs. Judgment calls are in [DECISIONS.md](../DECISIONS.md).

**Marks:** *Measured* and *Seen* are facts from the test. *Cause found* was read in the code. *To confirm* is a likely cause that the first task must prove before anything is changed.

## Speed targets

Measured on a real phone, release build, home Wi-Fi, median of 10. They are goals, not current values; step 0 fills in the current ones.

| Action | Target | Now (emulator, not a phone) |
|---|---|---|
| A tap shows a reaction | 100 ms | |
| Open a prepared chapter, first page sharp | 300 ms | 440 ms |
| Open an unprepared chapter, first page sharp | 1 s | 535 ms (9 runs, 8 marks) |
| Open a series or book from a list: title and cover | 100 ms | 100 ms (series) |
| Cold start to Home with content (second start on) | 1 s | 1.85 s |
| Switch tabs | 100 ms | |
| Change language | 200 ms | |

The right column was measured with 1.51.0 on 28 December 2026 in an Android 16 emulator on a 4-core computer, with a small test library on the same machine. It is no answer to the targets, which are for a real phone. Empty: not measured. There is no baseline from 1.45.0, which had no marks.

## Step 0: before building

- [ ] **0.1 Hide 18+ for new readers.** The server default currently shows it; in the code the default is to hide. Admin setting, no release needed. *Needs the owner's yes.*
  - **Blocked:** it changes the live server for every reader, and that yes has not been given. To do it: Settings › Library, turn off **Show 18+ series by default**.
- [ ] **0.2 Decide who may download without asking.** Normal readers' "Add" in Ask downloads at once, also because of a server default (`can_download_default`). *Needs the owner's yes.*
  - **Blocked:** same reason. To do it: Settings › Users, turn off **Readers download without asking**, then allow the trusted readers one by one below it.
- [ ] **0.3 Measure the baseline** on a real phone and fill in the table. Add small timing marks (tap, first content, sharp page) that can be read in a development or test build and are never sent anywhere.
  - **Blocked:** the marks are there (`EXPO_PUBLIC_TIMING=1`), but no real phone was connected. The table has emulator values for now.
- [x] **0.4 Finish the open branch.** `library-filters` holds one commit after 1.45.0. Merge or park it, then start each step from an up-to-date `main`. *Merged already, as pull request #83.*

## Step 1: snappy (1.46.0)

### [x] 1.1 Chapters are ready before the tap
- **Problem.** The page starts blurred. Nothing is fetched until the tap, then chapter and page load one after the other. *Measured* on 6 chapters: about 150 to 470 ms on the server the first time, usually about 10 ms once prepared.
- **Change.**
  - Home and the series page fetch the "Continue" chapter and its pages around the saved place.
  - Any other chapter starts loading when the finger lands on it, as the Calendar and people already do (`warm.ts`).
  - The reader uses the warmed chapter and draws the page from memory. The blurred stand-in stays only for pages that really are not there.
  - The server prepares those pages behind anything a reader is waiting for.
- **Limits.** Must not mark anything as read or move a place. On mobile data only the "Continue" chapter. Same `cacheKey` as the reader, so nothing downloads twice. Within the picture ceiling on the phone and the server's 500 MB of memory.
- **Where.** `src/app/read/[id].tsx`, `usePageSources.ts`, `PageImage.tsx`, `server/routes/chapters.ts`, `server/shrink.ts`.
- **Done when.** Opening "Continue" makes no new page request after the tap, and the first page is never blurred.

### [x] 1.2 The app remembers what it showed
- **Problem.** The API cache lives in memory only, so every start begins empty (*cause found*, `src/shared/api/cache.ts`).
- **Change.** Keep the last Home, Library, series, book and Calendar answers on the device. Show them at once, refresh behind, and change only what differs.
- **Limits.** Separate for each server, account and 18+ choice. Erased at sign-out. Size ceiling, oldest out first. A format number, so an update never reads old data wrongly. Files or a database, chosen from the Expo 58 docs: the library is too big for the small settings store.
- **Done when.** A second cold start shows Home with no placeholders, also in airplane mode, and nothing of one account is visible to the next.

### [x] 1.3 Pages open with what the list knew
- **Problem.** Series, book, ebook, audiobook and Calendar pages show a full loading screen. *Measured:* the series answer itself takes 6 to 9 ms.
- **Change.** Title, cover and type appear at once from the card; the rest fills in without moving what is already there. The banner space shows the cover's colour until the banner arrives.
- **Where.** `src/app/series/[id].tsx`, `src/app/book/[id].tsx`, `book/read`, `book/listen`, `(tabs)/calendar.tsx`.

### [x] 1.4 Less data
- **Problem.** *Measured:* `/api/library` is 4.2 MB for 5,533 series and Home waits for all of it. `/api/calendar` is 3.2 MB and took 2.5 s the first time.
- **Change.**
  - One small Home answer with only the rows Home shows.
  - Library cards carry only what the grid and filters need, and later refreshes send only what changed.
  - The Calendar sends the weeks in view, and the server prepares them ahead.
- **Limits.** The app must still work with an older server, and an older app with a new server. Requests to ManhuaScraper keep failing soft.
- **Done when.** Home needs under 200 KB, and the first Calendar answer takes under 300 ms.

### [x] 1.5 Calmer pictures and movement
- **Problem.** Covers show as coloured blocks, then fade in over 150 ms.
- **Change.** Load covers for the next rows before they scroll in. No fade when a cover arrives quickly. Review the reader's fade, its 150 ms wait on leaving, and the 380 ms tab bar movement; movement must never delay content.
- **Limit.** The wait on leaving protects iPad memory (1.27.0). Shorten it only after testing there.

### [x] 1.6 Keep it fast
- Browser tests that check causes rather than milliseconds: no page request after opening a prepared chapter, no full loading screen from a list, Home drawn from the kept copy.
- A size limit for the Home and Library answers in the server tests.
- Update "Keeping it fast" in `docs/development.md`.

## Step 2: reliable (1.47.0)

### [x] 2.1 Saved chapters open offline after a restart
- **Problem.** *Cause found:* the series page always asks the server. Library and Settings › On this device lead to the same error.
- **Change.** Use the kept series page (1.2). If there is none, build a simple page from the saved chapters. Offline, chapters that are not saved are greyed out with a short reason.
- **Done when.** Save, close the app, airplane mode, open, read, reconnect: the chapter opens and the place reaches the server.

### [x] 2.2 Ebooks keep their place
- **Problem.** Each time the menu opened or closed, the text slid back by up to most of a page.
- **To confirm.** `src/app/book/read/[id].tsx` changes the space around the text with the menu (`paddingTop: chrome ? 0 : insets.top`), so the book is laid out again.
- **Change.** Keep the space constant and lay the menu over the text. Only text size, rotation or window size may lay the book out again, and then the exact line is restored.
- **Done when.** Opening and closing the menu 20 times leaves the same first line, in pages and scroll.

### [x] 2.3 A safe first impression
- A new reader never gets 18+ in Home, "Start here", Discover, Library or Search before choosing it.
- A to Z ignores leading quote marks and punctuation.

### [x] 2.4 Side stories are not chapter 1.1
- **Problem.** Solo Leveling's "Chapter 1.1" is Side Story 1, from after the ending.
- **To confirm.** The number probably comes from the downloaded files. First list which other series have this.
- **Change.** ManhuaReader recognises side stories, extras and epilogues from their titles, names them so and places them after the main story when the numbering says otherwise. Real ".5" chapters stay where they are. An admin can correct one by hand.
- **Limit.** Reading places and finished marks must survive the new order.

## [x] Step 3: language in place (1.48.0)

- **Problem.** *Cause found:* a new language throws away every screen and builds it again behind a cover. The fades alone take 360 ms; scroll places and the way back are lost.
- **Change.** Texts follow the language, and screens stay.
  1. Try it on Settings and one tab first, and measure.
  2. Give components a `t` that changes with the language, so React Compiler redraws them.
  3. Convert the roughly 100 files with a script, then review.
  4. Remove the cover and the rebuild (`LanguageCover.tsx`, `language.tsx`, `_layout.tsx`).
  5. Load a language as soon as its list opens.
- **Main risk.** Helpers outside components (dates, counts, Home lines) can keep the old language. They must receive the language, and a lint rule must catch new ones.
- **Done when.** Changing language halfway down a list keeps the place, the way back and typed text; no text of the old language remains; an audiobook keeps playing.

## Step 4: reading (1.49.0)

- [x] **4.1 Zoom on Android.** Pinch, double tap and drag in paged mode, as on iOS; then the vertical strip. Turning pages and tap zones must keep working.
- [x] **4.2 Progress bar you can drag.** A larger touch area, a page number while dragging, jump on release. Right to left for manga, and usable with a screen reader. The same for ebooks.
- [x] **4.3 Jump to a chapter.** Type a number or drag a quick scroller in long lists, plus "Go to where I am".
- [x] **4.4 Volume headings once.** *Cause found:* a chapter without a volume resets the heading (`src/app/series/[id].tsx`).
- [x] **4.5 One place for automatic saving.** Replace Commute buffer, Wi-Fi only, Smart downloads and Keep on this device with one screen: **Off**, **Next chapters**, or **All unread of what I'm reading**, plus "Wi-Fi only" and a storage limit. A single series can still be kept whole. Current choices carry over and no saved chapter is deleted.

## Step 5: finding things (1.50.0)

- [x] **5.1 Home rows with a purpose.**
  - "Just released" means recently published. The 1992 manga must not appear because of a new file.
  - "New on the server" means recently added titles, without what the row above already shows.
  - No title in more than one of the discovery rows.
- [x] **5.2 Discover starts at the start.** Suggest the first volume the reader has not read, never book 2 or 4 before book 1.
- [x] **5.3 Search sees past filters.** "5 found without filters", with one tap to clear them. "Ask for…" only when the server really does not have it.
- [x] **5.4 Calendar for me.** "My library" or "Whole server", starting with mine once the library has something in it. Today and the next release visible at once.
- [x] **5.5 No double series.** First list the doubles and why they exist. Then suggest merges to an admin; never merge automatically. Places, ratings and saved chapters move along.
- [x] **5.6 Formats at a glance.** A clear mark for comic, ebook and audiobook, and a link between versions of one title.
- [x] **5.7 Honest numbers.** The Library count follows the filters ("42 of 5,533").
- [x] **5.8 One name per genre.** "Sci-fi" and "Sci-Fi" become one; saved filters keep working.

## Step 6: polish (1.51.0)

- [x] **6.1** Page text no longer shows through the bottom bar or runs into the clock.
- [x] **6.2** The ebook menu follows Night and Paper.
- [x] **6.3** The dimming behind dialogs covers the whole screen.
- [x] **6.4** Night to System works without a restart. Seen once, so reproduce it first.

## Still to be tested

Not covered in the first test, so there may be more to fix. Do these alongside step 2:

- [ ] Admin pages, two-step sign-in, linking AniList and MyAnimeList, sending a request (with the owner's yes, as it can start a real download).
  - Done: every admin page (web tests, and opened on Android), two-step sign-in (web tests), a request against stand-ins for ManhuaScraper and Chaptarr (web tests).
  - **Blocked:** linking a real AniList or MyAnimeList account needs the owner's sign-in; a request on the live server needs the owner's yes.
- [x] Rating a series and a person's page. *Web tests on both screen sizes.*
- [ ] On a real phone: scrolling, heat and battery, and whether audiobook text matches the voice.
  - **Blocked:** no phone was connected. Android was tested in an emulator only.
- [ ] iPhone and iPad, tablet layout, slow mobile data.
  - Done: Home, a series, the admin pages and an ebook at tablet size on Android.
  - **Blocked:** no Mac or Apple device for iPhone and iPad. Slow mobile data could not be imitated in the emulator (its limit did not apply), so it is not tested.

## Rules for every step

- The test comes first (`docs/testing.md`), and all checks in `AGENTS.md` pass before a release.
- Expo 58 docs are read before any Expo or React Native code.
- Must not get worse: audiobook player, continuous reading, place saving, typo search, large text, server memory.
- Every new text goes through `t()` and into all languages.
- After each release the speed table is measured again on the same phone.

## Decisions for the owner

| Question | Suggestion |
|---|---|
| 18+ for new readers | Hidden until they choose it |
| Readers' "Add" | Asks an admin first, except for trusted readers |
| Automatic saving for new readers | Next chapters, Wi-Fi only |
| Calendar opens on | My library |
| Phone for the measurements | The one used every day |
