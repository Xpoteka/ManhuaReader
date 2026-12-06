# SeriesHeader

The top of a series screen: the banner dissolving into the page as tone, the cover, the Obi across both, then the title.

## When to use

- Banner 132px high (220px on wide screens) with `mr-tonefade` along its bottom. Back (`back`) and the actions menu (`more-vertical`) are outline icon Buttons on it.
- The cover (112px wide, 176px on wide screens) overlaps the banner; Badges for type, status, dates and score sit beside it.
- The Obi crosses the bottom 44px of the cover and runs off both edges of the screen, so it has no corners here.
- Below it: the title in `title` (`title-xl` on wide screens), then the alternative title and the authors in `ui` and `muted-foreground`.

## You supply

The series detail `s`; the Obi's label follows the same rules as today's button ("Continue", "Start reading", "Read").

## Avoid

Stat boxes. A smooth gradient or a blur under the banner. The title over the artwork.
