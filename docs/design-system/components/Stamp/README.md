# Stamp

The unread count, stamped in seal red on the corner of a cover.

## When to use

- Counts of what the reader has not read: top right of a SeriesTile, overlapping the corner by `space-1-5`; beside Downloads in the sidebar. Cap at "999+".
- `mr-unread`, the 8px dot, marks a single unread chapter in a row and a non-empty queue on the tab bar.
- Tilted 6 degrees to the left and ringed 2px in the colour of the ground beneath, so it reads as stamped on top.

## You supply

`count`, `size` (`sm` 20px, default 26px, `lg` 40px) and a `label` for screen readers ("7 unread").

## In the app

`h-[26px] min-w-[26px] -rotate-6 items-center justify-center rounded-full border-2 border-background bg-seal px-1.5`, numeral `font-heading text-[13px] text-seal-foreground` (the `stamp` style: numerals are never in the display face at this size). When it appears, scale it from 1.4 to 1 in 120ms.

## Avoid

A Stamp for a label (that is a Badge) or for anything that is not the reader's own.
