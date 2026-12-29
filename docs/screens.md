# Screens

How the [design system](design-system.md) goes together on each screen. Each section links the design picture (in [docs/design/](design/)) and, where there is one, the app as built (in [docs/screenshots/](screenshots/), taken from the web build with the test library, so covers are plain colours).

There are four places, in the floating tab bar in the apps (phones and tablets, at any width) and in the sidebar on the website (a burger menu in a narrow window): **Home**, **Library**, **Calendar** and **Settings**. Series pages and the reader open over them.

| | Phone | Computer |
| --- | --- | --- |
| Home | ![Home on a phone](screenshots/phone-home.png) | ![Home on a computer](screenshots/desktop-home.png) |
| Library | ![Library on a phone](screenshots/phone-library.png) | ![Library on a computer](screenshots/desktop-library.png) |
| Library filters | ![Filters on a phone](screenshots/phone-library-filters.png) | ![Sorted, filtered on a computer](screenshots/desktop-library-filtered.png) |
| Calendar | ![Calendar on a phone](screenshots/phone-calendar-agenda.png) | ![Calendar on a computer](screenshots/desktop-calendar-agenda.png) |
| Settings | ![Settings on a phone](screenshots/phone-settings.png) | ![Settings, Admin, Users on a computer](screenshots/desktop-settings-admin-users.png) |

## Navigation

Design: [Main](design/Main.png), [HomeRail](design/HomeRail.png), [HomePhone](design/HomePhone.png).

- **Which one (1.33.0)**: the iOS and Android apps always have the floating tab bar, on a phone or a tablet, upright or sideways. The website always has the sidebar; in a window narrower than 900px (a phone's browser too) it turns into a top bar with a burger button. Before 1.33.0 the width alone decided, so a tablet held sideways got the sidebar and a narrow browser window the tab bar.
- **Website, 900px and up**: a 248px sidebar with the mark, the app's name and the server, then Home, Library, Calendar (with a Stamp counting new chapters), Settings at the bottom and the signed-in account with the quick **Show 18+ series** switch (only for accounts allowed 18+). The button beside the name folds it to a 70px rail of icons, remembered on the device.
- **Search** (1.10.0) is on every main screen: a field-like row at the top of the sidebar, and on phones a round button of the same paper beside the tab bar. Since 1.15.0 it opens the Library with its search field ready (see Search), not a page of its own.
- **Website, narrower than 900px**: a 56px top bar in the sidebar's colour with the burger button (a seal dot on it when Calendar has something new), the mark (it goes Home, as does the sidebar's mark and name, 1.33.1) and the name of the place you are in, and the Search button on the right. The burger slides the sidebar out from the left as a 280px drawer over the toned-back page, the same as the wide sidebar opened out, with a cross where the fold button is. A place goes there and closes the drawer; the scrim, the cross and Escape close it too. Holding a place in it switches 18+ as in the sidebar.
- **Apps (phones and tablets)**: a tab bar with the same four places, floating over the page instead of sitting in a separate band: a rounded pill of glass (Apple's Liquid Glass on iOS 26, 1.42.0; solid paper elsewhere, 1.51.0), inset from the edges of the screen and at most 520px wide. The page runs under it and leaves room at its end. The active place is a solid ink pill; Calendar carries a seal dot when something is new. Tapping Settings while in it goes back to its menu. While chapters are being saved, the SavingBand floats above it ("Saving Salt & Thunder, Chapter 41, 2 more waiting") and opens the device sheet.

## Home

Design: [Main](design/Main.png), [HomePhone](design/HomePhone.png), [HomeTablet](design/HomeTablet.png), [HomeAllRead](design/HomeAllRead.png), [HomeFirst](design/HomeFirst.png), [NightHome](design/NightHome.png), [NightHomeWide](design/NightHomeWide.png). In the app: `src/app/(tabs)/index.tsx`.

1. PageHeader: a greeting ("Good morning", "Good afternoon", "Good evening") and one line, "2 new chapters today, 14 waiting on your shelf". Search sits on the right (a field on wide screens, an icon Button on phones). It opens Library on **Everything**, with the words typed in the Library's search field, or with that field ready when nothing was typed.
2. Home has three moods:
   - **Reading** (since 1.8.0): one **Continue reading** row that scrolls sideways. It starts with the Bookmark for what was open last, a series or a book. A series' Bookmark shows its artwork (not the page), the series title in a caption and the Obi "Continue Chapter 4, page 9 of 24"; the artwork, with its **All chapters** pill, opens the series page, the Obi the page itself. A book's Bookmark shows its cover standing on its stock in screentone with the title and author, and the Obi "Continue reading, 34% read" or "Continue listening, 3 h left". Everything else in progress, series and books mixed and the last touched first, follows as small cards two to a column, each half the Bookmark's height: the cover opens the series or the book's page, the rest goes on reading or listening. On a phone the Bookmark leaves the edge of the next column in sight and the row snaps to each column; on wide screens the Bookmark is 440px wide and back and forward buttons sit beside the heading when the row is longer than the screen.
   - **All read**: the glint Symbol on a wakaba panel, "All read", and "New chapters show up here as your server downloads them."
   - **First day** (nothing on the shelf, nothing read): the title is "Welcome" and the line counts the series on the server. "Start here" is a Bookmark with the series that arrived last and "Start Chapter 1".
3. Rows of covers, each only when it has something, each with a heading, a short line and **See more**:
   - **Just released** (by release date since 1.17.0): published in the last 90 days (1.50.0), series by the day their newest chapter came out, mixed with ebooks and audiobooks by the day they were published, the latest first; on the same day, what arrived last first. What has no date is left out, and so is a finished series whose dates are plainly the days its files were uploaded. Under a cover: the chapter that came out and when ("Chapter 12, yesterday", "Audiobook, 2019"). Series on your shelf carry their unread Stamp.
   - **New on the server** (1.17.0; titles instead of chapters since 1.50.0): the series, ebooks and audiobooks added last, without those in the row above. Under a cover: how many chapters, and when it arrived.
   - **Discover manhua** ("Start something new" when everything is read), **Discover books** and **Discover audiobooks** (1.23.0): picked for each reader by the server (`GET /api/for-you`), from what they read lately and most, their ratings, saves and drops, the mood their last reads show, the time of year and what they opened or kept scrolling past. Nothing to set. The line under each cover says why ("Like X", "Winter pick", "Something different"); wide screens show the mood beside the title. An older server: closest to the genres you read, as before.
   - **Short reads**: under 10 chapters, not started.
   - **Read again**: finished series on your shelf.

   No title stands in more than one of the discovery rows (1.50.0), in whatever format. Covers carry a FormatMark (comic, ebook, audiobook) when the server has books.

   In a row an audiobook's square cover is a little wider than a 2:3 cover. On a phone a row scrolls sideways; on wide screens it shows as many covers as fit on one line. **See more** opens a full page of that row, for every row (1.17.0; before, Just released and the book rows opened the Library with a sort or a filter): `src/app/more/[kind].tsx`, the row's whole list in the row's order as a grid of covers, with a back button, the row's name and a line that says the order, the Seal to add or remove each one and a Balloon that says it happened. Series and books can stand in one grid (a book's cover is 2:3 there, like in the Library; a page of audiobooks alone keeps them square). The pages of Just released and New on the server keep the line under each cover (which chapter, when). (Before 1.8.0 Home also had New on your shelf, Your books, Continue listening and New books; they are part of the rows above now. The first day's own row "New on your server" is gone with 1.17.0: New on the server is there every day.)

![The Continue row on a phone, swiped to the cards two to a column](screenshots/phone-home-continue.png)

Loading shows a Skeleton of this layout in tone dots. When the server can't be reached, the vein Symbol says so, with Try again and, in the apps, "Read what is on this device".

## Library

Design: [Library](design/Library.png), [LibraryPhone](design/LibraryPhone.png), [LibraryEmpty](design/LibraryEmpty.png), [LibraryOffline](design/LibraryOffline.png), [NightLibrary](design/NightLibrary.png). In the app: `src/app/(tabs)/library.tsx`.

One list of everything (1.10.0): manhua, books and audiobooks mixed, from My library or the whole server. Only two controls, so the grid starts high on a phone:

1. PageHeader "Library" with what it shows: "My library, 7 of 12 on the server" "Everything on the server, 12" or "What you started, 5 of 12 on the server" (the server's address on wide screens). On the right, level with the title, **Ask** ("Ask for something" on wide screens) when ManhuaScraper or Chaptarr is connected; on wide screens the search field stands before it (see Search). While a search is on, the line says where it looks and what it found: "“solo” in My library, 3 found".
2. One row: **Sort** (an outline Button with the sort's name and an arrow up or down) on the left, **Filter** on the right. On wide screens the filters that are on stand between them as filled FilterChips in one line that scrolls sideways (tapping one turns it off). Phones have no room for that (1.15.0): there the Filter Button alone says that filters are on, and how many; its Sheet says which.
   - **Sort** opens a Sheet of five orders (**A to Z**, **Just released**, **New on the server**, **Last read**, **Most chapters**) and **Order: Ascending / Descending**. **Just released** goes by the day the newest chapter came out (the chapters' own dates; released the same day, what arrived last comes first; without a date, last whichever way round). **New on the server** goes by when the newest chapter arrived. **Last read** lists only what was read; with nothing read it says so and offers A to Z. Books count as one chapter, unread until finished; Just released uses when a book was published, New on the server when it came.
   - **Filter** opens a Sheet with pages (1.14.0). The first page is short: **Library** (My library / Everything / Started, with counts; it opens on My library when the shelf has something; Started, 1.45.0, is whatever was opened or read, on the shelf or not), **Show** (**Unread** with its count; in the apps **On this device**; **18+ series** for accounts allowed 18+, which shows or hides 18+ for the account at once, with a Balloon; while they show, **Only 18+**, 1.45.0, which leaves nothing else and is off again while 18+ is hidden), then a hairline and one row for each kind of filter: its name, what is picked ("Action, Fantasy +2", or a muted "Any") and a chevron. A row opens its page in the same Sheet: a back arrow, the page's name, **Clear** for that page, a line of help where it needs one, a search field when there are more than 16 values, and the values as FilterChips with counts (picked ones first, then the most common, 40 at a time with **Show more**). The pages: **My status** (Reading, Plan to read, Completed, Paused, Dropped, Not started: one for each card, the reader's own status in My library, else from what they read), **Media** (Manhua, Books, Audiobooks, when more than one is there), **Released** (when the newest chapter came out), **Series status**, **Type**, **Genres**, **Tags**, **Staff** and **Studios and publishers** (who is credited; a studio is a publisher, a credit named like one, or the studio in brackets behind an artist). Only values the library has. Different kinds must all match; within one kind any value does. A page with little on it is as tall as the first, so the Sheet doesn't jump. A page slides in from the right (1.20.0); a swipe right on it goes back to the first page, the page following the finger with the first page coming in beneath, as everywhere else on iOS. Let go a third of the way across or with a flick and it goes back, less and it springs back into place; up and down stays with the page's list and the Sheet's swipe down. The back arrow, Back (Android) and Escape slide it away the same way before they close the Sheet. The Filter Button turns ink and counts what is on ("Filter, 2"). Everything is kept on this device.
   - Links still choose: a tag on a series page opens Everything with only that tag. (Home's **See more** no longer leads here, 1.17.0: every row has a page of its own.)
3. A search that finds nothing offers **Ask for** the words, **Clear filters** when filters are on, and, in My library, what the rest of the server has (**Show 3 from everything**). When it does find something in My library and there is more outside it, a link under the row says so ("3 more outside My library").
4. The shelf of SeriesTiles and book tiles (audiobooks' square art at the foot of a 2:3 tile, so the rows stay even), three columns on a phone and more as the width allows (covers at least 104px wide, 128px on wide screens). A tile has the unread Stamp, the 18+ Badge, a progress pill, and the Seal in its lower right corner: stamped when the series is on the shelf, dashed and empty when it isn't (on the web, only under the pointer). Tapping the Seal adds the series, or removes it after a yes in the confirm dialog (1.45.0, wherever something leaves My library), and a Balloon at the bottom says so: "Added to your library." or "Removed from your library. Your place is kept." A green tick before the second line means chapters are saved on this device.

With nothing on the shelf: Empty with the silence Symbol, "Nothing on your shelf yet", and **Show everything**. When nothing matches: the sweat Symbol, "No series or books match". Offline (apps): only what is saved on this device, with the asleep Balloon "You are offline. Showing what is on this device."

## Search (1.15.0)

In the app: the Library itself (`src/app/(tabs)/library.tsx`, `src/domains/library/components/LibrarySearch.tsx`, `src/domains/library/model/search.ts`). From 1.10.0 to 1.14.0 the search was a page of its own with its own list of results; now it narrows the Library's list, together with the filters and in the order of the sort. The old `/search` address opens the Library.

- **Where the field is.** On phones the navigation's round search button opens the Library with the field in the tab bar's place, above the keyboard, floating over the list. In the apps the tab bar turns into it (1.42.0): the places draw together into a round button with the place you came from, which goes back there, and the search button flows out over the rest as the field, with the cross that ends the search inside it (Back on Android does too). On wide screens the field is always in the Library's header, 300px wide (220px on a narrow window), with a cross that empties it (Escape does too); the sidebar's Search row puts the cursor in it.
- **What it finds.** Every word of the search has to be in the title (books: also authors, narrators and series), in any order, whatever the case or the accents. It forgives typos (1.32.0): a word of four letters or more may be a letter off (missing, extra, wrong, or two swapped; two from eight letters on), from five letters also while still being typed; what holds every word as typed comes first, then the fuzzy finds (`search.ts`). A moment after typing stops the server adds the series it finds by other titles, people and tags (`/api/search`), and the people and companies it found show as a row of pictures above the shelf, each opening their page.
- **With the filters and the sort.** The search only looks through what the Library shows: My library or Everything, and whatever Filter leaves. The results stand in the order of the sort; under **Last read** a search also lists what was never read, after the rest. The Filter Sheet's **Show N** counts what the search and the filters leave together.
- **Links.** Home's search opens the Library on Everything with the words typed, or with the field ready when nothing was typed. The navigation's search leaves the Library as it stands, words included.

## Calendar

Design: [Updates](design/Updates.png), [UpdatesWide](design/UpdatesWide.png), [NightUpdates](design/NightUpdates.png) for the day list. In the app: `src/app/(tabs)/calendar.tsx`, `src/domains/calendar/model/calendar.ts`. Calendar took the place of Updates in 1.2.0 and became one agenda in 1.3.0; old `/updates` links open it.

PageHeader "Calendar" with a **Today** Button that scrolls back to Today. A Segmented (1.50.0) picks **My library** or **Whole server**, kept as the account's preference; until it is touched it is My library once the shelf has something. A line above the days names the next release. One list, day by day, each day a CaptionBox ("Yesterday", "Today", "Tomorrow", then "Thursday 3 December").

- It opens on **Today**, its CaptionBox followed by a keyline rule to the edge: what the server got today, series whose next chapter is late ("Chapter 61, 3 days late", Badge Late) and what is due today.
- **Above**, the days before, CaptionBoxes in `muted-foreground`: what arrived, one row per series a day however many chapters came ("Chapters 1 to 50"); series in your library first. Unread rows carry the seal dot, read ones the check and `muted-foreground`. A single chapter opens in the reader, several open the series. Scrolling up loads two more weeks of days with chapters at a time (the Loader shows meanwhile), until "Nothing came in before this."
- **Below** (with ManhuaScraper connected), the next five weeks of its release calendar: the series expected each day, their chapters and a Badge, a date the site gave ("Free at 18:00", solid) or a guess from the series' rhythm ("Likely", "Maybe", "A guess"). Last **On a break**, series on hiatus with their last chapter. A row opens the series when it is on this server. Without ManhuaScraper the list ends at Today.

The design's Issue (the reading week) is left out: the app does not count how much you read.

## Series

Design: [Series](design/Series.png), [SeriesWide](design/SeriesWide.png), [SeriesMenu](design/SeriesMenu.png), [ChapterMenu](design/ChapterMenu.png), [SeriesDevice](design/SeriesDevice.png), [Confirm](design/Confirm.png), [NightSeries](design/NightSeries.png). In the app: `src/app/series/[id].tsx`.

![A series on a computer](screenshots/desktop-series.png) ![A series on a phone](screenshots/phone-series.png)

Since 1.1.0 the page is split in two, so the chapters come right after the header and nothing sits on the artwork:

1. A **top bar** on the page's own paper, above the banner: outline icon Buttons for Back and the menu, and the series title once the page's own title has scrolled away (with a hairline under the bar). The design put these Buttons on the banner; on phones they covered most of it.
2. **SeriesHeader**: the banner (176px high on phones, 240px on wide screens) fading into the page in dots, shown whole. The cover (116px, 176px wide) reaches up into the banner; what stands beside it starts below the banner: the Badges for type, status, dates, score and 18+ on phones; the title, alternative title, authors and artists, the Badges and the library row on wide screens.
3. On phones, below the cover: the title (display face), alternative title, authors and artists, then the library row.
4. The library row: a small outline Button with the Seal inside, "In my library" or "Add to library", and one line of facts, "5 chapters, 2 unread". A Balloon confirms the change.
5. The **Obi** runs across the page: "Start reading Chapter 1", "Continue Chapter 4, page 9 of 24", or, when everything is read, the ink "All read. Read again".
6. The Segmented **Chapters | About**, which stays under the top bar while the page scrolls, with the sort Button (Newest first, Oldest first) on the Chapters side. Switching starts the other tab at its top. The page opens on Chapters.
7. **Chapters**: the ManhuaScraper line when it is connected, then a CaptionBox per volume. Each row: the seal dot (unread) or a check (read), the chapter and its name (on a second line on phones), a dotted leader, the date, and `more`. The chapter in progress sits on `seal-wash` with "page 9 of 24" in `seal-ink`.
8. **About**: the synopsis (six lines, then "Show more"), tags as outline Badges with their rank (spoiler tags behind a link); **a tag opens the Library on Everything with only that tag filtered** (1.9.0); your rating out of 10 (ten boxes across) and your linked lists; in the apps, **Keep on this device** (a Switch that saves new chapters as they arrive, with what is saved and its size); Cast and Staff as 4:5 portrait panels (side by side on wide screens; staff without a picture show their initials on a stock in tone, and each opens their page, with **All people** beside the heading), Related series as covers, Links as outline Buttons, and **Details** (other titles, the first six with "N more titles", authors, artists, publishers, volumes). Authors, artists and publishers are underlined names that open their pages. On phones each fact is its label with the value under it; until 1.9.0 the values had no height in the apps (a growing Text in a column), so Details looked empty there.

## People (1.9.0)

In the app: `src/app/people/[id].tsx` (one person or company), `src/app/people/index.tsx` (everyone), `src/domains/people/components/People.tsx`.

- **A person's page**: the top bar (Back, their name once it scrolled away); their picture (4:5; a company's mark is square; initials on a stock in tone when no site has one), name in the display face, native name, Badges for what they do (Story, Art, other roles in wash), one line of facts (born, from, active since, occupation), the other names they go by, what the sites say about them (five lines, then "Show more"), and outline Buttons to AniList, MangaUpdates and their website. A publisher says how many series it has in all on MangaUpdates.
- **Works** stays under the top bar while the page scrolls: how long and how many ("2012 – 2024, 9 works, 3 on this server"), the Segmented **All | On this server**, and Oldest first / Newest first.
- The **timeline**: a hairline rail down the left with a diamond and a CaptionBox for each year, and a dot for each work. Works on this server are ruled cards with a filled dot, their cover, roles and date, type and "3 unread", and the Seal when they are in My library; they open the series. Works elsewhere (AniList, MangaUpdates) have a hollow dot and no card, their cover from the site and the `external` icon; they open the site. Works without a date close the list under "Date not known". 18+ works stay hidden for readers who hide 18+.
- **People** (`/people`): a search field, FilterChips **Everyone, Authors, Artists, Other staff, Publishers**, and Most series / A to Z. Each row: picture, name and native name, what they do, how many series here, a chevron.

Phones get 20px at the sides. On wide screens it is one centred column, at most 936px wide.

Menus are Sheets. The series menu: mark all as read or unread (after a yes in the confirm dialog), save unread or all chapters to this device (apps), and add to or remove from My library. The chapter menu: mark read or unread, mark this and earlier as read, save or remove from this device (apps).

## Audiobook player and mini player

In the app: `src/app/book/listen/[id].tsx`, `src/domains/books/components/MiniPlayer.tsx`, `src/domains/books/components/BookText.tsx`.

<img src="screenshots/phone-player-text.png" alt="The audiobook player with the book's text on a phone" width="300"> <img src="screenshots/phone-mini-player.png" alt="The mini player above the tab bar on a phone" width="300">

![The audiobook player with the text beside it on a computer](screenshots/desktop-player-text.png)

- **The player**: the cover, the book, the chapter in seal, a seek bar over the chapter (a tap on "This chapter" switches to the whole book), previous chapter, back and forward by the skip length, play, next chapter, and three small Buttons: speed, the sleep timer and **Text**. The chapter list is the button in the top right corner.
- **Text** (1.16.0) shows the book's text to read along, like the lyrics of a song: the chapter being read, the line it has reached on `accent` with a seal rule, kept a third of the way down the panel. A tap on a line plays from there. Scrolling by hand stops the following, and **Back to the line being read** takes it up again. On a phone the text takes the cover's place: the book in one line above it, the controls below. On a wide screen the player stays on the left and the text stands beside it in a ruled card. The choice is kept on this device. The text comes from the same book's EPUB in the library, and the marked line is an estimate (see [server.md](server.md)); the panel says so in one line. Without that ebook it says what is missing, with **Ask for the ebook** when Chaptarr is connected. Where the audiobook has something the ebook lacks (opening credits), it says there is no text for this part.
- **The mini player** is on every screen while a book is loaded (1.16.0; before, only on the tabs): the cover, the title, the chapter, play or pause, the cross that stops, and a thin line of how far in. On a phone it floats above the tab bar, and at the bottom edge on screens without one (a series, a book, a person, a list); on a wide screen it is a card in the bottom right corner. In a reader it comes and goes with the bars and sits above the bottom one. While the Library's search bar is out on a phone, the bar carries it above its field, so the keyboard lifts both. Only the player itself has none. Pages leave room at their end so the last row scrolls out from under it.

## Reader

Design: [Reader](design/Reader.png), [ReaderMenu](design/ReaderMenu.png), [ReaderEnd](design/ReaderEnd.png), [ReaderCaughtUp](design/ReaderCaughtUp.png). In the app: `src/app/read/[id].tsx`.

<img src="screenshots/phone-reader.png" alt="The reader with its menu on a phone" width="300">

- Pages on `reader` black, edge to edge. Nothing in the reader follows the theme. Without the menu, only the page number shows, in the outer bottom corner.
- A tap in the middle shows the menu: on top, Back, the series and the chapter; at the bottom, a bar across the screen with previous chapter, the page number, next chapter, and the mode (Vertical or Paged, and the direction in paged mode). The Scrubber (1.49.0), a seal progress line on a dotted track that can be dragged, has a line of its own above the buttons on a phone and stands between them on wide screens; the page shows over the finger.
- Android zooms with two fingers or a double tap (1.49.0), pages and the strip; iOS has the system's zoom.
- After the last page comes the **EndCard** (in paged mode, as its own page), and after it the next chapter, so reading just goes on; the header, page number and address follow the chapter being read. The EndCard: the Seal, "Chapter 4, read", "4 of 5 chapters in Tower of Tests" with a dot per chapter, then "To be continued" and the seal Button "Next: Chapter 5" with a line saying it follows right here, or "You're caught up" with **Find something new** and **Back to the series**. Reaching the end of the last page marks the chapter read and, when **Tidy up after reading** is on, starts the week after which it leaves this device.

## Settings

Design: [Settings](design/Settings.png), [SettingsWide](design/SettingsWide.png), [SettingsAdmin](design/SettingsAdmin.png). In the app: `src/app/(tabs)/settings/` (one file per page), `src/domains/settings/components/SettingsNav.tsx` (menu and page frame), `SettingsSections.tsx`, `AccountSettings.tsx`, `AdminSettings.tsx`, `ListsSettings.tsx`.

Since 1.2.0 Settings is a menu of pages. On phones the menu fills the screen and a page opens over it with Back; tapping Settings in the tab bar again goes back to the menu. On wide screens the menu stays in a 340px column and the page shows beside it (Account first).

The menu: the **Show 18+ series** switch at the top (accounts allowed 18+), then **You**: the account (avatar, name, role), **Reading**, **Appearance**, **Language**, **Your taste** (1.44.0), **Lists**, **On this device** (apps); then **Server**: **Admin** (admins), **About** and **Privacy** (1.35.0). Each row has an icon, a line saying what is set now, and a chevron. Each page holds the hairline Cards it had before:

- **Account**: who is signed in, Sign out, 18+ (Server default, Show, Hide) and changing the password.
- **Reading**: how the reader starts for each kind (manga, manhwa, manhua, other comics: vertical, paged, or paged right to left; ebooks: pages or scroll), space between pages, page width on large screens, tapping the edges, keeping the screen on (apps), and resetting per-series modes and directions.
- **Appearance**: System, Paper or Night.
- **Your taste** (1.44.0, `src/domains/taste/`): what Discover goes by for this reader, as a comic page. Each genre is a panel as big as it counts, with screentone rising in the ones mostly from the last two weeks and the covers it comes from; a tap opens a Sheet with those series and books and how much each adds. Below: what counts against (dashed), the mood of the last 30 days as dots, the names they come back to (apart, because they count for so much that they would crowd out the genres), and where it all comes from. Nothing to set, and no totals: the app does not keep score.
- **Lists**: the reader's AniList and MyAnimeList (or a line saying an admin sets them up first).
- **On this device** (apps): saved chapters with **Manage**, and **Automatic saving** (1.49.0): Off, Next chapters or All unread, a storage limit, Wi-Fi only and **Tidy up after reading**.
- **About**: the ManhuaReader server and its version, clearing the image cache (apps), the app's version.
- **Privacy** (1.35.0): what is kept on the server and on the device, what goes to other sites, who can see it and how to remove it, a hairline Card per subject (the same words as [docs/privacy.md](privacy.md)).
- **Admin**, a menu of its own: **Library folders** (add, remove, read now, counts, details look-ups, the 18+ default, the webhook for ManhuaScraper, series that need a match), **ManhuaScraper** (optional connection), **List sites**, **Users**, and **Requests** when ManhuaScraper or Chaptarr is connected. The Chaptarr and ManhuaScraper rows say whether they are connected. Each opens its own page with Back to Admin.

## Saved on this device (apps)

Design: [DeviceSheet](design/DeviceSheet.png), [DeviceSheetEmpty](design/DeviceSheetEmpty.png). In the app: `src/domains/reader/components/DeviceSheet.tsx`.

A Sheet, from the SavingBand, the On this device chip or **Settings › Manage**: what is saving now with its progress and **Cancel all**, then the saved chapters by series, each with its size and a button to remove the series. With nothing saved: the silence Symbol, "Nothing saved on this device".

## Sign in

Design: [SignIn](design/SignIn.png), [FirstAccount](design/FirstAccount.png). In the app: `src/app/login.tsx`.

The mark at 56px, "ManhuaReader" in `title-xl`, "Read your library anywhere.", then labelled fields with icons (server address in the apps, user name, password) and one large Button, "Sign in". A new server asks for the first account instead, an admin, with the password twice.

## States

Design: [Loading](design/Loading.png), [Error](design/Error.png). Loading is the Loader or a Skeleton in tone dots, never a spinner. A failure is the vein Symbol on a sakura panel with what happened and **Try again**.
