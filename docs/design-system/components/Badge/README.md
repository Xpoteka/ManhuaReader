# Badge

A small rounded label for one fact about a series or an account.

## When to use

- `outline` (the default) for type, status, dates, score and tags; a tag's rank follows its name in `muted-foreground`.
- `wash` for a quieter fact beside outlined ones; `solid` for a role ("Admin"); `success` for "Downloaded"; `destructive` for "Failed".
- `adult` is the 18+ mark: reversed, in the `stamp` style, top left on a cover.
- `onart` over artwork that is not a cover.
- Counts are Stamps. Group headings are CaptionBoxes.

## You supply

`label` or children (a 12px icon may lead), `variant`.

## In the app

`h-[22px] flex-row items-center gap-1 self-start rounded-sm border border-input px-1.5`, label `font-strong text-xs text-foreground`.

## Avoid

A green badge for "Ongoing": status is a fact, not a success. Fully round labels: round and red is a Stamp.
