# Decisions

Judgment calls made while working through [docs/plan-good-to-great.md](docs/plan-good-to-great.md), newest last. Each says what was chosen, why, and how to undo it.

## How the work is done

- **Branch and worktree.** The work is on the branch `good-to-great`, in its own worktree beside the main checkout, starting from `main` at 1.45.0. The main checkout was not touched.
- **Nothing is merged or released.** The goal says "commit"; the branch was pushed as pull request #84 when the owner asked for it. Merging to `main` cuts a public release, builds the Docker image and uploads to TestFlight, so that stays with the owner. Each step still gets its version number and release notes, so it is ready to merge.
- **Boxes.** The plan had none; every numbered item got one. "Note it in PLAN.md" is taken as a **Blocked** note under the item in the plan itself, because there is no PLAN.md.
- **End-to-end tests in parts.** `npm run e2e:parallel` runs the same tests as `npm run e2e` in parts side by side, each with a server, library and database of its own. 5:00 became 2:40 here.

## Step 0

- **0.1 and 0.2 are not done.** Both change settings on the live server, for every reader, and the plan says each needs the owner's yes. "Don't ask me" is not that yes, so they are marked Blocked with the exact switch to flip. In the code both defaults are the strict ones already.
- **0.4 needed nothing.** `library-filters` was merged as pull request #83; its content is identical to `main`.

## Step 1

- **1.1 to 1.6 share one commit.** They change the same files (cache, Home, series page), and splitting them afterwards would have made commits nobody had tested. Each was built and tested on its own first.
- **The web can't mark pictures as "for later".** The apps send `Purpose: prefetch`, so the server makes those pages after what somebody waits for; a browser does not let a page set that header on a picture. On the web they count as ordinary requests.
- **Opening a prepared chapter waits up to 150 ms for the newest place** from the server, so reading on from another device still lands right. After that it opens on the place it knows.
- **What the app keeps lives in the system's cache folder** (IndexedDB on the web), not in SQLite: it is a copy, one file an answer, and the system may clear it. 24 MB at most, one folder per account and server.
- **Changing the 18+ choice erases what was kept**, so nothing hidden stays on the device. The next opening of each screen then loads as before.
- **A book or audiobook waits for the server to say where the reader is**, 2.5 seconds at most, although its page is kept: the kept place may be older than one from another device.
- **Home's rows are still put together in the app.** The server sends the likeliest cards for each row instead of finished rows, so older servers and newer ones show the same through the same code.
- **The library list keeps every field** the filters use, and is made smaller by leaving out what is empty and by sending only changes. The server remembers the last four versions per reader (66 KB each with 5,500 series), in memory only.
- **The reader's 150 ms wait on leaving stays.** The plan allows a shorter one only after a test on an iPad, and none was available.
- **The tab bar moves in 260 ms instead of 380**, and what is in the search field shows from the first moments of it.

## Step 2

- **2.1 The page made from saved chapters lists only those.** With a kept page (1.46.0) every chapter shows and the ones not saved are greyed out; without one, the phone does not know the others exist. One line above the list gives the reason instead of a note on every row. In the browser nothing is greyed out, because it can't save chapters.
- **2.2 Two causes, not one.** Besides the menu, epub.js itself goes to the start of the page after every new layout, and once lands a page early because it measures too soon. The words being read are now kept as the place until the reader turns a page. The text size used to lose the place too (a wrong comparison), which is fixed.
- **2.3 A new account starts with 18+ hidden, stored as its own choice.** The server's default counts only for readers who pick "Server default", and for accounts from before 1.47.0 that never chose: changing those silently would hide series people read. The first admin starts hidden too. Files whose genre is "Adult", "Hentai", "Erotica", "Pornographic" or "18+" now count as 18+ like the metadata sites' genres do. A series nobody has marked or looked up yet can still not be known to be 18+.
- **2.4 What the library looks like.** I read the titles and numbers of all 9,000 series on the NAS (read only). 508 chapters in 116 series have a numbered side story, extra or epilogue title. Only **Solo Leveling** has the problem in a way that can be recognised: 1.1 to 21.1 have no title, came out after the end, and are exactly as many as its 21 named side stories. Five more finished series have unnamed chapters numbered like that and dated after the end, but nothing says what they are, so they stay where they are for an admin to decide: *Sora & Haena!* (7), *The Beast Next Door* (13), *Capturing Spirits, Catching Feelings* (16), *Heated Exchange* (11), *Leave the Work to Me!* (28).
- **An extra only gets its name as the label when it is numbered and the name is unique in the series** ("Extra 5"). "Omake" after every volume keeps "Chapter 12.5" with its title beside it, or the list could not be told apart.
- **Side stories set apart don't count for AniList and the other sites**, whose chapter numbers they would push up.
- **4.4 was done here**, because the side stories needed the same headings.

## Step 3

- **The language is put into the React Compiler's memory instead of converting about 100 files.** The plan was a `t` from a hook in every component and the language as an argument in every helper. The old texts stay only because compiled components remember them, so that is changed in the one place where they get their memory (`src/shared/i18n/compilerRuntime.js`, given to our own code by `metro.config.js`): each component listens to the language and forgets what it made in another one. Helpers (dates, counts, labels) are covered without touching them, so the plan's main risk is gone, and new code can't forget it. It relies on how the compiler marks an empty place, which is also what React's own hot reload uses; if a later React changes that, the language test in `e2e/languages.spec.ts` fails.
- **26 components the compiler leaves alone** listen by themselves with `useLanguageStamp()`. In place of a lint rule, a server test runs the compiler over the app and fails for one that forgot.
- **No trial on one tab first.** The trial was meant for the conversion; this change is a few lines and is tested on every tab.
- **The choice shows before the server has kept it.** Before, the app waited for the answer first.

## Step 4 (1.49.0)

- **The bar has a line of its own on a phone.** Between the buttons it was about 170 points long, too short to find a page among 60; the buttons now stand under it. On a tablet and the web it stays between them.
- **The bars stay after a jump on the bar**, so a miss can be put right at once. Scrolling still hides them.
- **An ebook jumps before it is measured too**: until the book's locations are ready, the bar goes to the chapter that lies about there.
- **Found on the way:** switching from the strip to pages right after scrolling could go to page 1, and save it: the web sends a last "scrolled to 0" after the strip has gone. It is ignored now.
- **Zoom on Android has a double tap in the middle only.** Taps at the edges turn pages at once, as before; a tap in the middle now waits a quarter of a second for a second one before it shows the bars. While a page is zoomed no tap or swipe turns it. The browser keeps its own zoom, and iOS the system's (without a double tap, as before).
- **The strip is zoomed from its top left corner and scrolled along with the fingers**, so the list, the place and the pages kept in memory work as before. A very long page in page mode is not zoomed; the strip is the place for those.
- **A number, not a quick scroller,** finds a chapter: a magnifying glass beside the order of the list, from 25 chapters on. A number the series does not have goes to the last chapter before it.
- **How the old choices carry over (4.5).** Smart downloads for 3, 5 or 10 series become "All unread" for that many series, without a limit, as they had none, and with "Wi-Fi only" on, as they never used mobile data. Otherwise a commute buffer of 50, 100 or 200 MB becomes "Next chapters" with that limit, and a buffer that was off becomes "Off". Picking "All unread" anew means every series being read, with 2 GB.
- **The limit counts only what is saved by itself**, not chapters the reader saved. At the limit saving stops and nothing is removed. Chapters that smart downloads saved before 1.49.0 can't be told from the reader's own, so they don't count.
- **Turning automatic saving off no longer deletes** the chapters saved ahead (it did for the commute buffer); they leave once read.
- **"Tidy up after reading" moved to the same card**; the sheet with the saved chapters shows the choice and leads there.

## Step 5 (1.50.0)

- **"Recently published" is 90 days** for Just released. A finished series whose earliest chapter is dated three years or more after it began has upload dates, not release dates, and is left out. A series that still runs is believed.
- **New on the server goes by the day the title was added**, not by its newest chapter. New chapters of what you read are in Continue and in the Calendar.
- **On a small server the two rows on top take a quarter of the titles each at most**, or there would be nothing left to discover once a title may stand in one row only.
- **"The first volume not read" is the one after the last you finished**, in either format. If the server does not have that one, or you have it open or on your shelf, nothing of that series is suggested.
- **The calendar's choice is kept with the account**; until someone touches it, it follows whether the library has something in it.
- **A merge changes no file and no chapter.** The folder that goes away shows its chapters under the other series; where both have a chapter, the one of the series that stays shows. That is why it can be undone completely. Moving files would have been final, and would have fought with ManhuaScraper, which keeps writing to its own folder.
- **Two series with different pages on the same site are never called doubles**, whatever their titles: a remake or a second season has its own page.
- **Undoing a merge** gives ratings and shelves back; places read since then stay with the chapter they belong to.
- **Saved chapters follow at the next start of the app**, because the device has to rename its own files. The places kept on the device and the series' reading mode follow with them.
- **The real server's doubles were not merged.** That is the admin's choice, on the new card.
- **The comic's mark only shows on servers with books**, where it says something. The book's and audiobook's always show.
- **A comic and a book are one title** when their names match, also through other titles or the name of the book series. When both name their authors and none is shared, a name of one or two words is not enough ("Monster").

## Step 6 (1.51.0)

- **6.1 The bar is solid on Android** (and on iOS before 26) instead of 85% paper: without a blur, words behind it stay readable. Apple's Liquid Glass and the web's blur stay. The page's colour behind the clock is a strip, not a taller header, so no screen lost space.
- **6.2 All three page colours, not only Night and Paper.** Sepia got its own set; a test checks that every one of them can be read. The clock follows the page too.
- **6.3** The sheets already covered the screen; the dialogs, the wide panels and the website's drawer did not. On Android the dots behind a dialog also stopped above the bottom bar.
- **6.4 Reproduced every time, not once:** choosing Night told Android that the whole app is dark, and "System" then read that back as the system's own answer. "System" now takes it back.
- **Found by the tests:** the admin forms for Chaptarr, ManhuaScraper and the list sites threw away what was typed when the server's settings came in late. Fixed.
