# ChapterRow

One line of a table of contents: a chapter, where the reader is in it, its date and its actions.

## When to use

- Unread: the seal dot and the label in `ui-strong`. Read: the `check` icon and `muted-foreground`. In progress: a `seal-wash` block with `radius-md` corners behind the row, in place of its hairline, and the place in `seal-ink` on a second line.
- On screens wider than 600px a dotted leader joins the title to the date.
- A downloaded chapter shows the `downloaded` icon in `success`; one that is downloading shows the Loader.
- Rows are separated by hairlines, not boxed. Volumes are headed by CaptionBoxes.
- **UpdateRow** is the same row with a 40px cover in front and the series title as its label, used in Updates.

## You supply

`chapter`, `onPress`, `onMenu` (also on a long press), and the download state.

## In the app

`min-h-[52px] flex-row items-center gap-3 border-b border-border py-2 pl-2 pr-1`; label `font-strong text-sm`; date `font-sans text-xs text-muted-foreground`; the menu is a 32px ghost icon Button with `more`.
