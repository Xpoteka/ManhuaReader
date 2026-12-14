# Architecture

The app's code is split by **domain** (the parts of the app a reader knows: the library, a series, reading, books, the calendar ...) and its components by **atomic design** (atoms, molecules, organisms, then the screens). Every part has the test that fits it ([testing.md](testing.md)).

```
src/app/            routes only (Expo Router): each screen puts domain components together
src/domains/<d>/    one part of the app
  model/            its data types (types.ts: what the server sends) and pure rules, with *.test.ts beside them
  services/         work with the device or the server (offline files, progress saving, look-ups ahead)
  hooks/            React state and hooks (providers, stores)
  components/       its pieces of screens (organisms), with *.stories.tsx and their __screenshots__/ beside them
src/shared/         what every domain builds on
  api/              the server's client and the data cache
  session/          who is signed in
  i18n/             the app's languages
  lib/              small helpers (cn, storage, dates, theme, connection, pictures, haptics, taps)
  ui/atoms/         Text, Icon, Badge, Stamp, Seal, Switch, Loader, Tone, Mark, Symbol, Progress, InkSpirit
  ui/molecules/     Button, Input, Segmented, Card, Obi, CaptionBox, Balloon, Picture
  ui/organisms/     PageHeader, states, sheet/, pull/
```

## Rules

- **`src/shared` never imports a domain** (types from a domain's `model/types.ts` excepted). ESLint fails the change otherwise (`eslint.config.js`). If shared code needs something a domain has, the thing belongs in shared (as `WIDE_SCREEN` moved to `shared/lib/screen.ts` and the theme choice to `shared/lib/theme.ts`).
- **Atoms use only atoms; molecules use atoms and molecules**; organisms may use anything in `shared/ui`. Also checked by ESLint.
- **Domains may use each other** where the app really links them (a series card in Home, the player in the shell), always through the other domain's files directly, with `@/domains/<d>/...`. Inside a domain, imports are relative.
- **Routes stay thin**: a screen in `src/app/` loads its data with `useApi` and draws domain components. A rule worth a test goes into a domain's `model/`.
- **Where a new file goes**: a calculation or a rule, `model/` (with its test); talking to the device or the server, `services/`; React state, `hooks/`; something drawn, `components/` (with its story) or `shared/ui/` when no domain owns it.

## The server's client

`shared/api/client.ts` has the one `Client` the app talks to the server with (sign-in token, picture URLs, every endpoint as a method). The data it returns are typed by the domains (`domains/series/model/types.ts` and so on). The methods stay on one client so that a screen needs one object.

## Keeping it fast

Moving a file changes nothing for the React Compiler or for the speed rules in [development.md](development.md#keeping-it-fast-1120-1130-1250): they are about what a component does, not where it lives. Storybook, Vitest and their stand-ins are only for development and never reach the app.
