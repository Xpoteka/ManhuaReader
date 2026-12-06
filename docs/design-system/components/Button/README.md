# Button

A pressable rounded rectangle with a label, an optional icon in front and the three-dot Loader while it is busy.

## When to use

- `default` is solid ink: the main action on a view that is not reading ("Save", "Sign in", "Try again"). One per view.
- `read` is the seal: only for an action that opens a page ("Read Chapter 3", "Next: Chapter 3"). Where that action belongs to a whole series or to the Bookmark, use the Obi instead.
- `outline` for the neutral action beside it, `secondary` for a quiet filled one, `ghost` in toolbars and rows, `link` inside text (underlined ink, never red).
- `destructive` for removing something, with a label that names what goes.
- Sizes: `sm` 32px, default 40px, `lg` 48px, `icon` 40px square. All of them are `radius-md`; an icon Button is a rounded square and needs a `label` for screen readers.

## You supply

`title`, an optional `icon` (a name from the icon set), `variant`, `size`, `busy`, `disabled`, `onPress`. Busy shows the Loader in place of the icon and blocks presses; disabled drops to 45% opacity.

## In the app

`h-10 flex-row items-center justify-center gap-2 rounded-md border-rule border-primary bg-primary px-4`, label `font-strong text-sm text-primary-foreground`. On the web, hover shows tone over the fill; a press moves the button 1px down and right. On phones a press swaps the fill for `accent` on outline and ghost, and drops solid fills to 85%.

## Avoid

Fully round buttons: `radius-full` is for dots, Stamps and the Switch. `read` on anything that does not open a page. Arrows, ellipses or exclamation marks in labels.
