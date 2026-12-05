# ManhuaReader

Self-hosted manga, manhwa and manhua reader for your [ManhuaScraper](https://github.com/Xpoteka/ManhuaScraper) library. Works in the browser on desktop and mobile, with native Android and iOS apps, reading progress sync, vertical and paged modes, and offline downloads.

<p>
  <img src="docs/screenshots/desktop-library.png" alt="Library on a computer" width="70%">
  <img src="docs/screenshots/phone-reader.png" alt="Reading on a phone" width="22%">
</p>

## Features

- **One app for every screen**: a web app for desktop and phone browsers, an Android app (APK on every release) and an iOS/iPadOS app (TestFlight). Built with [Expo](https://expo.dev) and React Native from one codebase.
- **My library and the server library, kept apart**: add the series you follow to your own library; browse everything ManhuaScraper downloaded in the server library. Covers, unread counts, search, sorting, filters and a **Continue reading** row.
- **Updates**: the newest downloaded chapters, by day, for your library or everything.
- **Series pages** with banner, score, tags, characters, staff, related series and links (ManhuaScraper 2.2.0+), description, and the chapter list (by volume) with read marks and where you stopped. Mark chapters read or unread, one by one, "this and earlier", or all.
- **Reader**
  - **Vertical** (webtoon) mode: one continuous strip, laid out before the images load so it opens exactly where you left off.
  - **Paged** mode: one page per screen, swipe or tap the edges, left to right or right to left, pinch to zoom on iOS.
  - The mode can be set per series. Tap the middle for the menu, the edges to turn; arrow keys on a computer.
  - Next chapter at the end of each chapter; the screen stays on while reading (apps).
- **Progress sync**: the page you're on is saved in ManhuaScraper, so you can stop on your phone and continue on your computer. Progress made offline is sent when you're back online.
- **Offline downloads** (Android and iOS): download chapters, a series' unread chapters or all of them, and read without a connection.
- **18+ content** follows ManhuaScraper's "Show 18+ content" setting.
- A modern look in dark and light, built with Tailwind ([NativeWind](https://www.nativewind.dev)) and shadcn/ui-style components, with a sidebar on computers and tablets and a bottom bar on phones.

## Requirements

ManhuaScraper **2.1.0 or later** (it has the reader API). Sign in with your ManhuaScraper user name and password; each device gets its own sign-in for a year.

## Install

See [Installation](docs/install.md):

- **Web app**: Docker image `ghcr.io/xpoteka/manhuareader`, e.g. next to ManhuaScraper on TrueNAS ([deploy/truenas-compose.yaml](deploy/truenas-compose.yaml)), port 8788.
- **Android**: the APK from the [latest release](https://github.com/Xpoteka/ManhuaReader/releases/latest). See [Android](docs/android.md).
- **iPhone and iPad**: TestFlight. See [iOS and TestFlight](docs/ios-testflight.md).

## Documentation

- [Installation](docs/install.md)
- [Using the reader](docs/usage.md)
- [Android](docs/android.md)
- [iOS and TestFlight](docs/ios-testflight.md)
- [Development](docs/development.md): project layout, tests, builds

## License

MIT
