# Card

A sheet laid on the page that groups one subject in settings, or asks one question.

## When to use

- Hairline edge (`border`) for a settings group.
- `ruled` (`keyline`) for a dialog or anything the reader has to answer.
- Header (title in `subheading`, one line in `ui` and `muted-foreground`), content, footer with the actions; in a dialog the actions sit at the right, the confirming one last.

## You supply

The parts and what goes in them.

## In the app

`gap-4 rounded-lg border border-border bg-card p-5`; ruled: `border-rule border-keyline`. No shadow.

## Avoid

Cards around rows of a list: rows are separated by hairlines. Cards inside Cards.
