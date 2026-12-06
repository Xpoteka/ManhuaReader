# Progress

How far through: a solid seal bar with round ends on a dotted track.

## When to use

- Reading progress only. 6px in panels, 4px (`thin`) in ContinueCards and rows, and `onart`, a 4px pill on a darkened track floating `space-2` inside the bottom edge of a cover.
- Anything else that takes time uses the Loader or a number in words.

## You supply

`value` from 0 to 1.

## In the app

Track `h-1.5 w-full` showing a row of `tone-strong` dots (or `bg-muted` where dots cannot be drawn), bar `h-full rounded-full bg-seal`. On a cover: `absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-black/60`.
