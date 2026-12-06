# Icons

The app's own 44 icons, drawn for ManhuaReader. Each is one solid shape on a 24 unit grid with about 2 units of margin, round at every corner. Strokes are inked: arrows, ticks and the cross swell where the pen lands and thin where it lifts. Details are cut out as dots and slits, the way the panels of the logo are cut. They replace the Lucide set the app used before.

- Single ink. The files are drawn in ink (#1a1817); in the interface an icon takes the colour of the text beside it, so use `window.ManhuaReader.icon(name)` on the web and the `Icon` component in the app, not these files, wherever the theme can change.
- `icons.json` holds every icon's path under its name, for the `Icon` component (see Adopting it in the app). Each path is filled with fill-rule evenodd on a `0 0 24 24` viewBox.
- Sizes: 18px by default, 16px in small Buttons, 20px in the tab bar and icon Buttons, 14px in chips, Segmented cells and rows. Not below 14px.
- Do not outline them, recolour parts of one, or put another icon set beside them.

| File | Use |
| --- | --- |
| `back.svg` | Back, and close the reader |
| `forward.svg` | Onward: a row or a label that leads somewhere |
| `swap.svg` | Switch reading direction |
| `sort-down.svg` | Sort, newest first |
| `sort-up.svg` | Sort, oldest first |
| `sort-az.svg` | Sort by title |
| `search.svg` | Search fields |
| `more.svg` | Actions for a row |
| `more-vertical.svg` | Actions for a screen |
| `close.svg` | Dismiss; take a download off the list |
| `plus.svg` | Add; the empty Seal |
| `check.svg` | Read; a filter that is on |
| `check-all.svg` | Mark this and earlier as read |
| `external.svg` | A link that leaves the app |
| `refresh.svg` | Refresh, try again |
| `library.svg` | My library |
| `server.svg` | Server library, server address |
| `updates.svg` | Updates |
| `download.svg` | Downloads, download |
| `downloaded.svg` | A chapter saved on the device |
| `offline.svg` | Not connected, or not on this platform |
| `drive.svg` | Storage on this device |
| `settings.svg` | Settings |
| `play.svg` | Start or continue reading |
| `skip-back.svg` | Previous chapter |
| `skip-forward.svg` | Next chapter |
| `pages.svg` | Paged reading |
| `rows.svg` | Vertical reading |
| `eye.svg` | Most unread; show spoilers |
| `eye-off.svg` | Mark as unread; hide spoilers |
| `star.svg` | Score |
| `clock.svg` | Recent |
| `alert.svg` | Beside one line that needs attention |
| `trash.svg` | Remove |
| `user.svg` | Account, username |
| `user-plus.svg` | Add a user |
| `sign-out.svg` | Sign out |
| `lock.svg` | Password |
| `key.svg` | Password and API key fields |
| `link.svg` | ManhuaScraper address |
| `plug.svg` | Test the connection |
| `sun.svg` | Light theme |
| `moon.svg` | Dark theme |
| `monitor.svg` | Follow the system theme |
