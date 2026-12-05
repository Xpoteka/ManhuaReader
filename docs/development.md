# Development

## Stack

[Expo](https://expo.dev) SDK 58 (React Native 0.88, React 19) with [Expo Router](https://docs.expo.dev/router/introduction/) and TypeScript. One codebase builds the web app (React Native Web), Android and iOS. `android/` and `ios/` are generated (`npx expo prebuild`) and not committed; native settings live in `app.json`.

## Layout

```
src/app/                 screens (file-based routes)
  _layout.tsx            providers, sign-in guard
  login.tsx
  (tabs)/                Library, Updates, Downloads (apps), Settings
  series/[id].tsx
  read/[id].tsx          the reader
src/components/          UI pieces; reader/VerticalReader.tsx and reader/PagedReader.tsx
src/lib/
  api.ts                 ManhuaScraper reader API client
  session.tsx            sign-in, token (secure.ts: Keychain/Keystore; secure.web.ts: localStorage)
  progress.ts            batched progress saving with an offline queue
  offline.ts             offline chapters (expo-file-system); offline.web.ts: none on the web
  downloads.tsx          download queue
  layout.ts              reader geometry (page heights, page on screen, tap zones)
  prefs.tsx              reader settings
e2e/                     Playwright tests, seed library, static server
docker/, Dockerfile      web image (nginx)
```

The server side is ManhuaScraper's `/api/reader/*` (see its `docs/api.md`, "Reader").

## Running

```bash
npm ci
npm run web           # web app with hot reload
npx expo run:ios      # iOS simulator / device (Mac with Xcode)
npx expo run:android  # Android emulator / device
```

A test library to read: install ManhuaScraper (`pip install "manhuascraper @ git+https://github.com/Xpoteka/ManhuaScraper"`), then `bash e2e/start-scraper.sh` serves a seeded library on `http://localhost:8787` (login `reader` / `reader-pass`).

## Tests

```bash
npm run typecheck
npm run lint
npm test                        # unit tests (Jest): API client, progress saving, reader geometry ...
npm run build:web && npm run e2e   # browser tests on desktop and phone sizes
```

The end-to-end tests start ManhuaScraper with a fresh seeded library (`e2e/start-scraper.sh`; `MANHUASCRAPER_PYTHON` picks the Python that has it) and the web build (`e2e/serve.mjs`), then sign in, read in both modes, check progress sync, marking, 18+ hiding and sign-out.

## CI and releases

[.github/workflows/ci.yml](../.github/workflows/ci.yml) runs the tests, builds the Docker image (amd64, arm64) and the Android APK on every push and pull request. On `main`, when `package.json` has a version with no GitHub Release yet, it publishes the release: image tags `X.Y.Z`, `X.Y` and `stable`, and the APK. [ios.yml](../.github/workflows/ios.yml) uploads each release to TestFlight.

To release: bump `version` in `package.json` **and** `app.json` (CI checks they agree), add `docs/releases/X.Y.Z.md`, merge to `main`.
