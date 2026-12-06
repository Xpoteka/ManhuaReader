# Cast

Characters and staff as a row of small portrait panels, like the cast page at the front of a volume.

## When to use

- On a series screen under "Cast" and "Staff". Main characters first. Scrolls sideways.
- Each panel is 4:5, ruled in `keyline`, `radius-md`; the name in `caption-strong`, the role in `caption` and `muted-foreground`.
- No image: a stock panel with the initial in the display face.

## You supply

A list of people (`name`, `role`, `image`).

## In the app

Panel `aspect-[4/5] w-[76px] overflow-hidden rounded-md border-rule border-keyline bg-muted`; row `flex-row gap-2`.

## Avoid

Circular portraits.
