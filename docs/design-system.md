# Design system: Ink & Seal

ManhuaReader is printed like the thing it holds: ink on paper, grey made of screentone dots, and one red seal that marks what belongs to the reader. It is also soft and a little loud. Every corner is rounded, titles are set in a bouncy round display face, and the icons are the app's own, inked rather than ruled.

This page is the system as the app builds it: every token, component and asset of the owner's design, where each one lives in the code, and where the app now differs from the design. [Screens](screens.md) shows how the pieces go together on each screen.

## The source

The design system package is kept whole in [docs/design-system/](design-system/), as the owner made it:

| What | Where |
| --- | --- |
| The system in words | [README.md](design-system/README.md) |
| How the screens are built, and how to adopt it in the app | [guide/01-screens.md](design-system/guide/01-screens.md), [guide/02-adopting.md](design-system/guide/02-adopting.md) |
| Every token with both theme values and its use | [tokens.json](design-system/tokens.json), [tokens.css](design-system/tokens.css), [api/tokens.md](design-system/api/tokens.md) |
| Each component: what it is for, its props, a live preview | `components/<Name>/README.md`, `components/<Name>/preview.html` (open it in a browser), `api/components/<Name>.md` |
| Assets | `assets/AppIcons`, `assets/Icons`, `assets/Logos`, `assets/Symbols`, `assets/Tones`, each with a README |

The fonts are not copied twice: `tokens.css` points at `assets/fonts/` in the repository. The pictures of each screen from the UX boards are in [docs/design/](design/).

## Four rules

1. **Print in black and white.** Build every screen from `background`, `foreground` and the neutral tokens. Colour comes from the covers and the pages; the interface does not compete with them.
2. **Red is the seal, and the seal is the reader's.** `seal` is only for the logo, unread Stamps, the in-library Seal, reading progress and the action that opens a page (the Obi, the `read` Button). Never for links, generic buttons, decoration or errors.
3. **Grey is screentone.** Loading, empty panels, scrims, progress tracks and the fade of a banner into the page are dots (`Tone`, `DotRow`, `ToneFade`), never a smooth gradient or a blur. The flat `muted` is only for where a pattern cannot be drawn.
4. **Round every corner, and let size pick the radius.** `rounded-sm` for labels, `rounded-md` for controls and covers, `rounded-lg` for panels, `rounded-xl` where the interface meets the edge of the device or speaks, `rounded-full` for dots and pills. A square corner appears only where a band runs off the screen (the Obi, the tab bar, the reader's bars). Only the reader's marks (Stamp, Seal, avatar) tilt.

## Where it lives in the code

| What | Where |
| --- | --- |
| Colour tokens, both themes | `src/global.css` (HSL without `hsl()`), used as Tailwind classes: `bg-background`, `text-seal-ink`, `border-keyline`, `bg-[hsl(var(--scrim)/0.45)]` ... |
| The same colours as values (navigation, SVG, the reader) | `src/shared/lib/theme.ts`: `useColors()`, `readerColors`, `stockFor(id)`, `lift()` |
| Radii, line weights, fonts as classes | `tailwind.config.js` |
| Class merging | `cn()` in `src/shared/lib/utils.ts`: tailwind-merge extended with our `border-hairline/rule/heavy` widths and `font-display/sans/body/strong/heading` families. Without that, `border-rule` and `border-keyline` look like the same group and one is dropped. |
| Type styles | `<Text variant>` in `src/shared/ui/atoms/text.tsx`, one variant per type style below |
| Fonts | `assets/fonts/` (with `OFL.txt`), loaded in `src/app/_layout.tsx` before the splash screen hides |
| Icons, logo, Symbols | `src/shared/ui/atoms/icons.json`, `mark-paths.ts`, `symbol-paths.ts`, drawn with react-native-svg |
| Screentone | `src/shared/ui/atoms/tone.tsx`: `Tone` (the `mr-tone-1` to `mr-tone-3` patterns), `DotRow`, `ToneFade` (`mr-tonefade`), `ToneRise` (dots rising from the foot of a panel, 1.44.0) |
| App icons, splash | `assets/images/` (the same files as `assets/AppIcons`), `app.json` |
| Browser tab icon, home screen icon, web manifest | `public/icon.svg` (the mark), `public/apple-touch-icon.png`, `public/icon-192.png`, `public/icon-512.png`, `public/manifest.webmanifest`, linked from `public/index.html` |
| Components | `src/shared/ui/` (atoms, molecules, organisms) and `src/domains/*/components/` (pieces of screens) |

## Tokens

Two themes, chosen in **Settings › Appearance** (System, Paper, Night). **Paper** is the page; **Night** sets `background` to solid black so an OLED screen switches off behind the pages. Every token has a value in both. The tables are made from `tokens.json`; `src/global.css` holds the same colours as HSL.

### Colour tokens

| Token | Paper | Night | Use |
| --- | --- | --- | --- |
| `background` | `#fbfaf6` | `#000000` | Paper: the page behind every screen. Night edition: solid black, so OLED pixels switch off behind the pages. |
| `foreground` | `#1a1817` | `#f4f1ea` | Ink: text and icons on `background`, `card`, `muted` and `sidebar`. |
| `card` | `#ffffff` | `#121211` | A fresh sheet laid on the page: panels, settings groups, the bookmark panel, dialogs. |
| `card-foreground` | `#1a1817` | `#f4f1ea` | Text on `card`. |
| `popover` | `#ffffff` | `#1a1a18` | Sheets, menus and balloons that float above the page. |
| `popover-foreground` | `#1a1817` | `#f4f1ea` | Text on `popover`. |
| `primary` | `#1a1817` | `#f4f1ea` | Solid ink, the heaviest thing on the page: default buttons, the selected segment, the active nav item, caption boxes. Never red. |
| `primary-foreground` | `#fbfaf6` | `#0c0b0a` | Text and icons on `primary`. |
| `secondary` | `#efede6` | `#1e1d1b` | A flat wash for secondary buttons and quiet fills, where a screentone pattern cannot be drawn. |
| `secondary-foreground` | `#1a1817` | `#f4f1ea` | Text on `secondary`. |
| `muted` | `#efede6` | `#1e1d1b` | Wash: tracks, hover fills, skeleton base. The flat stand-in for screentone. |
| `muted-foreground` | `#625d55` | `#a39e94` | Toned-down text: subtitles, counts, dates, read chapters, placeholders. Reads on `background`, `card`, `muted`, `sidebar` and `popover`. |
| `accent` | `#efede6` | `#1e1d1b` | Hover and pressed fill on rows, ghost and outline buttons. |
| `accent-foreground` | `#1a1817` | `#f4f1ea` | Text on `accent`. |
| `seal` | `#d3381c` | `#d3381c` | The collector's seal, the one colour in the interface. Only for what is the reader's own: the logo, unread stamps, the in-library seal, reading progress and the action that opens a page (the obi). Never for decoration, links, errors or generic buttons. |
| `seal-foreground` | `#ffffff` | `#ffffff` | Text and marks on a `seal` fill. |
| `seal-ink` | `#c02e13` | `#ff7a5c` | The seal colour as text, icon or thin line on `background`, `card`, `muted` and `seal-wash`: "page 2 of 4", the unread dot's label, a progress percentage. |
| `seal-wash` | `#fbe5dd` | `#35130b` | Faint seal tint behind the row or chapter the reader is in the middle of. |
| `destructive` | `#a3162e` | `#ff8597` | Removing things and failures: text, icons and the destructive button fill. Darker and bluer than `seal` in Paper, lighter and pinker in Night, so the two are told apart by lightness as well as hue. |
| `destructive-foreground` | `#ffffff` | `#1c0509` | Text on a `destructive` fill. |
| `success` | `#1f6b43` | `#7fd1a0` | Done states that are not about reading: downloaded, saved, online. |
| `success-foreground` | `#ffffff` | `#06140c` | Text on a `success` fill. |
| `border` | `#dedad0` | `#2a2927` | Hairlines: rules between rows, quiet panel edges. Decorative only; a control's edge uses `input` or `keyline`. |
| `input` | `#8a857b` | `#6b675f` | The edge of a text field at rest. A line, never a text colour: it holds 3:1 against the page and against a card. |
| `keyline` | `#1a1817` | `#6b675f` | The ruled panel border: around every cover and page image, the focused field, the tab bar's top edge. Ink in Paper; a mid grey in Night so a shelf of covers does not glare. |
| `ring` | `#1a1817` | `#f4f1ea` | Keyboard focus: a solid 2px ring in this colour, 2px outside the control. |
| `tone` | `#cbc7bc` | `#3a3835` | Screentone dots: hover, skeletons, tracks and the scrim are dot patterns in this colour over the surface beneath (classes `mr-tone-1` to `mr-tone-3`). |
| `tone-strong` | `#918c82` | `#6b675f` | Denser tone: placeholder covers, disabled fills, the dashed outline of an empty stamp. |
| `sidebar` | `#f3f1ea` | `#0b0b0a` | The sidebar on computers and tablets: the book's edge, a shade off the page. |
| `sidebar-foreground` | `#2b2826` | `#e7e3da` | Text and icons in the sidebar. |
| `stock-sakura` | `#f7d9d6` | `#4a2a2c` | Tinted newsprint, pink. The four stocks are for the weekly issue header in Updates, placeholder covers and blank panels in empty states; one stock per block, never as a page background. |
| `stock-tamago` | `#f4e6a9` | `#463c16` | Tinted newsprint, yellow. |
| `stock-wakaba` | `#d6e8ce` | `#25402b` | Tinted newsprint, green. |
| `stock-sora` | `#cfe3ee` | `#1f3a4a` | Tinted newsprint, blue. |
| `on-stock` | `#1a1817` | `#f4f1ea` | Text and marks on any `stock-*` fill. |
| `reader` | `#000000` | `#000000` | Behind the pages in the reader, in both themes. |
| `reader-chrome` | `#141413` | `#141413` | The reader's top and bottom bars and the end card, in both themes. |
| `reader-foreground` | `#f4f1ea` | `#f4f1ea` | Text and icons on `reader-chrome` and `reader`. |
| `reader-muted` | `#a39e94` | `#a39e94` | Secondary text on `reader-chrome`. |
| `scrim` | `#000000` | `#000000` | Behind sheets and dialogs at 45%, with `mr-tone-3` dots over it. |
| `app-shell` | `#000000` | `#000000` | Splash screen, web theme colour and status bar behind the reader (app.json). |

### Type styles

| Style | Family | Size / line | Weight | Use |
| --- | --- | --- | --- | --- |
| `display` | display | 56 / 80 | 400 | The loud moments only: "To be continued" on the end card, the issue number in Updates, the sign-in screen. One per screen at most. |
| `title-xl` | display | 36 / 52 | 400 | Series title on wide screens. |
| `title` | display | 28 / 40 | 400 | Screen titles and the series title on phones. |
| `heading` | sans | 20 / 26 | 800 | Section headings inside a screen: Chapters, Cast, All series. |
| `subheading` | sans | 16 / 22 | 700 | Panel, sheet and dialog titles; the obi's label. |
| `body` | sans | 16 / 26 | 400 | Synopsis and any text longer than two lines. Keep lines under 70 characters. |
| `ui` | sans | 14 / 20 | 500 | Controls, list rows, descriptions under a title. |
| `ui-strong` | sans | 14 / 20 | 700 | Button labels, tile titles, unread chapter names. |
| `caption` | sans | 12 / 16 | 500 | Tile subtitles, dates, metadata. |
| `caption-strong` | sans | 12 / 16 | 700 | Caption boxes, tags, tab bar labels. |
| `stamp` | sans | 13 / 18 | 800 | The count inside a Stamp, and the 18+ mark. Numerals under 24px are set in this family, not in the display face. |
| `nombre` | sans | 11 / 14 | 700 | Page numbers in the reader. Digits are tabular. |

### Spacing

| Token | Value | Use |
| --- | --- | --- |
| `space-0-5` | 2px | Title to subtitle under a cover (gap-0.5). |
| `space-1` | 4px | Inside tags and caption boxes; cover to its 18+ tag (gap-1). |
| `space-1-5` | 6px | Icon to label in chips and small buttons; how far a stamp breaks out of its cover (gap-1.5). |
| `space-2` | 8px | The gutter: between covers, between panels, icon to label in buttons (gap-2). |
| `space-3` | 12px | Between a cover and its row text; field padding (gap-3, px-3). |
| `space-4` | 16px | Phone page margin; button padding; between rows of covers (px-4, gap-4). |
| `space-5` | 20px | Panel padding (p-5). |
| `space-6` | 24px | Tablet page margin; between sections (px-6, gap-6). |
| `space-8` | 32px | Desktop page margin; empty-state padding (px-8). |
| `space-12` | 48px | Before a new screen section on wide screens. |
| `space-16` | 64px | Around an empty state. |

### Radius

| Token | Value | Use |
| --- | --- | --- |
| `radius-sm` | 6px | Small things: Badges, CaptionBoxes, the 18+ mark, covers under 60px wide, skeleton bars. |
| `radius-md` | 12px | Controls and covers: Buttons, fields, chips, the Segmented box, covers on the shelf, cast portraits, sheet rows, nav items. |
| `radius-lg` | 16px | Panels: Cards, the Bookmark, the Issue, ContinueCards, the panel of an Empty state. |
| `radius-xl` | 24px | Where the interface meets the device's own corners, and where the app speaks: the top of a bottom sheet, dialogs, Balloons. |
| `radius-full` | 9999px | Anything that is a dot or a pill: Stamps, the unread dot, Loader dots, avatars, the Switch, the ends of a Progress bar, the tab bar's highlight. |

### Line weights

| Token | Value | Use |
| --- | --- | --- |
| `stroke-hairline` | 1px | Rules between rows and quiet panel edges, in `border`. |
| `stroke-keyline` | 1.5px | The ruled panel border, in `keyline`; control edges, in `input`. |
| `stroke-heavy` | 3px | The active tab's bar and the rule under a screen title on wide screens. |

### Shadows

| Token | Paper | Night | Use |
| --- | --- | --- | --- |
| `shadow-lift` | `3px 3px 0 0 #1a1817` | `3px 3px 0 0 #6b675f` | A sheet lifted off the page: menus, balloons, a cover under the pointer or finger. Hard offset, no blur; nothing else casts a shadow. |
| `shadow-press` | `1px 1px 0 0 #1a1817` | `1px 1px 0 0 #6b675f` | The same sheet as it is pressed back down. |


How the app uses them:

- Every colour above is a Tailwind colour of the same name (`bg-card`, `text-muted-foreground`, `border-input`, `bg-scrim`, `bg-app-shell`).
- The type styles are `<Text variant="...">` with the same names. The app adds one more, `muted` (the `ui` style in `muted-foreground`), for the line under a title. `nombre` sets the reader's small page number.
- Spacing is Tailwind's 4px scale: `space-2` is `gap-2` / `p-2`, `space-0-5` is `gap-0.5`.
- Radii are `rounded-sm`, `rounded-md`, `rounded-lg`, `rounded-xl`, `rounded-full`. Line weights are `border-hairline` (1px), `border-rule` (1.5px) and `border-heavy` (3px).
- The two shadows are `lift()` and `lift(true)` from `src/shared/lib/theme.ts` (React Native has no box-shadow class that works on every platform).
- `scrim` is the dark layer behind sheets and dialogs, at 45% with tone dots over it (`Sheet.tsx`). `app-shell` is the splash screen and the app's own background colour in `app.json`, which shows behind the reader's status bar. On the web the browser's own bar takes the page colour instead, so it merges with the page.
- Display-face styles keep their tall line height (1.43 times the size) or Android clips the tops of the letters. Titles in Chinese, Japanese or Korean fall back to the platform's own gothic.

## Motion

Things move only in answer to an action. A press moves 1px down and right. Pressing a place in AppNav plays its icon's move once (`NavIcon.tsx`, 1.3.0): the two outer books clap against the middle one, twice, the second time softer; the house hops 3px and squashes as it lands; the calendar swings on its rings and settles; the gear turns one tooth (45 degrees). Each is under half a second, eased out, and with reduced motion nothing moves. A cover under the pointer lifts 3px up and left onto the shadow. The Loader's three dots beat in turn, all on one shared clock, so every Loader on a screen beats together (one that comes up mid-beat joins in at once, 1.21.0). Pull to refresh grows the same three dots as you pull, and the tab bar turns into the search field (1.42.0). No entrance animations, no shimmer, no spinners.

## Imagery

- Covers are 2:3, ruled in `keyline`, never cropped to another shape, never tinted. Only the reader's marks, the 18+ Badge and a thin progress pill go over a cover.
- A series with no artwork gets a **blank cover** (`BlankCover`): its stock, picked from the series id so it stays the same, `tone` dots and the title in the display face.
- A banner fades into the page with `ToneFade`. With no banner, the cover is cropped to fill it, never blurred.
- People are 4:5 portrait panels, not circles.

## Assets

- **Icons** are the app's own set in `src/shared/ui/atoms/icons.json`, drawn by `<Icon name>`: the 44 icons of `assets/Icons`, plus `home` and `sidebar`, which the app needs for its Home tab and the sidebar toggle. They are solid, one colour and round at every corner; one-stroke shapes (arrows, ticks, the cross) swell where the pen lands. Never mix in Lucide, Material or another set. Sizes: 18 by default, 16 in small Buttons, 19 in the phone tab bar, 20 in the sidebar and icon Buttons, 14 in chips and rows. An icon takes the colour of the text beside it.
- Names: `alert`, `back`, `calendar`, `check`, `check-all`, `chevron`, `clock`, `close`, `download`, `downloaded`, `drive`, `external`, `eye`, `eye-off`, `filter`, `forward`, `home`, `key`, `library`, `link`, `lock`, `monitor`, `moon`, `more`, `more-vertical`, `offline`, `pages`, `play`, `plug`, `plus`, `refresh`, `rows`, `search`, `server`, `settings`, `sidebar`, `sign-out`, `skip-back`, `skip-forward`, `sort-az`, `sort-down`, `sort-up`, `star`, `sun`, `swap`, `trash`, `updates`, `user`, `user-plus`.
- `play` leads every reading action. `check` means read, `check-all` read up to here, `downloaded` saved on this device, `rows` all chapters of a series. `more` and `more-vertical` open every menu.
- A new icon: a 24 unit grid with 2 units of margin, strokes at least 1.7 wide, a taper on one-stroke shapes, cut-outs at least 1.5 wide, nothing outline-only.
- **Symbols** (`<Symbol name>`, `assets/Symbols`) mark states, never an icon or emoji: `silence` (nothing here), `flash` (new), `sweat` (no match), `vein` (failed), `glint` (done), `asleep` (offline).
- **The logo** (`<Mark>`, `assets/Logos/mark.svg`) is the character 漫, shared by manga, manhwa and manhua, cut as three tone dots and three stacked panels, white on a `seal` square. Not below 20px, never recoloured or tilted. The glyph alone comes in ink, paper and seal (`glyph-*.svg`); the name is one word, ManhuaReader, in the display face (`wordmark-*.svg`, `lockup*.svg`).
- **App icons** (`assets/AppIcons`) are the files in the app's `assets/images/`, byte for byte: the iOS icon, Android's adaptive foreground, background and monochrome layers, the favicon and the splash mark. The browser tab uses the SVG mark, with PNGs for the iPhone and iPad home screen.
- **Tones** (`assets/Tones`) are reference swatches. In the app the dots are drawn, not loaded: `Tone` with `level` 1 to 3, and `ToneFade` under a banner.

## Voice

- Plain, short, sentence case everywhere, nav labels included. No all-caps, no italics.
- Join facts with a comma: "5 chapters, 2 unread", "Chapter 2, page 2 of 4". No middle dots, arrows or ellipses in labels.
- A button says what will happen and the Balloon afterwards says it happened: "Add to library", then "Added to your library."
- Speak to the reader as you. The app is never I or we.
- An error says what happened and what is safe, without apology or exclamation mark: "The chapter did not load. Your place is saved."
- The medium's own words appear twice: "To be continued" after a chapter with a next one, "You're caught up" after the newest.

## Components

Every component of the design system, and where it is in the app. The previews in `docs/design-system/components/<Name>/preview.html` show each one in both themes.

| Design system | In the app | Notes |
| --- | --- | --- |
| AppNav | `AppNav` in `src/domains/shell/components/AppNav.tsx` | Sidebar on wide screens (folds to a 70px rail); on phones and tablets in portrait, a floating tab bar (see below). Home, Library, Calendar, Settings. The Calendar Stamp counts chapters from the last 7 days. |
| Badge | `ui/badge.tsx` | `outline`, `wash`, `solid`, `success`, `destructive`, `onart` (over a cover), `adult` (18+). |
| Balloon | `ui/balloon.tsx`, `useToast()`, `useAppToast()` in `src/domains/shell/components/Toast.tsx` | The app's own voice: "You are offline" in Library, and the short note after an action, "Added to your library." with a stamped Seal, or "Removed from your library. Your place is kept." |
| Bookmark | `Bookmark` in `src/domains/series/components/SeriesCard.tsx` | The page the reader stopped on, with the Obi. The artwork opens the series page (all chapters, with an "All chapters" pill); the Obi opens the page itself. |
| Button | `ui/button.tsx` (`Button`, `IconButton`) | Variants `default` (ink), `read` (seal, reading actions only), `destructive`, `outline`, `secondary`, `ghost`, `link`; sizes `sm`, `default`, `lg`, `icon`. `busy` shows the Loader. |
| CaptionBox | `ui/caption-box.tsx` | Ink label boxes heading days and volumes, in place of uppercase labels. |
| Card | `ui/card.tsx`, `SettingsCard` | A hairline panel; `ruled` gives it a keyline edge. |
| Cast | `People` in `src/domains/series/components/SeriesExtras.tsx` | 4:5 portrait panels for cast and staff. |
| ChapterRow | the chapter list in `src/app/series/[id].tsx`, `DeviceSheet.tsx` | Unread rows carry the seal dot, read rows `check` in `muted-foreground`, the one in progress sits on `seal-wash`. |
| ContinueCard | `ContinueCard` in `src/domains/series/components/SeriesCard.tsx` | Artwork only: the cover opens the series, the title and progress open the chapter. |
| Cover | `Cover`, `BlankCover` in `src/domains/series/components/Cover.tsx` | 2:3, keyline, a blank stock cover with no artwork. |
| Empty | `Empty` in `src/shared/ui/organisms/states.tsx` | A Symbol on a stock panel, a line and an action. |
| EndCard | `EndCard` in `src/app/read/[id].tsx` | "To be continued" or "You're caught up", with the next chapter. |
| FilterChip | `FilterChip` in `ui/segmented.tsx` | "Unread only", "Not in my library", "In my library". |
| Icon | `ui/icon.tsx` | See Assets. |
| Input | `ui/input.tsx` | Label, leading icon, error line, focus ring; takes a `ref` so a link can focus the search field. |
| Issue | not used | The week as an issue (week number and chapters read per day). Removed at the owner's request: the app does not count how much you read. |
| Loader | `ui/loader.tsx` | Three dots beating in turn on one shared clock. |
| Obi | `ui/obi.tsx` | The seal band that opens a page; `quiet` is the ink "Read again" band. |
| PageHeader | `PageHeader`, `SectionTitle` in `src/shared/ui/organisms/PageHeader.tsx` | A screen's title with one line under it; a section heading with an action on the right. |
| Progress | `Progress` in `ui/misc.tsx` | A seal fill on a dotted track. |
| ReaderBar | the top and bottom bars in `src/app/read/[id].tsx` (`ChromeButton`) | On `reader-chrome`; hidden until a tap in the middle of the page. |
| Seal, SealMark | `ui/seal.tsx` | On a tile, dashed and empty when the series isn't in My library, stamped when it is. |
| Segmented | `ui/segmented.tsx` | One choice of a few; the chosen cell is solid ink. |
| Separator | `Separator` in `ui/misc.tsx` | The hairline between rows. |
| SeriesHeader | the header of `src/app/series/[id].tsx` | Banner fading into the page with `ToneFade`, the cover, the title. Back and the actions menu are in a top bar above the banner (1.1.0), not on it. |
| SeriesTile | `SeriesTile` in `src/domains/series/components/SeriesCard.tsx` | A cover on the shelf, with its Stamp or Seal. |
| Sheet | `Sheet`, `SheetFrame`, `SheetScroll`, `useConfirm` in `src/shared/ui/organisms/sheet/Sheet.tsx` | Bottom sheets and the yes or no dialog, over the `scrim`. A sheet is a drawer at the bottom wherever the app shows its tab bar (below 900 wide: phones, also held sideways, small tablets, narrow windows) and a ruled panel in the middle only beside the sidebar (1.15.0; before, the panel came from 700 wide). On phones a sheet slides up over a fading scrim and closes with a swipe down (1.11.0, `SheetDrag.tsx` with Gesture Handler and Reanimated, `SheetDrag.web.tsx` on touch events). A sheet's long list goes in `SheetScroll`, never a plain ScrollView, so it scrolls inside the sheet and swiping down works from it. A page inside a sheet (the Library's Filter) goes in `SwipeBack` (1.20.0, `SwipeBack.tsx` / `SwipeBack.web.tsx`): a swipe right moves it with the finger and goes back. |
| Skeleton | `Skeleton` in `ui/misc.tsx` | Tone dots, never a shimmer. |
| Stamp | `Stamp`, `UnreadDot` in `ui/stamp.tsx` | The tilted seal-red count of unread chapters. |
| Switch | `ui/switch.tsx` | One switch for every platform. |
| Symbol | `ui/symbol.tsx` | See Assets. |
| ScreenLibrary, ScreenLibraryWide | `src/app/(tabs)/library.tsx` | See [Screens](screens.md). |
| ScreenSeries | `src/app/series/[id].tsx` | Split into Chapters and About tabs (1.1.0); see [Screens](screens.md). |
| ScreenReader | `src/app/read/[id].tsx`, `src/domains/reader/components/` | |
| ScreenUpdates | `src/app/(tabs)/calendar.tsx` | The days before Today in the Calendar's agenda, without the Issue. |

Other pieces of screens that the design system does not name: `UpdateRow` (an updated chapter), `DeviceSheet` and `SavingBand` (what is saved on this device, and the band above the tab bar while chapters save), `Tags`, `Related` and `Links` on the series page, `Loading` and `ErrorView` in `states.tsx`, and the Home `Row` with its "See more" link in `src/app/(tabs)/index.tsx`.

## Where the app differs from the design

These are changes the owner asked for after the design was made.

- **No reading week.** The Issue, the week tally at the end of a chapter and the week number are gone. The app does not keep score of how much you read.
- **Floating tab bar on phones.** The design's tab bar is a band that runs off both edges. The app's bar floats instead: a pill of glass (see Glass below) over the page, inset from the screen's edges and capped at 520px on tablets. The page runs underneath it, and each screen leaves room at its end so nothing hides behind it. The active item is a solid ink pill. The SavingBand floats above it in the same way.
- **Home is rows of covers.** Since 1.8.0 Continue reading is one sideways row: the Bookmark, then the other open series and books as half-height cards two to a column. Then "Just released" (series, ebooks and audiobooks mixed, by the day they came out), "New on the server" (the same mix by when it arrived, 1.17.0), Discover manhua, Discover books, Discover audiobooks, Short reads and Read again. Each row has a "See more" link to a full page of that row (`src/app/more/[kind].tsx`); since 1.17.0 that goes for every row, none opens the Library.
- **Calendar instead of Updates** (1.2.0). The fourth place is Calendar (its own `calendar` icon): since 1.3.0 one agenda that opens on Today, with what arrived above it (scroll up for older days) and what ManhuaScraper's release calendar expects below. See [Screens](screens.md#calendar).
- **Settings as pages** (1.2.0). The design's one long page of Cards became a menu of pages (menu rows: icon, name, a line, `chevron` icon), with the admin Cards under their own Admin menu. The Cards themselves are unchanged.
- **Sort and filter Sheets in Library** (1.2.0). The design's sort Segmented became a Button opening a Sheet of six sorts, plus a Filters Sheet of FilterChips (`filter` icon); filters that are on show as filled FilterChips beside the toolbar on wide screens (on phones only the Filter Button's count, 1.15.0).
- **Pull to refresh** (1.2.0 on the web; one sign everywhere since 1.21.0). `PullToRefresh` wraps a list; `RefreshMark` draws a small capsule of the tab bar's see-through paper with a hairline edge that comes down from the list's top (under the status bar where the list starts behind it). The logo's three dots grow in it one by one as you pull; with all three there they turn from faint to ink, the capsule nods once and letting go loads again. While it loads the dots beat (the Loader, on its one clock, for at least 0.9 s) and the capsule shrinks away after. No spinner and no shadow. On the web (`PullToRefresh.web.tsx`) it listens to touch; on iPhone and iPad (`PullToRefresh.tsx`) it reads how far the list bounces past its top (the system spinner sat behind the status bar on the main pages, so they loaded again with nothing to see); Android keeps its own spinner, moved down below the status bar.
- **The tab bar turns into the search** (1.42.0; from 1.21.0 a capsule grew over the bar). As on iOS 26, the bar and the round search button are two pieces of glass that share one width (`BarShape.tsx`): pressing search draws the places together into a round button holding the place you came from (it goes back there), while the search button flows out over the rest as the field, with the lens where it was and the cross inside. Ending the search plays it backwards. Nothing lies behind the two: the list runs on under them, down to the keyboard. On the website, whose navigation is elsewhere, the field takes the whole width. With reduced motion it is there at once.
- **Glass** (1.42.0). `Glass` (`ui/atoms/glass.tsx`) is the material of the tab bar and the search: Apple's Liquid Glass on iOS 26 (`expo-glass-effect`), blurred see-through paper on the web, solid paper on Android and older iOS (1.51.0: without a blur the page's words stayed readable behind the bar's). Never give a Glass or its parents an opacity below 1 (iOS stops drawing it); fade what is inside.
- **Balloons from anywhere** (1.2.0). `useAppToast()` shows a Balloon above the tab bar on whatever screen is open, so an answer that comes later (an ask for a series, the 18+ switch) is still said.
- **Artwork only in Continue reading.** The Bookmark and ContinueCards show the series artwork, not the page you stopped on, and the artwork opens the series with all its chapters.
- **Links land in the right place.** A link to Library or Updates says which scope to open (My library or Everything) and can carry a search; the search on Home opens Library on Everything with the field focused, the navigation's search the Library as it stands (1.15.0: the search is the Library's own field). Helpers are in `src/domains/library/model/links.ts`.
- **The browser bar takes the page colour.** `app-shell` (black) stays for the splash and the reader; on the web the theme colour is `background`, so the browser's bar merges with the page in Paper.
- **A roomier series page (1.1.0).** Back and the menu sit in a top bar above the banner instead of on it, so the artwork is never covered; the bar shows the title once it scrolls away. The page is split into the Segmented Chapters and About, which sticks under the bar; the chapters come first. The Obi no longer crosses the cover: it runs across the page under the title and library row. Phones get a taller banner (176px), 20px sides and chapter names on their own line.
