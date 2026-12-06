# Screens

How the [design system](design-system.md) goes together on each screen. Each section links the design picture (in [docs/design/](design/)) and, where there is one, the app as built (in [docs/screenshots/](screenshots/), taken from the web build with the test library, so covers are plain colours).

There are four places, in the sidebar on wide screens and in the tab bar on phones: **Home**, **Library**, **Updates** and **Settings**. Series pages and the reader open over them.

| | Phone | Computer |
| --- | --- | --- |
| Home | ![Home on a phone](screenshots/phone-home.png) | ![Home on a computer](screenshots/desktop-home.png) |
| Library | ![Library on a phone](screenshots/phone-library.png) | ![Library on a computer](screenshots/desktop-library.png) |

## Navigation

Design: [Main](design/Main.png), [HomeRail](design/HomeRail.png), [HomePhone](design/HomePhone.png).

- **Wide (900px and up)**: a 248px sidebar with the mark, the app's name and the server, then Home, Library, Updates (with a Stamp counting new chapters), Settings at the bottom and the signed-in account. The button beside the name folds it to a 70px rail of icons, remembered on the device.
- **Phone and tablet in portrait**: a tab bar with the same four places, floating over the page instead of sitting in a separate band: a rounded pill with a hairline edge, slightly see-through (blurred on the web), inset from the edges of the screen and at most 520px wide. The page runs under it and leaves room at its end. The active place is a solid ink pill; Updates carries a seal dot when something is new. While chapters are being saved, the SavingBand floats above it ("Saving Salt & Thunder, Chapter 41, 2 more waiting") and opens the device sheet.

## Home

Design: [Main](design/Main.png), [HomePhone](design/HomePhone.png), [HomeTablet](design/HomeTablet.png), [HomeAllRead](design/HomeAllRead.png), [HomeFirst](design/HomeFirst.png), [NightHome](design/NightHome.png), [NightHomeWide](design/NightHomeWide.png). In the app: `src/app/(tabs)/index.tsx`.

1. PageHeader: a greeting ("Good morning", "Good afternoon", "Good evening") and one line, "2 new chapters today, 14 waiting on your shelf". Search sits on the right (a field on wide screens, an icon Button on phones). It opens Library on **Everything**, with the words typed, or with the search field focused when nothing was typed.
2. Home has three moods:
   - **Reading**: the Bookmark for the series read last, showing its artwork (not the page), the series title in a caption and the Obi "Continue Chapter 4, page 9 of 24". The artwork, with its **All chapters** pill, opens the series page with every chapter; the Obi opens the page itself. Other part-read series follow as ContinueCards, beside it under "Also open" on wide screens, under "Continue reading" on phones. A ContinueCard is the same: its cover opens the series, its title and progress open the chapter.
   - **All read**: the glint Symbol on a wakaba panel, "All read", and "New chapters show up here as your server downloads them."
   - **First day** (nothing on the shelf, nothing read): the title is "Welcome" and the line counts the series on the server. "Start here" is a Bookmark with the newest series and "Start Chapter 1".
3. Rows of covers, each only when it has something, each with a heading, a short line and **See more**:
   - **New on your shelf**: the newest chapters of series in your library. See more opens Updates on My library.
   - **Just released**: the newest chapters on the whole server. See more opens Updates on Everything. When your shelf has no new chapters, this row is the only one with chapters.
   - **Discover** ("Start something new" when everything is read): series not on your shelf, closest to the genres you read. On the first day it is **New on your server**, the latest arrivals.
   - **Short reads**: under 10 chapters, not started.
   - **Read again**: finished series on your shelf.

   On a phone a row scrolls sideways; on wide screens it shows as many covers as fit on one line. See more for Discover, New on your server, Short reads and Read again opens a full page of that list (`src/app/more/[kind].tsx`): the same covers in a grid, with the Seal to add or remove each one and a Balloon that says it happened.

Loading shows a Skeleton of this layout in tone dots. When the server can't be reached, the vein Symbol says so, with Try again and, in the apps, "Read what is on this device".

## Library

Design: [Library](design/Library.png), [LibraryPhone](design/LibraryPhone.png), [LibraryEmpty](design/LibraryEmpty.png), [LibraryOffline](design/LibraryOffline.png), [NightLibrary](design/NightLibrary.png). In the app: `src/app/(tabs)/library.tsx`.

My library and the server library are one screen now:

1. PageHeader "Library" with "7 on your shelf, 12 on the server" (the server's address on wide screens). Search ("Search everything") on the right on wide screens, under the title on phones.
2. Segmented **My library** / **Everything**. It opens on My library when the shelf has something, otherwise on Everything. A link can choose: **See more** under New on your shelf opens My library, Home's search opens Everything.
3. Sort: a Segmented A–Z / Recent / Most unread on wide screens, one Button that turns through them on phones. FilterChips **Unread only** and, in the apps, **On this device**.
4. The shelf of SeriesTiles, three columns on a phone and more as the width allows (covers at least 104px wide, 128px on wide screens). A tile has the unread Stamp, the 18+ Badge, a progress pill, and the Seal in its lower right corner: stamped when the series is on the shelf, dashed and empty when it isn't (on the web, only under the pointer). Tapping the Seal adds or removes the series, and a Balloon at the bottom says so: "Added to your library." or "Removed from your library. Your place is kept." A green tick before the second line means chapters are saved on this device.

With nothing on the shelf: Empty with the silence Symbol, "Nothing on your shelf yet", and **Show everything**. When no series matches: the sweat Symbol, "No series match". Offline (apps): only what is saved on this device, with the asleep Balloon "You are offline. Showing what is on this device."

## Updates

Design: [Updates](design/Updates.png), [UpdatesWide](design/UpdatesWide.png), [NightUpdates](design/NightUpdates.png). In the app: `src/app/(tabs)/updates.tsx`.

PageHeader "Updates", "New chapters as your server downloads them." Then the Segmented scope (My library, Everything), opened on the scope a link asks for, and the chapters by day, each day headed by a CaptionBox ("Today", "Yesterday", then the date written out, "Thursday 3 December"). Unread rows carry the seal dot; read ones the check and `muted-foreground`. The design's Issue (the reading week) is left out: the app does not count how much you read.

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
8. **About**: the synopsis (six lines, then "Show more"), tags as outline Badges with their rank (spoiler tags behind a link); your rating out of 10 (ten boxes across) and your linked lists; in the apps, **Keep on this device** (a Switch that saves new chapters as they arrive, with what is saved and its size); Cast and Staff as 4:5 portrait panels (side by side on wide screens), Related series as covers, Links as outline Buttons, and **Details** (other titles, authors, artists, publishers, volumes).

Phones get 20px at the sides. On wide screens it is one centred column, at most 936px wide.

Menus are Sheets. The series menu: mark all as read or unread (after a yes in the confirm dialog), save unread or all chapters to this device (apps), and add to or remove from My library. The chapter menu: mark read or unread, mark this and earlier as read, save or remove from this device (apps).

## Reader

Design: [Reader](design/Reader.png), [ReaderMenu](design/ReaderMenu.png), [ReaderEnd](design/ReaderEnd.png), [ReaderCaughtUp](design/ReaderCaughtUp.png). In the app: `src/app/read/[id].tsx`.

<img src="screenshots/phone-reader.png" alt="The reader with its menu on a phone" width="300">

- Pages on `reader` black, edge to edge. Nothing in the reader follows the theme. Without the menu, only the page number shows, in the outer bottom corner.
- A tap in the middle shows the menu: on top, Back, the series and the chapter; at the bottom, a bar across the screen with previous chapter, the page number over a seal progress line on a dotted track, next chapter, and the mode (Vertical or Paged, and the direction in paged mode).
- After the last page comes the **EndCard** (in paged mode, as its own page), and after it the next chapter, so reading just goes on; the header, page number and address follow the chapter being read. The EndCard: the Seal, "Chapter 4, read", "4 of 5 chapters in Tower of Tests" with a dot per chapter, then "To be continued" and the seal Button "Next: Chapter 5" with a line saying it follows right here, or "You're caught up" with **Find something new** and **Back to the series**. Reaching the end of the last page marks the chapter read and, when **Tidy up after reading** is on, starts the week after which it leaves this device.

## Settings

Design: [Settings](design/Settings.png), [SettingsWide](design/SettingsWide.png), [SettingsAdmin](design/SettingsAdmin.png). In the app: `src/app/(tabs)/settings.tsx`.

Hairline Cards, one per subject, in two columns on wide screens and one centred column (at most 680px) on phones and tablets in portrait. Rows put a Switch or Button on the right and Segmented controls below the words; a destructive Button sits last in its Card.

- **Reading**: reading mode, page direction, space between pages, page width on large screens, tapping the edges, keeping the screen on (apps), and resetting per-series modes.
- **Appearance**: System, Paper or Night.
- **Account**: who is signed in, Sign out, 18+ (Server default, Show, Hide) and changing the password.
- **Library**, **ManhuaScraper (optional)** and **Users** (admins): the library folders (add, remove, read now, counts), details look-ups on or off, the 18+ default, the webhook address and secret for ManhuaScraper, the series that need a match; the optional ManhuaScraper connection (address, API key, Test, with a Connected badge); and accounts (add, edit, sign out everywhere, remove).
- **On this device** (apps): saved chapters with **Manage**, which opens the device sheet, and **Tidy up after reading**: a chapter leaves the device a week after you finish it.
- **Server**: the ManhuaReader server and its version, and clearing the image cache (apps).

## Saved on this device (apps)

Design: [DeviceSheet](design/DeviceSheet.png), [DeviceSheetEmpty](design/DeviceSheetEmpty.png). In the app: `src/components/DeviceSheet.tsx`.

A Sheet, from the SavingBand, the On this device chip or **Settings › Manage**: what is saving now with its progress and **Cancel all**, then the saved chapters by series, each with its size and a button to remove the series. With nothing saved: the silence Symbol, "Nothing saved on this device".

## Sign in

Design: [SignIn](design/SignIn.png), [FirstAccount](design/FirstAccount.png). In the app: `src/app/login.tsx`.

The mark at 56px, "ManhuaReader" in `title-xl`, "Read your library anywhere.", then labelled fields with icons (server address in the apps, user name, password) and one large Button, "Sign in". A new server asks for the first account instead, an admin, with the password twice.

## States

Design: [Loading](design/Loading.png), [Error](design/Error.png). Loading is the Loader or a Skeleton in tone dots, never a spinner. A failure is the vein Symbol on a sakura panel with what happened and **Try again**.
