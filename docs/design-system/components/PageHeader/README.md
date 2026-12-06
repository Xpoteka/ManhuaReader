# PageHeader

The title of a main screen in the display face, one line beneath it, and room for an action at the right.

## When to use

- Every tab: My library, Server library, Updates, Downloads, Settings.
- The line beneath is a count or one sentence: "9 series, 14 unread chapters".

## You supply

`title`, `description`, an optional `right` slot and children.

## In the app

Title `font-display text-[28px] leading-10`, line `font-sans text-sm text-muted-foreground` directly beneath, `py-4`.
