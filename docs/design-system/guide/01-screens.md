# Screens

How the components go together on each screen of the app. Previews of the main ones are under Screens in the component list.

## My library

1. PageHeader: "My library" and one line of counts, "9 series, 14 unread chapters".
2. The Bookmark for the series read most recently that still has something to read. Other part-read series follow as ContinueCards: in a sideways row under a "Continue reading" heading on phones, beside the Bookmark under "Also open" on wide screens.
3. The heading "All series", then the search Input, the Segmented sort (A–Z, Recent, Most unread) and the FilterChip "Unread only".
4. The shelf of SeriesTiles: three columns on a phone, more as the width allows (`mr-shelf`, covers at least 104px wide).

With nothing in the library, show Empty with the silence Symbol and a Button to the server library.

## Server library

The same header, search and shelf. Each tile carries the Seal in its lower right corner: dashed and empty when the series is not in the reader's library, stamped when it is. The FilterChips are "Not in my library" and "In my library"; the tile's second line is its chapter count.

## Updates

PageHeader, then the Issue for the current week, then the Segmented scope (My library, Everything). Each day is headed by a CaptionBox ("Today", "Yesterday", then the date written out, "Thursday 3 December") and lists UpdateRows: unread ones carry the seal dot, read ones the `check` icon and `muted-foreground`.

## Series

1. SeriesHeader, with outline icon Buttons for Back (`back`) and the actions menu (`more-vertical`) on the banner.
2. A small outline Button with the Seal inside it, "In my library" or "Add to library", and one line of facts beside it: "5 chapters, 2 unread". No stat boxes.
3. The synopsis in `body`, four lines, then a link Button "Show more".
4. Tags as outline Badges with their rank in `muted-foreground`; spoiler tags behind a link Button.
5. Cast, then Staff, Related and Links under `heading`s.
6. "Chapters" with the sort Button on the right; a CaptionBox per volume; ChapterRows.

## Reader

Pages on `reader`, edge to edge. A tap in the middle shows the ReaderBar; otherwise only the page number shows, in the outer bottom corner. After the last page comes the EndCard. Nothing in the reader follows the theme.

## Downloads

PageHeader "Downloads" with the total size as its line. One group per series, headed by a CaptionBox with the series title; ChapterRows with the size in place of the date and a ghost icon Button (`close`) to remove. With nothing downloaded: Empty, silence, "Nothing saved on this device".

## Settings and sign in

Settings are hairline Cards, one per subject, with Switches and Segmented controls; a destructive Button sits last in its Card. The sign-in screen is the mark at 56px, the name in `title-xl`, the fields, and one default Button, `lg`, "Sign in".
