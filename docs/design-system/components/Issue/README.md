# Issue

The header of Updates: this week's new chapters as an issue of a weekly magazine, printed on tinted newsprint.

## When to use

- Once, at the top of Updates. The week number in `display`, "Week 49" in `subheading`, and one line of counts in `caption`.
- The stock changes with the week, in the order sakura, tamago, wakaba, sora.
- With nothing new this week it still shows, with "Nothing new since Monday".

## You supply

`week`, `count`, `since`.

## In the app

`flex-row items-center gap-4 rounded-lg border-rule border-keyline bg-stock-tamago px-4 py-2`; the number `font-display text-[56px] leading-[64px]`; all text `text-stock-foreground`.

## Avoid

A stock anywhere else on this screen. Seal red on a stock.
