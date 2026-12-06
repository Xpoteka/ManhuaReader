# FilterChip

A rounded toggle for one filter, filled in ink with a tick when it is on.

## When to use

- Filters that can combine: "Unread only", "Not in my library", "In my library".
- Sits after the Segmented sort in the same row.

## You supply

`label`, `active`, `onPress`, optional `icon` (shown only when off; on always shows `check`).

## In the app

`h-9 flex-row items-center gap-1.5 rounded-md border-rule border-keyline bg-background px-3`; on: `border-primary bg-primary` with `text-primary-foreground` and the `check` icon at 14px.

## Avoid

Seal red for the on state. A fully round chip: it sits beside the Segmented box and shares its corner.
