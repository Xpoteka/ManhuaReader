# Development

## Stack

[Expo](https://expo.dev) SDK 58 (React Native 0.88, React 19) with [Expo Router](https://docs.expo.dev/router/introduction/) and TypeScript. One codebase builds the web app (React Native Web), Android and iOS. `android/` and `ios/` are generated (`npx expo prebuild`) and not committed; native settings live in `app.json`.

### Styling

Tailwind CSS 3 through [NativeWind](https://www.nativewind.dev) 4 (`className` on React Native components, on web, Android and iOS). The look is the **Ink & Seal** design system: [design-system.md](design-system.md) has the tokens, type, icons and components, [screens.md](screens.md) each screen. The components live in the repo (`src/components/ui/`) and are ours to change.

- Colours are CSS variables in `src/global.css` (`--background`, `--seal`, `--keyline` ...), used as `bg-background`, `text-seal-ink` and so on. `dark:` follows the theme in Settings (`useSyncColorScheme` in `src/lib/theme.ts`), which also mirrors the colours as values for the few places that need them (navigation, SVG drawings, the reader, which is always black).
- Fonts are bundled in `assets/fonts/` (Mochiy Pop One, M PLUS Rounded 1c in four weights, each its own family because Android can't pick weights), cut down to Latin and Cyrillic (1.24.0; Mochiy Pop One has no Cyrillic, so its file carries M PLUS Rounded 1c ExtraBold's) and loaded in `src/app/_layout.tsx` before the splash screen hides.
- Icons are the app's own, in `src/components/ui/icons.json`, drawn with react-native-svg by `<Icon name>`. There is no icon library (Lucide is gone). The logo and the six state Symbols are in `mark-paths.ts` and `symbol-paths.ts`.
- `cn()` in `src/lib/utils.ts` merges classes with tailwind-merge, **extended** for our line weights (`border-hairline`, `border-rule`, `border-heavy`) and font families (`font-display`, `font-sans`, `font-body`, `font-strong`, `font-heading`). Add a new custom width or family there too, or tailwind-merge may drop it next to a colour class. Variants use `class-variance-authority`.
- On the web, don't use `hairlineWidth()` in the Tailwind config (it prints invalid CSS), and give an `<Svg>` a width and height or wrap it in a sized View (react-native-svg's web default is 300 by 150).
- Config: `tailwind.config.js`, `babel.config.js` (NativeWind's JSX), `metro.config.js` (`withNativeWind`).

## Layout

```
src/app/                 screens (file-based routes)
  _layout.tsx            providers, sign-in guard
  login.tsx
  (tabs)/                Home (index), Library (my shelf and everything), Updates, Settings
  more/[kind].tsx        a Home row in full, behind its "See more" (every row since 1.17.0; series, books or both)
  requests.tsx           ask for a series (every site ManhuaScraper uses, one list) or a book (Chaptarr); admins see what is not connected yet
  series/[id].tsx
  read/[id].tsx          the reader
src/components/          AppNav (sidebar, rail, tab bar), SeriesCard (tiles, Bookmark, ContinueCard, rows), Picture (a picture from the server: the copy that fits, a second try),
                         Sheet (menus, confirm; SheetDrag: swipe down to close; SwipeBack: swipe right to go back a page), DeviceSheet (saved chapters), SeriesAdmin (Fix match, ManhuaScraper line),
                         LibraryFilters (the Library's Sort and Filter sheets), LibrarySearch (its search field: a bar on phones, in the header on wide screens),
                         AdminSettings (Library, ManhuaScraper, list sites, users), states; reader/VerticalReader.tsx and reader/PagedReader.tsx
src/components/ui/       primitives of the design system: Text, Icon, Button, Badge, Input, Segmented, Switch, Card,
                         Stamp, Seal, Obi, CaptionBox, Balloon, Loader, Tone, Mark, Symbol
src/lib/
  api.ts                 client of the ManhuaReader server
  session.tsx            sign-in, token (secure.ts: Keychain/Keystore; secure.web.ts: localStorage)
  progress.ts            batched progress saving with an offline queue
  offline.ts             offline chapters (expo-file-system); offline.web.ts: none on the web
  downloads.tsx          download queue
  layout.ts              reader geometry (page heights, page on screen, tap zones)
  prefs.tsx              reader settings
  shelf.ts, library.ts   My library: add and remove series, sorting and filters
  metadata.ts            rich metadata helpers (tags, cast, volumes)
  home.ts                Home: greeting, Just released, New on the server, Discover and the other picks; a row in full for its page
  links.ts               links to Library, Updates and the more pages that say which scope and search to open
  search.ts, searchBar.ts  the Library's search: which cards hold the words; whether its bar is out on a phone (the tab bar steps aside)
  useShelfGrid.ts        columns and cover width of a grid of covers
  player.tsx, playing.ts the audiobook player (one for the whole app); which book is loaded and where its mini player goes
  useApi.ts, cache.ts    loading a screen's data: shared by key between screens, an equal answer keeps the same objects
  pictures.ts            which copy of a picture to load for the width it is shown at
  pageSource.ts          which copy of a chapter's page to load, signed in by a header (one key per page on the phone)
  connection.ts          mobile data or slow: lighter pages and covers, fewer pages ahead; the Picture quality setting
  pictureCache.ts        what the apps keep of pictures: a ceiling, pages of the last few chapters only, Storage numbers
  warm.ts                people's pages fetched before they are opened (a finger on a name, the names of a series' About tab)
  theme.ts               colours as values, stocks, the one shadow
  i18n.ts, language.tsx  texts in the reader's language (t, tn, N_), which language and choosing one (1.24.0); locales.ts loads locales/
locales/                 one JSON file per language (en.json is made by `npm run i18n`), read by the app and the server
scripts/i18n.mts         finds the texts in the code, writes en.json, checks every language (`npm run i18n [-- --check]`)
public/                  web only: index.html template (tab icon, home screen icon, manifest, theme colour) and the icons it links
server/                  the ManhuaReader server (see server.md): library, metadata, accounts, progress, the web app
  app.ts                 the API
  i18n.ts                messages in the request's language (Accept-Language), from locales/
  library.ts             scans the library folders (series, chapters, pages, manhua.json, ComicInfo.xml, ids)
  zip.ts, images.ts      reading CBZ/ZIP files and picture sizes, without dependencies
  shrink.ts              smaller copies of covers and pages (wasm-vips), kept in <data>/shrunk
  metadata.ts            AniList, MangaUpdates and MangaDex look-ups
  people.ts              people and companies: credits, their details and pictures looked up ahead of time
  pace.ts                how often the metadata sites are asked, and who goes first (now, soon, idle)
  artwork.ts             pictures from the sites kept in <data>/artwork, and the smaller copies the sites have
  matching.ts            title matching (the same scoring as ManhuaScraper)
  auth.ts                accounts, passwords, sign-ins
  books.ts, booktext.ts  book libraries (ebooks, audiobooks); an audiobook's text from its ebook, laid along its clock
  scraper.ts             the optional ManhuaScraper: requests, its metadata sites and their search, series state, calendar (API key)
  discover.ts            one list out of the search results of those sites (the same series once)
  reading.ts             progress, "next up", library cards
  listsync.ts, trackers.ts  AniList and MyAnimeList sync
  db.ts                  SQLite schema (node:sqlite)
  test/                  node:test tests: a library folder made on the fly (fixtures.ts), fake metadata sites and ManhuaScraper (fakemeta.ts)
e2e/                     Playwright tests; seed.mts (library folder and a 0.9 database), fake-scraper.mts
Dockerfile               the server and the web app in one image
```

The apps talk only to the ManhuaReader server ([server.md](server.md)). It reads the library folders itself; ManhuaScraper is optional (requests, what is still downloading, release dates) and only ever reached by the server.

## Languages (1.24.0)

Every text a person reads goes through `src/lib/i18n.ts` (app) or `server/i18n.ts` (server), with the English as the key and `{name}` for what goes in: `t('Open {title}', { title })`, `tn('{n} chapters', count)` for texts that change with a number (`{n}`), `tj()` when a value is an element. The translations are `locales/<code>.json`, one file per language, the same files for the app and the server.

- **The language**: the device's own (expo-localization) unless the reader chose one in Settings › Language; the choice is kept on the device and on the account (`language` on `/api/me`), so other devices take it too. Choosing one draws the screens again (`LanguageProvider`, `src/lib/language.tsx`) and opens the same page again; that is why `t()` can be a plain function. Since 1.25.1 only the screens are drawn again (the providers stay, so nothing is loaded again and a book keeps playing), under a cover in the page colour that fades in and out (`LanguageCover`), so the redraw isn't seen.
- **Tables made when a file loads** must not call `t()` there (it would run once, in English): mark the text with `N_()` and translate where it is shown (`t(MAP[x])`), or use `translated()` / `translatedMap()`. Values from the server (statuses, kinds, genres) go through `t()` where they are shown; `src/lib/values.ts` lists them for the extractor.
- **Server**: `throw new HttpError(400, msg('Text {x}', { x }))` is said in the request's language when it is sent; `sayIn(lang)` / `tr(lang, ...)` elsewhere. Texts only developers see stay plain strings.
- **`npm run i18n`** finds every text in `src/` and `server/` and rewrites `locales/en.json` (a new text with a number gets a guessed English "one" form: check it). `npm run i18n -- --check` lists what is missing or wrong; `server/test/i18n.test.ts` runs it, so a new English text without its line in en.json fails the tests. Other languages may lack texts: they show in English.
- **Adding a language** is one file: copy `locales/en.json` to `locales/<code>.json` (two or three letters, like `nl`), set `"@name"` to the language's own name ("Nederlands"), translate the values and keep every `{name}`. Texts with a number have one entry per form the language needs (`one`, `few`, `many`, `other`); the app's rules are in `RULES` in `src/lib/i18n.ts` (Hermes has no `Intl.PluralRules`; the server asks Node's), so a language whose rules differ from English, German, French, Italian, Spanish, Portuguese and Russian needs its rule there too. It shows up in Settings › Language by itself.
- **Genres and tags** (1.25.1) are shown as `t(name)` and kept in English for links and filters (a filter's search finds both words). `src/lib/values.ts` lists genres, `src/lib/tagNames.ts` AniList's 430 tags; Japanese terms (Tsundere, Isekai) have no translation and stay as they are. MangaUpdates' own tags (only shown when AniList has none) aren't translated.
- **Series descriptions** (1.25.1): the server keeps MangaDex's descriptions in the app's languages (`descriptions` in the metadata, META_VERSION 3, filled in again by the background look-ups) and `/api/series/{id}` answers the one of the request's language, else the English one. Nothing extra is kept on the phone.
- Series titles, people's names and descriptions MangaDex has no translation for stay as the sites wrote them.


## Keeping it fast (1.12.0, 1.13.0, 1.25.0)

Libraries run to thousands of series, and phones are slow. What made every tap stutter before 1.12.0, and the rules that keep it away:

- **Tabs and covered screens rest** (`activityEnabled` on the tabs and the root Stack: React Activity). A tab out of view, or a screen with two above it, keeps its state but its effects stop, and they **run again when it comes back**: an effect that acts once (opens the search, scrolls, starts playing) must remember that it did (a ref). The readers and the player have `activityEnabled={false}`.
- **Long lists are virtual** (`FlatList` with a small `windowSize`), never a `ScrollView` with a `.map()`: the Calendar did that and drew 30,000 elements. Where a list must know where things are without drawing them (the Calendar's Today, keeping the place when days load above), give its parts fixed heights and `getItemLayout`.
- **Tiles and rows are `memo`** (SeriesTile, BookTile, Cover, UpdateRow, the Calendar's rows, search results) and get the same props each time: callbacks from `useCallback` (the Library looks the action up in a ref), cards that keep their identity. `useApi` gives that for free: an answer equal to the last keeps the old objects (`cache.ts`, `sameAs`).
- **Contexts that change often stay small.** The theme has its own context (`useThemeChoice`), so a change of any other setting doesn't redraw every cover through `useColors()`. Download progress is throttled. The player's context changes twice a second while a book plays: a screen that only needs to know that a book is loaded (to leave room for the mini player) asks `usePlayingBook()` or `useMiniPlayerSpace()` (`playing.ts`), never `usePlayer()`.
- **No drawings that nobody sees**: the screentone under a cover only where it shows; on the web Tone and DotRow are CSS backgrounds.
- **Nothing a reader opens waits for another site** (1.13.0). The server looks things up ahead of time (people's details and pictures: `people.ts` warm-up, the people of a series when it is opened) and answers with what it has; a second request (`?wait=`) waits for the rest. A page somebody opened goes before everything else at the sites (`pace.ts`).
- **A page is fetched before it is opened** where a tap is likely: `usePersonLink` fetches a person's page when a finger lands on the name (`warm.ts`), and the page opens on what the list already knew (name, picture, roles) when the rest is still on its way. Never a full-screen spinner for something a list has already shown.
- **Pictures go through `Picture`** (and `Cover`, which uses it): it loads the copy that fits the width it is shown at (`pictures.ts`: the server's `&sizes=` hint, `&size=m|s`), tries a failed picture once more, and forgets a failure when the address changes. Say how wide a picture is shown (`width`, or a `style` with a width). The smaller copies of metadata pictures are the ones the sites keep (AniList, MangaDex, MangaUpdates); a series' own cover (`/api/series/{id}/cover`) comes in three sizes the server makes itself (1.25.0, `shrink.ts`).
- **The phone's storage is not a cache without end** (1.25.0). Server storage is cheap, the phone's is not: what the server can keep, it keeps (`<data>/shrunk`), and the apps keep pictures under a ceiling (`pictureCache.ts`: 200 MB on iOS, whose picture library has no limit of its own; Android's is 250 MB). Pages of chapters read online stay for the last three chapters only. Never put a token in a cached picture's address without a `cacheKey` (or send it in a header, as `pageSource.ts` does): a picture loaded ahead under another key is downloaded and kept twice. Before 1.25.0 a week of reading took 2 GB on an iPhone.
- To measure: seed a big library (a thousand series), build the web app, and record long tasks with Playwright on a phone viewport with `Emulation.setCPUThrottlingRate` 4, one tap at a time.

## Running

```bash
npm ci
npm run web           # web app with hot reload
npx expo run:ios      # iOS simulator / device (Mac with Xcode)
npx expo run:android  # Android emulator / device
```

A test library to read: `npm run build:web && bash e2e/start-reader.sh` seeds a library folder and a 0.9 database in `/tmp/manhuareader-e2e` and starts the server and web app on `http://localhost:8788` (login `reader` / `reader-pass`). `node e2e/fake-scraper.mts` adds a stand-in ManhuaScraper on :8787 (and a stand-in Chaptarr on :8789, key `e2e-chaptarr-key`, which the server only uses once it is connected in Settings). `npm run server` starts the server on its own (data in `./data`; set `MANHUAREADER_LIBRARY` to a folder of series).

## Tests

```bash
npm run typecheck
npm run lint
npm test                        # unit tests (Vitest): API client, progress saving, reader geometry ...
npm run test:watch              # the same, again on every save: write the test first, then the code
npm run test:server             # the server (node:test) on a generated library folder, with fake metadata sites
npm run build:web && npm run e2e   # browser tests on desktop and phone sizes
```

The end-to-end tests seed a library folder and a 0.9 database and start the ManhuaReader server with the web build (`e2e/start-reader.sh`, metadata look-ups off) and a stand-in ManhuaScraper (`e2e/fake-scraper.mts`), then check that the upgrade kept the reading progress, sign in, Home, Library's two scopes and the Seal, read in both modes with the end of a chapter and the week, the exact place within a page, seamless reading into the next chapter, long pages in paged mode, swipes on a phone, progress sync, marking (with the confirm dialog), 18+ per account, users in Settings, the ManhuaScraper line on a series page, the requests page and sign-out.

## CI and releases

[.github/workflows/ci.yml](../.github/workflows/ci.yml) runs the tests, builds the Docker image (amd64, arm64) and the Android APK on every push and pull request. On `main`, when `package.json` has a version with no GitHub Release yet, it publishes the release: image tags `X.Y.Z`, `X.Y` and `stable`, and the APK. [ios.yml](../.github/workflows/ios.yml) uploads each release to TestFlight.

To release: bump `version` in `package.json` **and** `app.json` (CI checks they agree), add `docs/releases/X.Y.Z.md`, merge to `main`.
