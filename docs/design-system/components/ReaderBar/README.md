# ReaderBar

The reader's chrome: a title bar above the page and a page bar below it, the same in both themes.

## When to use

- Shown by a tap in the middle of the page, hidden while reading.
- Title bar: `back`, the series title in 15px bold, the chapter beneath in `reader-muted`.
- Page bar: `skip-back`, the page as "2 / 4" in `nombre` over a dotted track with a round-ended seal fill, `skip-forward`, a rule, the mode button (`rows` while vertical, `pages` while paged) and, when paged, `swap` for the direction.
- While hidden, only the page number shows, small, in a dark pill in the outer bottom corner: right when reading left to right, left when reading right to left.

## You supply

The chapter, the page and count, and the handlers the reader has today.

## In the app

Bars `bg-reader-chrome`, text `text-reader-foreground`, buttons 40px and `rounded-md`. The bars run the full width with no corners; they do not float.
