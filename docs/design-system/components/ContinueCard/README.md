# ContinueCard

A compact card for a series the reader is part-way through: small cover, chapter and place, progress.

## When to use

- For every part-read series after the first, which gets the Bookmark.
- The whole card opens the reader; there is no separate play button.
- The place ("page 9 of 24") is in `seal-ink`; a chapter not yet opened says "not started".

## You supply

The series card `s` with its `next` chapter, and `width`.

## In the app

`flex-row gap-3 rounded-lg border-rule border-keyline bg-card p-2.5`, cover 56px wide and `rounded-sm`, title `font-strong text-sm`, line `font-sans text-xs text-muted-foreground`, a thin Progress at the bottom.
