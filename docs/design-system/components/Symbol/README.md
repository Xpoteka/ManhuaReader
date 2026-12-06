# Symbol

Six marks from the medium's own vocabulary that say how things are, drawn with a 3px line that is round at every end and join.

## When to use

- silence (nothing here), flash (new, or needs the reader), sweat (slow, or unsure), vein (it failed), glint (done, caught up), asleep (offline).
- 56px in an Empty panel, 72px for a whole-screen error, 20px at the start of a Balloon.
- One ink: `foreground`, `on-stock` on a stock, `reader-foreground` in the reader.

## You supply

`name` and `size`.

## In the app

Draw them with `react-native-svg` from the files in `assets/Symbols/`, with the colour passed in.

## Avoid

A Symbol with no words beside it. Emoji.
