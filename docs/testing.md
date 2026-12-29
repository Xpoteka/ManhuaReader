# Testing

ManhuaReader is built test first: write the test that says what should happen, watch it fail, make it pass, tidy up. Each kind of code has its own kind of test:

| What | Where it lives | Tool | Run |
| --- | --- | --- | --- |
| Logic: models, rules, utils, hooks without a screen | `*.test.ts` next to the code | Vitest in Node | `npm test`, `npm run test:watch` |
| Components: how they look and what a tap does | `*.stories.tsx` next to the component | Storybook + Vitest in Chromium, screenshots | `npm run test:components`, `npm run storybook` |
| The whole app in a browser, against the real server | `e2e/*.spec.ts` | Playwright | `npm run build:web && npm run e2e` |
| The server | `server/test/*.test.ts` | node:test | `npm run test:server` |

## The loop

1. **A rule or a calculation** (what counts as unread, which picture size to load, where a page turns): write a `*.test.ts` beside it and run `npm run test:watch`. It runs again on every save, in well under a second.
2. **A component** (a new state of a card, a new button): add a story for that state to its `*.stories.tsx`, with a `play` function for what a tap should do. `npm run storybook` shows it at http://localhost:6006 while you build it; `npm run test:components` checks it.
3. **A journey through the app** (sign in, open a series, read on into the next chapter): a test in the matching `e2e/<feature>.spec.ts`.

Before a pull request: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:components`, `npm run test:server`, `npm run build:web && npm run e2e` (CI runs them all).

## Vitest (logic)

`vitest.config.ts`, project `unit`. Tests run in Node with `react-native` replaced by react-native-web, and `Platform.OS` set to `ios` (the logic is tested as it runs on a phone; a test can set `Platform.OS = 'web'` and put it back). Expo's native modules get small stand-ins in `test/setup.ts`; a test that needs one to behave in a certain way mocks it itself with `vi.mock` (see `pictureCache.test.ts`). A hook test runs in jsdom: put `// @vitest-environment jsdom` on its first line and use `renderHook` from `@testing-library/react` (see `useShelfGrid.test.ts`).

`npm run test:coverage` writes a coverage report to `coverage/`.

## Storybook (components)

`.storybook/` holds the setup: React Native Web on Vite, NativeWind's JSX, `src/global.css` and the Ink & Seal fonts, so a story looks like the app. The toolbar switches Paper and Night; stories open at a phone's width (414).

- **Title by atomic level**: `Atoms/…` (Text, Icon, Badge, Seal), `Molecules/…` (Input, Card, Segmented, Balloon), `Organisms/…` (series cards, states, sheets), `Templates/…` (page layouts).
- **Made-up data** comes from `.storybook/fixtures.tsx`: `series(id, changes)`, `update(id, changes)`, and `withSession`, a signed-in session whose covers are the pictures in `.storybook/public/api/series/<1-6>/cover`.
- **expo-router** is a stand-in in stories (`.storybook/stubs/expo-router.tsx`): links draw their child and do nothing.
- A story that shows pictures waits for them in its `play` (`coversLoaded` in `SeriesCard.stories.tsx`) so its screenshot has them.

### Screenshots (visual tests)

After a story has drawn and its `play` has passed, a picture of it is compared with the one in `__screenshots__/` beside the story file, like Chromatic does, without an account. The comparison is strict (a red that turns crimson on one button fails it).

- Text is drawn a little differently on every system and browser build, so the pictures are **taken and compared in one place: the Playwright Docker image** CI runs the `components` job in (`mcr.microsoft.com/playwright:v1.66.0-noble`; keep its tag equal to `@playwright/test`). Elsewhere `npm run test:components` still runs every story and its `play`, without the comparison (`VISUAL=1` turns it on anyway).
- **A change of look that is meant, or a new story**: add the label `update-screenshots` to the pull request. The *Update screenshots* workflow takes the pictures again in that image, commits them to the branch and takes the label off. Look at the changed pictures in that commit; the next push runs CI on them. With Docker on your own machine, `npm run screenshots` does the same in the same image.
- When CI fails on a picture, the run's artifact `screenshot-differences` has the new picture and the difference.
- A story that never stands still (a loader) says `parameters: { visual: false }`.

## Playwright (end to end)

The web build, served by ManhuaReader's own server, which reads a small library folder made by `e2e/seed.mts` (and upgrades a 0.9 database), with a stand-in ManhuaScraper (`e2e/fake-scraper.mts`). `playwright.config.ts` starts both.

```
e2e/
  upgrade.setup.ts     runs first: the old database was upgraded and kept its place
  <feature>.spec.ts    accounts, books, calendar, gestures (phone touch), home, languages, library,
                       reading, requests, series, settings
  pages/               page objects: App (signIn), Nav (tabs, Settings pages), LibraryPage, Touch (swipes)
  support/fixtures.ts  the `test` to import: the `app` page object, and the server put back before each test
  support/api.ts       the API as the admin, resetState, freshReader, totp
```

Every spec runs on a desktop (1280 by 800) and a phone (Pixel 7). A test starts on a server put back as every test expects (18+ shown, nothing read, every series in My library), so the files run in any order; they share one server, so one at a time.

```ts
import { expect, test } from './support/fixtures';

test('a series can be added to My library', async ({ page, app }) => {
  await app.signIn();
  await expect(await app.library.onServer('Paged Saga')).toBeVisible();
});
```

- Only on one kind of screen: `test.skip(info.project.name !== 'phone', 'touch only')`.
- A failed test leaves a picture of the page in `test-results/`; CI uploads it with the HTML report (`playwright-results`).
- `npm run e2e:parallel` runs the same tests in parts side by side, each part with a server, library and database of its own (`scripts/e2e-parallel.mts`): about half the time. `npm run e2e:parallel -- home reading` runs only those specs.
- `npm run e2e:ui` opens Playwright's UI to run and watch single tests. `PW_CHROMIUM=/path/to/chrome` uses a Chromium of your own.
