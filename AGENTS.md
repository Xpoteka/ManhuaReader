This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## This project

ManhuaReader works on its own: its server (`server/`, docs/server.md) reads the library folders itself (`library.ts`: CBZ/ZIP files and picture folders, `manhua.json`, ComicInfo.xml), looks up metadata itself (`metadata.ts`: AniList, MangaUpdates, MangaDex) and owns all reader state (accounts, sign-ins, progress, libraries, 18+ choices). ManhuaScraper only downloads into the folder; ManhuaReader must never rely on it. Optional ManhuaScraper extras (requests, series state, calendar) go through `scraper.ts` and must fail soft. Never put a reading API or users back into ManhuaScraper. Code is split by domain (`src/domains/<domain>/{model,services,hooks,components}`) on a shared kernel (`src/shared/`, design system as `ui/atoms|molecules|organisms`): see docs/architecture.md; shared never imports a domain (ESLint). Work test first (docs/testing.md): a rule gets a `*.test.ts` beside it (Vitest), a component state gets a story in its `*.stories.tsx` (screenshots compared in the Playwright Docker image; new pictures with the `update-screenshots` PR label or `npm run screenshots`), a journey gets a test in `e2e/<feature>.spec.ts`. See docs/development.md for the layout. Before finishing: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:components`, `npm run test:server`, and `npm run build:web && npm run e2e`. When committing and merging user-facing changes to `main`, bump `version` in `package.json`, `package-lock.json`, and `app.json` (keeping all three equal) and add `docs/releases/X.Y.Z.md` so CI cuts the release automatically (skip only if asked not to release).
