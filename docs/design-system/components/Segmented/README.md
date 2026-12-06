# Segmented

One choice of a few, as joined cells in a ruled, rounded box with the chosen one filled in ink.

## When to use

- Sorting and modes with two to four options of one or two words each: A–Z, Recent, Most unread; Vertical, Paged.
- `sm` (27px) inside a dense row or a Card.
- Filters that combine are FilterChips; a single on or off is a Switch.

## You supply

`value`, `options` (`value`, `label`, optional `icon`), `onChange`, `size`.

## In the app

Container `flex-row self-start overflow-hidden rounded-md border-rule border-keyline bg-background`; cell `h-[33px] flex-row items-center gap-1.5 px-3` with `border-l-rule border-keyline` on all but the first; chosen cell `bg-primary` and `text-primary-foreground`; label `font-strong text-[13px]`.
