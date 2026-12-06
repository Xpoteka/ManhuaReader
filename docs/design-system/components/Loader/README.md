# Loader

Three dots growing from left to right and beating in turn: the dots of the logo as the busy sign.

## When to use

- Small (4, 6 and 8px) inside a busy Button and beside a line of text.
- Large (8, 12 and 16px) centred above one line of text while a screen opens: "Opening chapter".
- It takes the colour of the text around it and replaces the platform spinner everywhere.

## You supply

`size`, and a `label` for screen readers.

## In the app

Three `rounded-full` Views in a `flex-row items-center gap-[3px]`, each fading from 25% to 100% and back over a second, 150ms apart.
