# Icon

One of the app's own 44 icons: a solid, single-colour drawing on a 24 unit grid, round at every corner, with inked strokes.

## When to use

- In front of a Button, chip or Segmented label, alone in an icon Button, in rows and menus, in the navigation.
- 18px by default, 16px in small Buttons, 20px in the tab bar and icon Buttons, 14px in chips, Segmented cells and rows.
- It takes the colour of the text beside it. An icon alone needs a label for screen readers on the control that holds it.
- `more` and `more-vertical` open menus, `play` leads reading actions, `check` is read, `check-all` read up to here, `downloaded` saved on the device.

## You supply

`name` (one of the 44, listed with their uses in the Icons asset group), `size`, and the colour through the text colour.

## In the app

The `Icon` component in `src/shared/ui/atoms/icon.tsx` draws the path for `name` from `icons.json` with `react-native-svg`: `<Icon name="play" className="text-seal-foreground" />`. On the web, `window.ManhuaReader.icon(name)` returns the same drawing as inline SVG.

## Avoid

Icons from Lucide or another set beside these. Outlined versions. An icon in place of a Symbol in an Empty state. Seal red on an icon that is not part of a reading action.
