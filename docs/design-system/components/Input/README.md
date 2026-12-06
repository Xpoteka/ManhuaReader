# Input

A 44px single-line text field, with room for an icon inside its left edge.

## When to use

- The edge is `input` at rest. On focus it turns `ring` and doubles in width.
- A label in `caption-strong` sits above; only search may rely on its placeholder.
- An error turns the edge `destructive` and puts one line under the field that says what to do: "Use at least 8 characters."

## You supply

The usual text-input props, plus `icon`, `label`, `error`.

## In the app

`h-11 w-full rounded-md border-rule border-input bg-card px-3 font-sans text-base text-foreground`, placeholder `text-muted-foreground`; with an icon, `pl-10` and the 18px icon at `left-3`.
