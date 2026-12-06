# Empty

A screen with nothing to list, or something that went wrong: a blank panel on a stock with one Symbol, a heading, one sentence and one action.

## When to use

- Nothing yet: the silence Symbol. Say what will appear here and how to get it.
- It failed: the vein. Say what happened and what is safe.
- Offline: asleep. Say what still works.
- One action: a default Button, or outline if it only goes somewhere else.

## You supply

`symbol`, `title`, `text`, and the action as children.

## In the app

Panel `h-28 w-[168px] items-center justify-center rounded-lg border-rule border-keyline bg-stock-sora` with Tone level 1 and the Symbol at 56px in `text-stock-foreground`; title `font-heading text-xl`; text `font-sans text-sm text-muted-foreground`, at most 36 characters to a line.

## Avoid

An apology. An icon or an emoji in place of the Symbol.
