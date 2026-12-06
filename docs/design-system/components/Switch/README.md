# Switch

An on or off setting: a ruled pill with a round knob, filled in ink when on.

## When to use

- Settings only, at the right of a row whose title says what turns on.
- The same on every platform; it replaces the platform switch.

## You supply

`value`, `onValueChange`, `label` for screen readers, `disabled`.

## In the app

Pressable `h-[26px] w-[46px] rounded-full border-rule border-keyline bg-background` with `role="switch"`; knob `h-[18px] w-[18px] rounded-full bg-foreground`, moved 20px when on; on: `border-primary bg-primary`, knob `bg-primary-foreground`.
