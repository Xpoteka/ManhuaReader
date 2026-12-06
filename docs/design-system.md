# Design system: Ink & Seal

ManhuaReader is printed like the thing it holds: ink on paper, grey made of screentone dots, and one red seal that marks what belongs to the reader. It is also soft and a little loud. Every corner is rounded, titles are set in a bouncy round display face, and the icons are the app's own, inked rather than ruled.

This page is the system as the app builds it. [Screens](screens.md) shows how the pieces go together on each screen, with the design pictures in [docs/design/](design/).

## Four rules

1. **Print in black and white.** Build every screen from `background`, `foreground` and the neutral tokens. Colour comes from the covers and the pages; the interface does not compete with them.
2. **Red is the seal, and the seal is the reader's.** `seal` is only for the logo, unread Stamps, the in-library Seal, reading progress and the action that opens a page (the Obi, the `read` Button). Never for links, generic buttons, decoration or errors.
3. **Grey is screentone.** Loading, empty panels, scrims, progress tracks and the fade of a banner into the page are dots (`Tone`, `DotRow`, `ToneFade`), never a smooth gradient or a blur. The flat `muted` is only for where a pattern cannot be drawn.
4. **Round every corner, and let size pick the radius.** `rounded-sm` for labels, `rounded-md` for controls and covers, `rounded-lg` for panels, `rounded-xl` where the interface meets the edge of the device or speaks, `rounded-full` for dots and pills. A square corner appears only where a band runs off the screen (the Obi, the tab bar, the reader's bars). Only the reader's marks (Stamp, Seal, avatar) tilt.

## Where it lives

| What | Where |
| --- | --- |
| Colour tokens, both themes | `src/global.css` (HSL without `hsl()`), used as Tailwind classes: `bg-background`, `text-seal-ink`, `border-keyline` ... |
| The same colours as values (navigation, SVG, the reader) | `src/lib/theme.ts`: `useColors()`, `readerColors`, `stockFor(id)`, `lift()` |
| Radii, line weights, fonts as classes | `tailwind.config.js` |
| Class merging | `cn()` in `src/lib/utils.ts`: tailwind-merge extended with our `border-hairline/rule/heavy` widths and `font-display/sans/body/strong/heading` families. Without that, `border-rule` and `border-keyline` look like the same group and one is dropped. |
| Fonts | `assets/fonts/`, loaded in `src/app/_layout.tsx` before the splash screen hides |
| Icons, logo, Symbols | `src/components/ui/icons.json`, `mark-paths.ts`, `symbol-paths.ts`, drawn with react-native-svg |
| Components | `src/components/ui/` (primitives) and `src/components/` (pieces of screens) |

## Colour

Two themes, chosen in **Settings › Appearance** (System, Paper, Night). **Paper** is the page; **Night** sets `background` to solid black so an OLED screen switches off behind the pages. Every token has a value in both.

| Token | Use |
| --- | --- |
| `background`, `foreground` | The page and its text. |
| `card`, `popover`, `sidebar` | Quiet panels, sheets and menus, the sidebar. Text on them is `foreground`. |
| `muted`, `muted-foreground` | Flat grey only where dots can't be drawn; secondary text (counts, dates, read chapters, placeholders). |
| `primary`, `primary-foreground` | Solid ink, the heaviest thing on a page: default Buttons, the chosen Segmented cell, the active nav item, CaptionBoxes. |
| `seal`, `seal-foreground` | The reader's red: Stamps, Seals, the Obi, progress. Text on it is `seal-foreground`. |
| `seal-ink` | The seal as text or a thin line on the page ("page 9 of 24"). |
| `seal-wash` | Behind the one chapter the reader is in the middle of. |
| `destructive` | Removing and failures, always with a word or Symbol beside it. Darker than `seal` in Paper, lighter in Night, so they differ in lightness, not only hue. |
| `success` | Finished things that are not about reading: saved on this device. |
| `keyline` | Rules every cover, page image and pressable control. |
| `input`, `border` | A text field at rest; the hairline between rows and around quiet Cards. |
| `ring` | Focus: a solid 2px ring, 2px outside the control. |
| `tone`, `tone-strong` | The colour of screentone dots. |
| `stock-sakura`, `stock-tamago`, `stock-wakaba`, `stock-sora`, `on-stock` | Tinted newsprint, one per block: the week card (Issue), blank covers, the panel of an Empty state. Never a page background. |
| `reader`, `reader-chrome`, `reader-foreground`, `reader-muted` | The reader, the same in both themes. Nothing in the reader follows the theme. |

Every text pair above holds at least 4.5:1 in both themes; `keyline`, `input` and `ring` hold 3:1 on `background` and `card`.

## Type

Two families, both round, both under the SIL Open Font License 1.1 (`assets/fonts/OFL.txt`), bundled as Latin-only cuts:

- **Mochiy Pop One** (`font-display`) is the loud voice: screen titles, series titles, the app's name, the title on a blank cover, the avatar's initial, "To be continued" on the end of a chapter and the week number. Never a sentence, never under 14px, at most one display-size line per screen. Its 9 reads like a q at small sizes, so numerals under 24px are never in it.
- **M PLUS Rounded 1c** is everything else, one family per weight because Android can't pick a weight from one family: `font-body` (Regular), `font-sans` (Medium), `font-strong` (Bold), `font-heading` (ExtraBold). Its digits are tabular, so counts and dates align on the right.

`<Text variant>` in `src/components/ui/text.tsx`:

| Variant | Face, size / line | For |
| --- | --- | --- |
| `display` | display 56 / 80 | The week number |
| `title-xl` | display 36 / 52 | Series title on wide screens, sign-in |
| `title` | display 28 / 40 | Screen titles |
| `heading` | ExtraBold 20 / 26 | Sections inside a screen |
| `subheading` | Bold 16 / 22 | Panel titles, the Obi |
| `body` (default) | Regular 16 / 26 | The synopsis, text |
| `ui`, `ui-strong` | Medium / Bold 14 / 20 | Controls and rows |
| `muted` | Medium 14 / 20, `muted-foreground` | Lines under titles |
| `caption`, `caption-strong` | Medium / Bold 12 / 16 | Metadata |
| `stamp` | ExtraBold 13 / 18 | The count in a Stamp, 18+ |

The display face reaches 0.84 em above the baseline and 0.28 em below, so its variants keep a tall line height (1.43 times the size) or Android clips the tops. Titles in Chinese, Japanese or Korean fall back to the platform's own gothic.

## Space, line and shape

- A 4px grid. Covers sit `gap-2` apart, rows of covers `gap-4`. Page margins: 16 on phones, 24 on tablets, 32 on computers.
- Radii (`tailwind.config.js`): `sm` 6px (Badges, CaptionBoxes, covers under 60px), `md` 12px (Buttons, fields, chips, Segmented, shelf covers, cast portraits, highlighted rows), `lg` 16px (Cards, the Bookmark, the Issue, ContinueCards, Empty panels), `xl` 24px (the top of a Sheet, dialogs, Balloons), `full` (Stamps, dots, avatars, the Switch, Progress ends, the tab bar's highlight).
- Nest corners: a panel's radius is the radius of what it holds plus the padding between them.
- Line weights: `border-hairline` 1px between rows, `border-rule` 1.5px for ruled edges and controls, `border-heavy` 3px for the one rule that needs weight.
- One shadow: `lift()`, a hard 3px offset in `keyline` with no blur, under things lifted off the page (menus, Balloons, a cover under the pointer); 1px when pressed. Nothing else casts a shadow.
- Only the reader's marks break a panel's edge: a Stamp overlaps the corner of its cover.

## Motion

Things move only in answer to an action. A press moves 1px down and right. A cover under the pointer lifts 3px up and left onto the shadow. The Loader's three dots beat in turn, all on one shared clock, so every Loader on a screen beats together. No entrance animations, no shimmer, no spinners.

## Imagery

- Covers are 2:3, ruled in `keyline`, never cropped to another shape, never tinted. Only the reader's marks, the 18+ Badge and a thin progress pill go over a cover.
- A series with no artwork gets a **blank cover** (`BlankCover`): its stock, picked from the series id so it stays the same, `tone` dots and the title in the display face.
- A banner fades into the page with `ToneFade`. With no banner, the cover is cropped to fill it, never blurred.
- People are 4:5 portrait panels, not circles.

## Icons, Symbols and the logo

- **Icons** are the app's own set of 46 in `src/components/ui/icons.json`, drawn by `<Icon name>`. They are solid, one colour and round at every corner; one-stroke shapes (arrows, ticks, the cross) swell where the pen lands. Never mix in Lucide, Material or another set (Lucide is gone from the app). Sizes: 18 by default, 16 in small Buttons, 20 in the tab bar and icon Buttons, 14 in chips and rows. An icon takes the colour of the text beside it.
- Names: `alert`, `back`, `check`, `check-all`, `clock`, `close`, `download`, `downloaded`, `drive`, `external`, `eye`, `eye-off`, `forward`, `home`, `key`, `library`, `link`, `lock`, `monitor`, `moon`, `more`, `more-vertical`, `offline`, `pages`, `play`, `plug`, `plus`, `refresh`, `rows`, `search`, `server`, `settings`, `sidebar`, `sign-out`, `skip-back`, `skip-forward`, `sort-az`, `sort-down`, `sort-up`, `star`, `sun`, `swap`, `trash`, `updates`, `user`, `user-plus`.
- `play` leads every reading action. `check` means read, `check-all` read up to here, `downloaded` saved on this device. `more` and `more-vertical` open every menu.
- A new icon: a 24 unit grid with 2 units of margin, strokes at least 1.7 wide, a taper on one-stroke shapes, cut-outs at least 1.5 wide, nothing outline-only.
- **Symbols** (`<Symbol name>`) mark states, never an icon or emoji: `silence` (nothing here), `flash` (new), `sweat` (no match), `vein` (failed), `glint` (done), `asleep` (offline).
- **The logo** (`<Mark>`) is the character 漫, shared by manga, manhwa and manhua, cut as three tone dots and three stacked panels, white on a `seal` square. Not below 20px, never recoloured or tilted. The name is one word, ManhuaReader, in the display face. The app icons in `assets/images/` are the same mark.

## Voice

- Plain, short, sentence case everywhere, nav labels included. No all-caps, no italics.
- Join facts with a comma: "5 chapters, 2 unread", "Chapter 2, page 2 of 4". No middle dots, arrows or ellipses in labels.
- A button says what will happen and the Balloon afterwards says it happened: "Add to library", then "Added to your library."
- Speak to the reader as you. The app is never I or we.
- An error says what happened and what is safe, without apology or exclamation mark: "The chapter did not load. Your place is saved."
- The medium's own words appear twice: "To be continued" after a chapter with a next one, "You're caught up" after the newest.

## Components

Primitives in `src/components/ui/`:

| Component | File | What |
| --- | --- | --- |
| Text | `text.tsx` | The type scale above. |
| Icon | `icon.tsx` | The app's icons. |
| Mark, Symbol | `mark.tsx`, `symbol.tsx` | The logo; the six state Symbols. |
| Tone, DotRow, ToneFade | `tone.tsx` | Screentone fills, a row of dots (progress tracks, chapter leaders), a banner's fade into the page. They wrap their SVG in a clipping View so they never spill out of their parent. |
| Button, IconButton | `button.tsx` | Variants `default` (ink), `read` (seal, for reading actions), `destructive`, `outline`, `secondary`, `ghost`, `link`; sizes `sm`, `default`, `lg`, `icon`. `busy` shows the Loader. |
| Badge | `badge.tsx` | `outline` (tags, facts), `wash`, `solid`, `success`, `destructive`, `onart` (over a cover), `adult` (18+). |
| Input | `input.tsx` | With a label, a leading icon, an error line and the focus ring. |
| Segmented | `segmented.tsx` | One choice of a few, with icons; the chosen cell is solid ink. |
| Switch | `switch.tsx` | One switch for every platform. |
| Card | `card.tsx` | A hairline panel; `ruled` gives it a keyline edge. |
| Stamp, UnreadDot | `stamp.tsx` | The tilted seal-red count of unread chapters; the seal dot of an unread row. |
| Seal, SealMark | `seal.tsx` | On a tile, dashed and empty when the series isn't in My library, stamped when it is. On the web the empty Seal shows on hover. |
| Obi | `obi.tsx` | The seal band that opens a page: "Continue Chapter 4, page 9 of 24". `quiet` is the ink "Read again" band; `flush` runs it edge to edge. |
| CaptionBox | `caption-box.tsx` | Ink label boxes heading days and volumes, in place of uppercase labels. |
| Balloon | `balloon.tsx` | A speech balloon: the app's own voice, such as the asleep "You are offline" note in Library. |
| Loader | `loader.tsx` | Three dots beating in turn. |
| Separator, Skeleton, Progress, Label | `misc.tsx` | Skeletons are tone dots; Progress is a seal fill on a dotted track. |

Pieces of screens in `src/components/`:

| Component | File | What |
| --- | --- | --- |
| AppNav | `AppNav.tsx` | Sidebar on wide screens (folds to a 70px rail), bottom tab bar on phones: Home, Library, Updates, and Settings. The Updates Stamp counts new chapters. |
| PageHeader, SectionTitle | `PageHeader.tsx` | A screen's title with one line under it, and a section heading with an action on the right. |
| Cover, BlankCover | `Cover.tsx` | Covers, with the blank stock cover when there is no artwork. |
| SeriesTile, ContinueCard, Bookmark, UpdateRow | `SeriesCard.tsx` | A cover on the shelf; a part-read series; the page the reader stopped on, with the Obi; an updated chapter. |
| Issue | `WeekCard.tsx` | The week as an issue: the week number, a line, and a dot per day stamped with the chapters read. Its stock turns with the week. |
| SettingsCard, SettingRow | `SettingsCard.tsx` | Settings panels and their rows. |
| Sheet, useConfirm | `Sheet.tsx` | Bottom sheets of actions and the yes or no dialog. |
| DeviceSheet, SavingBand | `DeviceSheet.tsx` | What is saved on this device, and the band above the tab bar while chapters save. |
| Tags, People, Related, Links | `SeriesExtras.tsx` | The series page's metadata. |
| Loading, Empty, ErrorView | `states.tsx` | A Loader; a Symbol on a stock panel with a line and an action; a failure with the vein Symbol and Try again. |
