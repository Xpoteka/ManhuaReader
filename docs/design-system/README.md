ManhuaReader is a self-hosted reader for manga, manhwa and manhua: one library on your own server, read on the web, Android and iOS. The interface is printed like the thing it holds. Ink on paper, grey made of screentone dots, and one red seal that marks what belongs to the reader. It is also soft and a little loud: every corner is rounded, titles are set in a bouncy round display face, and the icons are the app's own, inked rather than ruled.

## Four rules

1. **Print in black and white.** Build every screen from `background`, `foreground` and the neutral tokens. Colour comes from the covers and the pages; the interface does not compete with them.
2. **Red is the seal, and the seal is the reader's.** Use `seal` only for the logo, unread Stamps, the in-library Seal, reading progress and the action that opens a page (the Obi, the `read` Button). Never for links, generic buttons, decoration or errors.
3. **Grey is screentone.** Where a pattern can be drawn, hover, loading, disabled and scrim are dots (`mr-tone-1` to `mr-tone-3`, coloured `tone`), and artwork dissolves into the page as dots (`mr-tonefade`), never as a smooth gradient or a blur. Use the flat `muted` only where a pattern cannot be drawn.
4. **Round every corner, and let size pick the radius.** `radius-sm` for labels, `radius-md` for controls and covers, `radius-lg` for panels, `radius-xl` where the interface meets the edge of the device or speaks, `radius-full` for dots and pills. A square corner appears only where a band runs off the screen. Only the reader's marks (Stamp, Seal, avatar) tilt.

## Colour

- Two themes. **Paper** is the page; **Night** sets `background` to solid black so an OLED screen switches off behind the pages. Every token has a value in both.
- Set text in `foreground` on `background`, `card`, `muted` and `sidebar`. Set secondary text (counts, dates, read chapters, placeholders) in `muted-foreground`.
- `primary` is solid ink, the heaviest thing on a page: default Buttons, the chosen Segmented cell, the active nav item, CaptionBoxes. Its text is `primary-foreground`.
- On a `seal` fill, text is `seal-foreground`. When the seal colour is itself text or a thin line on the page ("page 9 of 24"), use `seal-ink`. Put `seal-wash` behind the one chapter the reader is in the middle of.
- `destructive` is for removing things and for failures, always with a word or a Symbol beside it. It is darker than `seal` in Paper and lighter in Night, so the two differ in lightness, not only hue. Text on a destructive fill is `destructive-foreground`.
- `success` is for finished things that are not about reading: Downloaded, Saved.
- The four stocks (`stock-sakura`, `stock-tamago`, `stock-wakaba`, `stock-sora`) are tinted newsprint. Use one per block for the Issue header in Updates, blank covers and the panel of an Empty state; text on them is `on-stock`. Never use a stock as a page background.
- The reader has its own tokens (`reader`, `reader-chrome`, `reader-foreground`, `reader-muted`) that are the same in both themes.
- Lines: `keyline` rules every cover, page image and pressable control. `input` edges a text field at rest. `border` is only the hairline between rows and around quiet Cards.
- Focus is a solid 2px ring in `ring`, 2px outside the control, on every surface.
- Every text pair named above holds at least 4.5:1 in both themes; `keyline`, `input` and `ring` hold 3:1 on `background` and `card`.

## Type

- Two families, both round. `display` (Mochiy Pop One) is the loud voice. Use it for screen titles (`title`), series titles (`title-xl` on wide screens), the name of the app, the title on a blank cover, the initial in the avatar, and the two `display` moments: "To be continued" on the EndCard and the week number in the Issue. Never set a sentence in it, never go below 14px, and use at most one `display`-size line on a screen.
- `sans` (M PLUS Rounded 1c) is everything else: `heading` for sections inside a screen, `subheading` for panel titles and the Obi, `body` for the synopsis, `ui` and `ui-strong` for controls and rows, `caption` and `caption-strong` for metadata, `stamp` for the count in a Stamp and the 18+ mark, `nombre` for page numbers.
- The display face bounces: its letters reach 0.84 em above the baseline and 0.28 em below, and accents go higher. Keep the line height its styles give (1.43 times the size) wherever the words come from data, or tall letters and accents are cut off. Only fixed copy may close up: the EndCard's line to 1.2, the Issue's numerals to 1.15.
- Set numerals smaller than 24px in `sans`, never in `display`. The display face draws its 9 like a handwritten q: a pleasure in the Issue at 56px, a misreading in a Stamp at 13px.
- Sentence case everywhere, including group headings and nav labels. No all-caps, no tracked-out labels, no italics.
- Digits in M PLUS Rounded 1c are tabular; align page counts and dates to the right in rows.
- Titles in Chinese, Japanese or Korean fall back to the platform's own gothic. Do not fake the display face for them.
- Both families are under the SIL Open Font License 1.1. The files in `fonts/` are Latin-only cuts of each weight, small enough to bundle.

## Space, line and shape

- A 4px grid. The gutter between covers and between panels is `space-2`, tight like a page of panels; rows of covers sit `space-4` apart. Page margins are `space-4` on phones, `space-6` on tablets, `space-8` on computers.
- Corners: `radius-sm` (6px) for Badges, CaptionBoxes and covers under 60px wide. `radius-md` (12px) for Buttons, fields, chips, the Segmented box, covers on the shelf, cast portraits and rows that highlight. `radius-lg` (16px) for Cards, the Bookmark, the Issue, ContinueCards and the panel of an Empty state. `radius-xl` (24px) for the top of a Sheet, dialogs and Balloons. `radius-full` for Stamps, dots, avatars, the Switch, the ends of a Progress bar and the tab bar's highlight.
- Nest corners: a panel's radius is the radius of what it holds plus the padding between them. A ContinueCard is a `radius-sm` cover, 10px of padding and a `radius-lg` edge.
- A band that runs off both edges of the screen (the Obi across a series, the tab bar, the reader's bars) has no corners. A Button is never fully round: among controls, `radius-full` is only the Switch.
- `stroke-keyline` (1.5px) for ruled edges, `stroke-hairline` between rows, `stroke-heavy` for the one rule that needs weight.
- One shadow: `shadow-lift`, a hard 3px offset with no blur that follows the rounded corner, under things lifted off the page (menus, toasts, a cover under the pointer). `shadow-press` as they are pressed back. Nothing else casts a shadow.
- Only the reader's marks may break a panel's edge: a Stamp overlaps the corner of its cover by `space-1-5`.

## Motion

Move only in answer to an action. A Stamp or Seal lands (scale 1.4 to 1 in 120ms, keeping its tilt). A cover under the pointer lifts 3px up and left onto `shadow-lift`; a press moves 1px down and right. The Loader's three dots beat in turn; a Skeleton's dots drift. No entrance animations and no shimmer. With reduced motion, nothing moves.

## Imagery

- Covers are 2:3, ruled in `keyline`, `radius-md` (`radius-sm` under 60px wide), never cropped to another shape, never tinted. The only things drawn over a cover are the reader's marks, the 18+ Badge and a 4px progress pill floating `space-2` inside its bottom edge.
- A series with no artwork gets a blank cover: a stock, `mr-tone-2` dots and the title in the display face. Pick the stock from the series id so it stays the same.
- A page image (in the Bookmark) shows the top of the page at its full width.
- People are 4:5 portrait panels with `radius-md` corners (Cast), not circles.
- A banner fades into the page with `mr-tonefade`. With no banner, crop the cover; do not blur it.

## Iconography

- Icons are the app's own set of 44, in `assets/Icons/` and from `window.ManhuaReader.icon(name)`. They are solid, one colour and round at every corner. Anything drawn in one stroke of the pen is inked: arrows, ticks and the cross swell where the pen lands and thin where it lifts. Details are cut out of the shape as dots and slits, the way the logo's panels are cut. Do not mix in Lucide, Material or any other stock set, and do not redraw them as outlines.
- 18px by default, 16px in small Buttons, 20px in the tab bar and icon Buttons, 14px in chips, Segmented cells and rows. An icon takes the colour of the text beside it.
- Navigation: `library` for My library, `server` for Server library, `updates` for Updates, `download` for Downloads, `settings`.
- `more` and `more-vertical`, the logo's three growing dots, open every menu of further actions. `play` leads every reading action. `check` means read, `check-all` read up to here, `downloaded` saved on the device.
- Draw a new icon the same way: on the 24 unit grid with 2 units of margin, strokes at least 1.7 units wide, a taper on anything that is one stroke of the pen, cut-outs at least 1.5 units wide, nothing outline-only.
- States use the six Symbols (silence, flash, sweat, vein, glint, asleep) from `assets/Symbols/`, never an icon and never emoji.

## Logo

- The logo is `assets/Logos/mark.svg`: the character 漫, shared by manga, manhwa and manhua, cut as three tone dots and three stacked panels with rounded corners, white on a `seal` square. `lockup.svg` and `lockup-night.svg` set it beside the name.
- Keep clear space of one large dot on every side. Do not go below 20px; below 32px expect the inner slits to close.
- On a single ink, use `glyph-ink.svg` or `glyph-paper.svg`. Never recolour the seal, never place the white glyph on anything but `seal`, never tilt the logo (only Stamps and Seals inside the interface tilt).
- Write the name as one word, ManhuaReader, in the display face (`wordmark-ink.svg`, `wordmark-paper.svg`).

## Voice

- Plain, short, sentence case. Name things the way the reader does: "My library", "Server library", "Continue Chapter 2", "Mark this and earlier as read".
- Join facts with a comma, or write the sentence: "9 series, 14 unread chapters", "Chapter 2, page 2 of 4". No middle dots, no arrows, no ellipses in labels.
- A button says what will happen and the Balloon afterwards says it happened: "Add to library", then "Added to your library."
- Speak to the reader as you. The app is never I or we.
- An error says what happened and what is safe, with no apology and no exclamation mark: "The chapter did not load. Your place is saved."
- The medium's own words appear in two places only: "To be continued" after a chapter that has a next one, and "You're caught up" after the newest.

## Building with the components

- The components are class-based. Wrap the screen in an element with class `mr`, load `components/bundle.css` after the tokens, and copy the markup from a component's preview.
- `window.ManhuaReader` (from `components/bundle.js`) returns the drawings as inline SVG that takes the colour of the text around it: `icon(name)` for an icon, `mark()` for the logo's glyph, `symbol(name)` for one of the six Symbols. Use them, not the image files, wherever a drawing has to follow the theme.
- In the app the same components are React Native with NativeWind; each component's guideline gives the classes, and the section "Adopting it in the app" gives the order to change things in.

## Intentional additions

Components the app does not have today, and why each is here:

- **Stamp**, **Seal**: the reader's marks, replacing the orange count badge and the bookmark button.
- **Obi**: the one place a reading action lives, replacing the large primary button and the play disc.
- **Bookmark**: the library opens at the page the reader stopped on.
- **CaptionBox**: group headings, replacing uppercase labels.
- **Issue**: Updates as a weekly issue.
- **Icon**: the app's own icons, replacing the Lucide set.
- **Balloon**, **Symbol**, **Loader**: the app's speech, its status marks and its busy sign, replacing toasts, state icons and the platform spinner.
- **Switch**: one switch for all platforms.
- **ChapterRow**, **EndCard**, **SeriesHeader**, **Cast**: not new; they name markup that is written inline in the series and reader screens today.
