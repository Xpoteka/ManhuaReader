# Balloon

The app speaking: a speech balloon for a toast or a hint.

## When to use

- Toast: after an action, above the tab bar, with `shadow-lift`. Past tense, with a full stop: "Added to your library."
- Hint: shown once, its tail pointing at the thing it explains.
- Something that needs an answer is a ruled Card; an empty screen is Empty.

## You supply

The sentence, an optional leading Seal or Symbol at 20 to 24px, and the tail direction (`down`, `up` or none).

## In the app

`max-w-[300px] rounded-xl border-rule border-foreground bg-popover px-4 py-3`, text `font-sans text-sm`; the tail is a 14px square of the same fill and edge, rotated 45 degrees under the left third.

## Avoid

More than two lines. Errors that stay on screen.
