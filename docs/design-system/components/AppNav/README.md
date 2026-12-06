# AppNav

The app's navigation: a sidebar on computers and tablets, a bar along the bottom on phones.

## When to use

- The active item is solid ink: the whole `radius-md` row in the sidebar, a pill behind the icon on the bar. The others are `sidebar-foreground` or `muted-foreground`.
- Icons: `library`, `server`, `updates`, `download`, `settings`, at 18px in the sidebar and 20px on the bar.
- Sidebar: the mark at 36px with the name in the display face at 16px and the server host in `caption`; group labels in sentence case; the reader's avatar seal and name at the bottom.
- A queue of downloads shows as a small Stamp in the sidebar and as the 8px seal dot on the bar.
- The bar's top edge and the sidebar's right edge are `keyline`.

## You supply

What it takes today: the routes, the active one, the insets.

## In the app

Sidebar row `h-10 flex-row items-center gap-3 rounded-md px-3`, active `bg-primary` with `text-primary-foreground`. Bar highlight `h-7 w-[52px] rounded-full`, label `font-strong text-[11px]`.

## Avoid

Seal red for the active item. A tinted highlight: it is solid ink or nothing.
