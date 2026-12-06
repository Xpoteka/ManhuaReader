# Sheet

A list of actions rising from the bottom of a phone, or a ruled menu on a wide screen.

## When to use

- Actions on one chapter or one series. The title says which: "Tower of Tests, Chapter 2".
- Rows are 48px with an 18px icon in `muted-foreground`; destructive rows come last, in `destructive`.
- Behind it the page is toned back: `scrim` at 45% with `mr-tone-3` dots, no blur.

## You supply

`title`, `actions` (`label`, `icon`, `onPress`, `destructive`), `onClose`.

## In the app

Phone: `rounded-t-xl border-t-rule border-foreground bg-popover p-2` with a 36 by 4px `rounded-full` ink grip. Wide: `w-[320px] rounded-[20px] border-rule border-foreground` with `shadow-lift` (a hard 3px offset; `boxShadow` on the style prop). Rows are `rounded-md`, so the corner of the menu is theirs plus its padding.
