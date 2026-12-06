# EndCard

What the reader sees after the last page of a chapter.

## When to use

- With a next chapter: "End of Chapter 2" in `ui`, "To be continued" in the display face, and one `read` Button, `lg`, with `play`: "Next: Chapter 3".
- At the newest chapter: the glint Symbol, "You're caught up", and an outline Button back to the series.

## You supply

The chapter and its `next`, and the two handlers.

## In the app

`items-start gap-4 bg-reader px-6 pb-12 pt-8`; the line `font-display text-[40px] leading-[48px] text-reader-foreground`.

## Avoid

Borrowing these two lines anywhere else in the app.
