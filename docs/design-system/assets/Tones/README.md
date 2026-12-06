# Tones

Reference swatches of the screentone. In the interface the dots are drawn, not loaded: CSS on the web (`mr-tone-1` to `mr-tone-3`, `mr-tonefade`) and an SVG pattern in the app (see Adopting it in the app).

- `tone-1.svg`, `tone-2.svg`, `tone-3.svg`: two offset dots in a 6px cell, radius 0.7, 1.1 and 1.6px: hover and skeletons, tracks and blank covers, the scrim. Drawn here in ink (#1a1817); in use they take `tone`, or the text colour at about a quarter strength over a filled control.
- `tone-fade.svg`: the fade under a banner. An 8 by 64px cell whose dots grow until they close; repeat it sideways along the bottom edge of the artwork and fill it with the colour of the page beneath.
