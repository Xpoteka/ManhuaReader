# ManhuaReader

Self-hosted manga, manhwa and manhua reader for your [ManhuaScraper](https://github.com/Xpoteka/ManhuaScraper) library. Works in the browser on desktop and mobile, with native Android and iOS apps, reading progress sync, vertical and paged modes, and offline downloads.

ManhuaReader has its own server: accounts, reading progress, everyone's library and 18+ choices live there. ManhuaScraper only indexes and downloads; the server reads the library from it with its API key.

<p>
  <img src="docs/screenshots/desktop-home.png" alt="Home on a computer" width="70%">
  <img src="docs/screenshots/phone-reader.png" alt="Reading on a phone" width="22%">
</p>

## Features

- **One app for every screen**: a web app for desktop and phone browsers, an Android app (APK on every release) and an iOS/iPadOS app (TestFlight). Built with [Expo](https://expo.dev) and React Native from one codebase.
- **Home** opens at the series you were reading, then rows of what is new on your shelf, what was just released, and something to read next from your server, each with **See more**.
- **Library**: your own shelf and everything ManhuaScraper downloaded, one tap apart. Covers, unread counts, search, sorting and filters; add a series with the Seal on its cover.
- **Updates**: the newest downloaded chapters, by day, for your library or everything.
- **Series pages** with banner, score, tags, characters, staff, related series and links (ManhuaScraper 2.2.0+), description, and the chapter list (by volume) with read marks and where you stopped. Mark chapters read or unread, one by one, "this and earlier", or all.
- **Reader**
  - **Vertical** (webtoon) mode: one continuous strip, laid out before the images load. Scroll to read; a tap shows the menu.
  - **Paged** mode: one page per screen, swipe, tap the edges, mouse wheel or arrow keys, left to right or right to left, pinch to zoom on iOS. Pages much longer than the screen scroll inside the page.
  - **Exact place**: the spot within the page is saved, so a long page opens again at the same line, on any device.
  - **Seamless**: after a chapter's end card the next chapter follows in the same reader; keep scrolling or turning.
  - The mode can be set per series.
  - At the end of a chapter: it is stamped read, with the next chapter or "You're caught up"; the screen stays on while reading (apps).
- **Accounts**: everyone has their own sign-in, progress and library. Admins add readers and decide who may see 18+ series.
- **AniList and MyAnimeList**: each reader links their own lists. Saved series come into your library, and chapters read and ratings (out of 10, on each series page) sync both ways. See [AniList and MyAnimeList](docs/lists.md).
- **Progress sync**: the page you're on is saved on the ManhuaReader server, so you can stop on your phone and continue on your computer. Progress made offline is sent when you're back online.
- **Saved on this device** (Android and iOS): save chapters, a series' unread chapters or all of them, or keep a series' new chapters as they arrive, and read without a connection. Finished chapters can tidy themselves away after a week.
- **18+ content** per account: only for accounts an admin allows, and each chooses to show or hide it.
- **Ink & Seal**, its own look: ink on paper, screentone dots for grey and one red seal for what is yours, round type and its own icons, in Paper (light) and Night (black). A sidebar on computers and tablets, a tab bar on phones. See the [design system](docs/design-system.md) and the [screens](docs/screens.md).

## Requirements

ManhuaScraper **3.0.0 or later** (it has the read-only content API) and its API key. Accounts are ManhuaReader's own; updating from ManhuaScraper 2.x brings over its accounts and progress (see [Installation](docs/install.md#first-start)).

## Install

See [Installation](docs/install.md):

- **Server and web app**: Docker image `ghcr.io/xpoteka/manhuareader`, e.g. next to ManhuaScraper on TrueNAS ([deploy/truenas-compose.yaml](deploy/truenas-compose.yaml)), port 8788.
- **Android**: the APK from the [latest release](https://github.com/Xpoteka/ManhuaReader/releases/latest). See [Android](docs/android.md).
- **iPhone and iPad**: TestFlight. See [iOS and TestFlight](docs/ios-testflight.md).

## Documentation

- [Installation](docs/install.md)
- [Using the reader](docs/usage.md)
- [AniList and MyAnimeList](docs/lists.md): linking lists, what syncs, setting the sites up
- [Screens](docs/screens.md) and the [design system](docs/design-system.md)
- [Android](docs/android.md)
- [iOS and TestFlight](docs/ios-testflight.md)
- [The ManhuaReader server](docs/server.md): what it keeps, its API
- [Development](docs/development.md): project layout, tests, builds

## License

MIT
