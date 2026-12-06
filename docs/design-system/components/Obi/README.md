# Obi

The band that opens a page: a full-width strip in seal red, named after the paper belt around a volume.

## When to use

- Once per screen, for the reading action of a series or of the Bookmark: "Continue Chapter 2" with "page 2 of 4" at the right, "Start reading Chapter 1", "Read Chapter 3".
- On the series screen it crosses the bottom 44px of the cover and runs off both edges of the screen; under a Bookmark it closes the panel and takes the panel's corners; anywhere else it is `radius-md`.
- When there is nothing left to read, the quiet variant in ink: "All read. Read again".

## You supply

`label`, optional `meta` (the place), `icon` (`play`; `check-all` when quiet), `quiet`, `onPress`.

## In the app

`min-h-14 w-full flex-row items-center gap-3 rounded-md bg-seal px-4`, label `flex-1 font-strong text-base text-seal-foreground`, meta `font-strong text-xs text-seal-foreground`. No border; `rounded-none` where it runs off the screen or closes a panel that clips it.

## Avoid

A second Obi on the same screen. Anything in it that is not a reading action. A shadow.
