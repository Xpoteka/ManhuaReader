# Development

## Stack

[Expo](https://expo.dev) SDK 58 (React Native 0.88, React 19) with [Expo Router](https://docs.expo.dev/router/introduction/) and TypeScript. One codebase builds the web app (React Native Web), Android and iOS. `android/` and `ios/` are generated (`npx expo prebuild`) and not committed; native settings live in `app.json`.

### Styling

Tailwind CSS 3 through [NativeWind](https://www.nativewind.dev) 4 (`className` on React Native components, on web, Android and iOS), with [shadcn/ui](https://ui.shadcn.com)-style components in the manner of [React Native Reusables](https://reactnativereusables.com): the components live in the repo (`src/components/ui/`) and are ours to change. Icons are [Lucide](https://lucide.dev) (`lucide-react-native`).

- Colours are CSS variables in `src/global.css` (`--background`, `--primary` ...), used as `bg-background`, `text-primary` and so on. `dark:` follows the theme in Settings (`useSyncColorScheme` in `src/lib/theme.ts`).
- `src/lib/theme.ts` mirrors the colours as values for the few places that need them (navigation, spinners, the reader, which is always dark).
- `cn()` in `src/lib/utils.ts` merges classes. Variants use `class-variance-authority`.
- Config: `tailwind.config.js`, `babel.config.js` (NativeWind's JSX), `metro.config.js` (`withNativeWind`).

## Layout

```
src/app/                 screens (file-based routes)
  _layout.tsx            providers, sign-in guard
  login.tsx
  (tabs)/                My library (index), Server library (browse), Updates, Downloads (apps), Settings
  series/[id].tsx
  read/[id].tsx          the reader
src/components/          AppNav (sidebar / bottom bar), library grid, series pieces; reader/VerticalReader.tsx and reader/PagedReader.tsx
src/components/ui/       shadcn-style primitives: Button, Card, Badge, Input, Segmented, Text, Icon ...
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
server/                  the ManhuaReader server (see server.md): accounts, progress, libraries, the web app
  app.ts                 the API
  auth.ts                accounts, passwords, sign-ins
  scraper.ts             ManhuaScraper's content API client (API key)
  reading.ts             progress, "next up", library cards
  importer.ts            import of ManhuaScraper 2.x accounts and progress
  db.ts                  SQLite schema (node:sqlite)
  test/                  node:test tests with a fake ManhuaScraper
e2e/                     Playwright tests, seed library
Dockerfile               the server and the web app in one image
```

The apps talk only to the ManhuaReader server ([server.md](server.md)). It reads series, chapters and pages from ManhuaScraper's read-only content API (`/api/content/*`, see ManhuaScraper's `docs/api.md`, "Content") with ManhuaScraper's API key.

## Running

```bash
npm ci
npm run web           # web app with hot reload
npx expo run:ios      # iOS simulator / device (Mac with Xcode)
npx expo run:android  # Android emulator / device
```

A test library to read: install ManhuaScraper 3 (`pip install "manhuascraper @ git+https://github.com/Xpoteka/ManhuaScraper"`), run `bash e2e/start-scraper.sh` (a seeded library on `http://localhost:8787`), then `npm run build:web && bash e2e/start-reader.sh` (the server and web app on `http://localhost:8788`, login `reader` / `reader-pass`, imported from the seed). `npm run server` starts the server on its own (data in `./data`).

## Tests

```bash
npm run typecheck
npm run lint
npm test                        # unit tests (Jest): API client, progress saving, reader geometry ...
npm run test:server             # the server (node:test) against a fake ManhuaScraper
npm run build:web && npm run e2e   # browser tests on desktop and phone sizes
```

The end-to-end tests start ManhuaScraper with a fresh seeded library (`e2e/start-scraper.sh`; `MANHUASCRAPER_PYTHON` picks the Python that has it) and the ManhuaReader server with the web build (`e2e/start-reader.sh`), then check the import of ManhuaScraper 2.x accounts and progress, sign in, read in both modes, check progress sync, marking, 18+ per account, users in Settings and sign-out.

## CI and releases

[.github/workflows/ci.yml](../.github/workflows/ci.yml) runs three jobs side by side on every push and pull request: the tests (unit and Playwright end to end), the Docker image (amd64 and arm64, without emulation: the arm64 stage of the Dockerfile has no `RUN`, so keep it that way) and the Android APK (arm64-v8a only, C++ through ccache). On `main`:

- as soon as the tests and the image pass (about 5 minutes), the image gets `latest`, and if `package.json` has a version with no image yet, `X.Y.Z`, `X.Y` and `stable`. TrueNAS can update from then on;
- once the APK is built too, the GitHub Release is published with it, and the release starts [ios.yml](../.github/workflows/ios.yml) for TestFlight.

ios.yml also compile-checks pull requests that change `app.json`, `package.json` or `package-lock.json`, but skips the build when only the version number changed. A newer push to a pull request cancels the older run.

To release: bump `version` in `package.json` **and** `app.json` (CI checks they agree), add `docs/releases/X.Y.Z.md`, merge to `main`.
