# Bookmark

The top of the library: the page the reader stopped on, as a ruled panel with the Obi beneath it.

## When to use

- For the one series read most recently that still has something to read. It shows the image of the page in `next.progress.page` (the same image the reader loads), cropped 16:9 from the top, with a CaptionBox naming the series and the Obi naming the chapter and place.
- If that image cannot load, fall back to the series banner, then to the top of the cover.

## You supply

The series card `s` with its `next` chapter, and `width`.

## In the app

`overflow-hidden rounded-lg border-rule border-keyline bg-card`; image `aspect-video` with the content fitted to cover from the top; CaptionBox at `bottom-2 left-2`; then the Obi.

## Avoid

More than one on a screen. A blurred cover as the fallback.
