# Seal

The collector's seal: the mark that a series is in the reader's library, and the button that puts it there.

## When to use

- On a SeriesTile in the server library, lower right, 32px: a dashed, empty rounded square with the `plus` icon when the series is not in the library, the red seal when it is. Pressing stamps it or lifts it.
- Inside the small outline Button on a series screen, 18px, untilted, beside "In my library".
- At 36px, untilted, it is the brand in the sidebar. On a red disc with the reader's initial in the display face it is the avatar.

## You supply

`inLibrary`, `onToggle`, `pending`, and a `label` that says what a press will do ("Add Moss Witch to my library").

## In the app

Pressable `h-8 w-8 -rotate-[4deg] items-center justify-center rounded-[7px] border-2 border-background bg-seal` holding the glyph from `assets/Logos/glyph-paper.svg` at 68%. Empty: `rotate-0 border-rule border-dashed border-foreground bg-background/85` with the `plus` icon at 16px.

## Avoid

The seal as decoration. Tilting the logo outside the interface.
