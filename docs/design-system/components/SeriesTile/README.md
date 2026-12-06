# SeriesTile

A cover on the shelf with the reader's marks on it, and its title and one line beneath.

## When to use

- The cover is 2:3, ruled in `keyline`, `radius-md`. The Stamp sits top right and breaks the corner; the 18+ Badge sits top left, inside; a 4px progress pill floats `space-2` inside the bottom edge while a series is part-read; in the server library the Seal sits lower right.
- Title in `ui-strong`, two lines at most. One line beneath in `caption`: "2 unread", "All read", "31 chapters".
- No artwork: a blank cover on a stock with tone and the title in the display face.
- Under a pointer the cover lifts 3px up and left onto `shadow-lift`.

## You supply

The series card `s`, `width`, an optional `subtitle`, and in the server library `onToggleLibrary` and `pending`.

## In the app

Cover `aspect-[2/3] overflow-hidden rounded-md border-rule border-keyline bg-muted`; the wrapper is not clipped, so the Stamp can sit at `-right-1.5 -top-1.5`. The shelf is a grid with `gap-x-2 gap-y-4`.

## Avoid

Drop shadows, or a gradient over the artwork to carry text.
