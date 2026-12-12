# Adopting it in the app

What changes in `Xpoteka/ManhuaReader` to move from the current look to this one. Do it in this order: tokens, fonts, the two shared helpers, then components screen by screen. Token names that already exist keep their names, so most classes keep working and only change colour.

## 1. Tokens: src/global.css

Replace both blocks. Values are the same colours as in the token list, written the way the file already writes them (HSL without `hsl()`).

```css
@layer base {
  :root {
    --background: 48.0 38.5% 97.5%;
    --foreground: 20.0 6.1% 9.6%;
    --card: 0.0 0.0% 100.0%;
    --card-foreground: 20.0 6.1% 9.6%;
    --popover: 0.0 0.0% 100.0%;
    --popover-foreground: 20.0 6.1% 9.6%;
    --primary: 20.0 6.1% 9.6%;
    --primary-foreground: 48.0 38.5% 97.5%;
    --secondary: 46.7 22.0% 92.0%;
    --secondary-foreground: 20.0 6.1% 9.6%;
    --muted: 46.7 22.0% 92.0%;
    --muted-foreground: 36.9 7.1% 35.9%;
    --accent: 46.7 22.0% 92.0%;
    --accent-foreground: 20.0 6.1% 9.6%;
    --seal: 9.2 76.6% 46.9%;
    --seal-foreground: 0.0 0.0% 100.0%;
    --seal-ink: 9.4 82.0% 41.4%;
    --seal-wash: 16.0 78.9% 92.5%;
    --destructive: 349.8 76.2% 36.3%;
    --destructive-foreground: 0.0 0.0% 100.0%;
    --success: 148.4 55.1% 27.1%;
    --success-foreground: 0.0 0.0% 100.0%;
    --border: 42.9 17.5% 84.3%;
    --input: 40.0 6.0% 51.2%;
    --keyline: 20.0 6.1% 9.6%;
    --ring: 20.0 6.1% 9.6%;
    --tone: 44.0 12.6% 76.7%;
    --tone-strong: 40.0 6.4% 53.9%;
    --sidebar: 46.7 27.3% 93.5%;
    --sidebar-foreground: 24.0 6.2% 15.9%;
    --stock-sakura: 5.5 67.3% 90.4%;
    --stock-tamago: 48.8 77.3% 81.0%;
    --stock-wakaba: 101.5 36.1% 85.9%;
    --stock-sora: 201.3 47.7% 87.3%;
    --on-stock: 20.0 6.1% 9.6%;
    --reader: 0.0 0.0% 0.0%;
    --reader-chrome: 60.0 2.6% 7.6%;
    --reader-foreground: 42.0 31.3% 93.7%;
    --reader-muted: 40.0 7.5% 61.0%;
  }

  .dark:root {
    --background: 0.0 0.0% 0.0%;
    --foreground: 42.0 31.3% 93.7%;
    --card: 60.0 2.9% 6.9%;
    --card-foreground: 42.0 31.3% 93.7%;
    --popover: 60.0 4.0% 9.8%;
    --popover-foreground: 42.0 31.3% 93.7%;
    --primary: 42.0 31.3% 93.7%;
    --primary-foreground: 30.0 9.1% 4.3%;
    --secondary: 40.0 5.3% 11.2%;
    --secondary-foreground: 42.0 31.3% 93.7%;
    --muted: 40.0 5.3% 11.2%;
    --muted-foreground: 40.0 7.5% 61.0%;
    --accent: 40.0 5.3% 11.2%;
    --accent-foreground: 42.0 31.3% 93.7%;
    --seal: 9.2 76.6% 46.9%;
    --seal-foreground: 0.0 0.0% 100.0%;
    --seal-ink: 11.0 100.0% 68.0%;
    --seal-wash: 11.4 65.6% 12.5%;
    --destructive: 351.1 100.0% 76.1%;
    --destructive-foreground: 349.6 69.7% 6.5%;
    --success: 144.1 47.1% 65.9%;
    --success-foreground: 145.7 53.8% 5.1%;
    --border: 40.0 3.7% 15.9%;
    --input: 40.0 5.9% 39.6%;
    --keyline: 40.0 5.9% 39.6%;
    --ring: 42.0 31.3% 93.7%;
    --tone: 36.0 4.5% 21.8%;
    --tone-strong: 40.0 5.9% 39.6%;
    --sidebar: 60.0 4.8% 4.1%;
    --sidebar-foreground: 41.5 21.3% 88.0%;
    --stock-sakura: 356.2 27.6% 22.7%;
    --stock-tamago: 47.5 52.2% 18.0%;
    --stock-wakaba: 133.3 26.7% 19.8%;
    --stock-sora: 202.3 41.0% 20.6%;
    --on-stock: 42.0 31.3% 93.7%;
    --reader: 0.0 0.0% 0.0%;
    --reader-chrome: 60.0 2.6% 7.6%;
    --reader-foreground: 42.0 31.3% 93.7%;
    --reader-muted: 40.0 7.5% 61.0%;
  }
}
```

`--radius` goes away; radii are fixed steps now.

## 2. Tailwind: tailwind.config.js

```js
const { hairlineWidth } = require('nativewind/theme');
const c = (name) => `hsl(var(--${name}))`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        border: c('border'), input: c('input'), ring: c('ring'), keyline: c('keyline'),
        background: c('background'), foreground: c('foreground'),
        primary: { DEFAULT: c('primary'), foreground: c('primary-foreground') },
        secondary: { DEFAULT: c('secondary'), foreground: c('secondary-foreground') },
        muted: { DEFAULT: c('muted'), foreground: c('muted-foreground') },
        accent: { DEFAULT: c('accent'), foreground: c('accent-foreground') },
        destructive: { DEFAULT: c('destructive'), foreground: c('destructive-foreground') },
        success: { DEFAULT: c('success'), foreground: c('success-foreground') },
        popover: { DEFAULT: c('popover'), foreground: c('popover-foreground') },
        card: { DEFAULT: c('card'), foreground: c('card-foreground') },
        sidebar: { DEFAULT: c('sidebar'), foreground: c('sidebar-foreground') },
        seal: { DEFAULT: c('seal'), foreground: c('seal-foreground'), ink: c('seal-ink'), wash: c('seal-wash') },
        tone: { DEFAULT: c('tone'), strong: c('tone-strong') },
        stock: { sakura: c('stock-sakura'), tamago: c('stock-tamago'), wakaba: c('stock-wakaba'), sora: c('stock-sora'), foreground: c('on-stock') },
        reader: { DEFAULT: c('reader'), chrome: c('reader-chrome'), foreground: c('reader-foreground'), muted: c('reader-muted') },
      },
      borderRadius: { sm: '6px', md: '12px', lg: '16px', xl: '24px' },
      borderWidth: { hairline: hairlineWidth(), rule: '1.5px', heavy: '3px' },
      fontFamily: {
        display: ['MochiyPopOne-Regular'],
        sans: ['RoundedMplus1c-Medium'],
        body: ['RoundedMplus1c-Regular'],
        strong: ['RoundedMplus1c-Bold'],
        heading: ['RoundedMplus1c-ExtraBold'],
      },
    },
  },
  plugins: [],
};
```

- The ruled edge is `border-rule border-keyline` (the width is named `rule` so it does not collide with the colour `keyline`).
- Every corner is rounded, and the step follows the size of the thing: `rounded-sm` for labels, `rounded-md` for controls and covers, `rounded-lg` for panels, `rounded-t-xl` for the top of a sheet and `rounded-xl` for dialogs and Balloons, `rounded-full` for dots and pills. Stop using `rounded-2xl` and `rounded-3xl`.
- Each weight is its own family, because React Native does not pick a font file from `font-bold`. Use `font-sans` (medium, the default), `font-body`, `font-strong`, `font-heading` and `font-display`, and remove `font-medium`, `font-semibold`, `font-bold` and `font-extrabold` where these are set.

## 3. Fonts

Take the five files from `fonts/` in this system (`MochiyPopOne-Regular.ttf`, `RoundedMplus1c-Regular.ttf`, `RoundedMplus1c-Medium.ttf`, `RoundedMplus1c-Bold.ttf`, `RoundedMplus1c-ExtraBold.ttf`, about 370 KB together) into `assets/fonts/` and load them with `expo-font` under the family names used above, each file name without `.ttf`. Each file is named after its font's PostScript name, which is the name iOS knows an embedded font by, while Android goes by the file name, so one name works on both. Check the Expo SDK 58 font docs for the current way to do it (config plugin or `useFonts`), and keep the splash screen up until they are loaded. The files are Latin only; Chinese, Japanese and Korean titles fall back to the platform font. The full families (Mochiy Pop One, M PLUS Rounded 1c) are on Google Fonts if you want those scripts in the same faces, at several megabytes per weight.

Then make `src/shared/ui/atoms/text.tsx` the only place sizes are set:

| Variant | Classes |
| --- | --- |
| `display` (new) | `font-display text-[56px] leading-[80px]` |
| `title-xl` (new) | `font-display text-4xl leading-[52px]` |
| `title` (replaces `h1` and `h2`) | `font-display text-[28px] leading-10` |
| `heading` (replaces `h3`) | `font-heading text-xl leading-[26px]` |
| `subheading` (replaces `h4` and `large`) | `font-strong text-base leading-[22px]` |
| default, `body` (replaces `lead`) | `font-body text-base leading-[26px]` |
| `ui` (new; what most `text-sm` uses become) | `font-sans text-sm leading-5` |
| `ui-strong` (replaces `small`) | `font-strong text-sm leading-5` |
| `muted` | `font-sans text-sm leading-5 text-muted-foreground` |
| `caption` (new) | `font-sans text-xs leading-4` |
| `caption-strong` (replaces `label`) | `font-strong text-xs leading-4`, without `uppercase` or `tracking-wider` |
| `stamp` (new) | `font-heading text-[13px] leading-[18px]` |

The display variants keep the face's natural line height (1.43) on purpose. React Native on Android cuts off whatever rises above the line box, and this face's tall letters and accents rise far; do not tighten them. Numerals under 24px always take a `sans` variant: the display face's 9 reads as a q at small sizes.

## 4. src/shared/lib/theme.ts

Mirror the new values in `palette`: `bg`, `card`, `cardAlt` (`muted`), `border`, `text`, `muted`, `danger`, `success`, `overlay`; rename `accent` to `seal` and `accentText` to `sealText`; add `tone`, `keyline` and `ink` (`primary`). Spinners that took `c.accent` become the Loader and take the text colour.

## 5. Two helpers

**Icons.** The app stops importing `lucide-react-native`. Copy `icons.json` from the Icons group of this system to `src/shared/ui/atoms/icons.json` (one path per icon, on a 24 unit grid) and replace `src/shared/ui/atoms/icon.tsx` with the file below. It keeps the shape of the one it replaces, with the same `cssInterop` mapping, so `text-*` and `size-*` classes go on working.

```tsx
import { cssInterop } from 'nativewind';
import Svg, { Path, type SvgProps } from 'react-native-svg';

import { cn } from '@/lib/utils';

import paths from './icons.json';

export type IconName = keyof typeof paths;
type IconProps = SvgProps & { name: IconName; size?: number; className?: string };

function IconImpl({ name, size = 18, ...props }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...props}>
      <Path d={paths[name]} fill="currentColor" fillRule="evenodd" />
    </Svg>
  );
}

cssInterop(IconImpl, {
  className: { target: 'style', nativeStyleToProp: { height: 'size', width: 'size' } },
});

/** One of the app's own icons: `text-*` sets its colour, `size-*` its size. */
export function Icon({ className, ...props }: IconProps) {
  return <IconImpl className={cn('text-foreground', className)} {...props} />;
}
```

At every call site `<Icon as={Play} />` becomes `<Icon name="play" />`, and props typed `LucideIcon` (`ui/button.tsx`, `ui/input.tsx`, `ui/segmented.tsx`, `Sheet.tsx`, `states.tsx`, `AppNav.tsx`) become `IconName` and take the name as a string. Change one screen first and look at it on the web and on a phone before changing the rest. When nothing imports it any more, remove `lucide-react-native` from `package.json`.

| Lucide icon today | Becomes |
| --- | --- |
| `ArrowDownAZ` | `sort-az` |
| `ArrowDownWideNarrow` | `sort-down` |
| `ArrowLeft` | `back` |
| `ArrowLeftRight` | `swap` |
| `ArrowRight` | `play` on the EndCard's "Next" Button; `forward` anywhere else an arrow leads on |
| `ArrowUpNarrowWide` | `sort-up` |
| `BookHeart` | `library` |
| `BookOpenText` | `pages` |
| `Check` | `check` |
| `CheckCheck` | `check-all` |
| `CircleAlert` | `alert` |
| `CircleCheck` | `downloaded` |
| `Clock` | `clock` |
| `CloudOff` | `offline` |
| `Download` | `download` |
| `Ellipsis` | `more` |
| `EllipsisVertical` | `more-vertical` |
| `ExternalLink` | `external` |
| `Eye` | `eye` |
| `EyeOff` | `eye-off` |
| `HardDrive` | `drive` |
| `KeyRound` | `key` |
| `Link2` | `link` |
| `Lock` | `lock` |
| `LogOut` | `sign-out` |
| `Monitor` | `monitor` |
| `Moon` | `moon` |
| `Play` | `play` |
| `Plug` | `plug` |
| `RefreshCw` | `refresh` |
| `Rows3` | `rows` |
| `Search` | `search` |
| `Server` | `server` |
| `Settings` | `settings` |
| `SkipBack` | `skip-back` |
| `SkipForward` | `skip-forward` |
| `Sparkles` | `updates` |
| `Star` | `star` |
| `Sun` | `sun` |
| `Trash2` | `trash` |
| `User` | `user` |
| `UserPlus` | `user-plus` |
| `X` | `close` |
| `BookOpen` | The mark where it stands for the app (sign in, sidebar); the blank cover in `Cover.tsx` |
| `BookmarkPlus`, `BookmarkCheck` | The Seal, empty and stamped. Not icons any more |
| The icon passed to `Empty` and the one in `ErrorView` | A Symbol: see the Empty component |

**Tone.** A dot pattern with `react-native-svg`, which the app already has. It draws over whatever is beneath it inside a `relative overflow-hidden` parent.

```tsx
import { StyleSheet } from 'react-native';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';

const RADIUS = { 1: 0.7, 2: 1.1, 3: 1.6 } as const;

/** Screentone: two offset dots in a 6px cell make the 45 degree screen. */
export function Tone({ level = 1, color }: { level?: 1 | 2 | 3; color: string }) {
  const id = `tone-${level}`;
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Defs>
        <Pattern id={id} width={6} height={6} patternUnits="userSpaceOnUse">
          <Circle cx={1.5} cy={1.5} r={RADIUS[level]} fill={color} />
          <Circle cx={4.5} cy={4.5} r={RADIUS[level]} fill={color} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}
```

The fade under a banner is the same idea with the dots of `assets/Tones/tone-fade.svg`: an 8 by 64 cell whose dots grow downward, filled with the page colour, replacing `src/shared/ui/fade.tsx`.

## 6. app.json and assets/images

Replace the six files in `assets/images/` with the six in the AppIcons group here; the names are the same. In `app.json`, set `android.adaptiveIcon.backgroundColor` to `#d3381c` and every other `#0f1115` (`backgroundColor`, the splash `backgroundColor`, the web `themeColor` and `backgroundColor`) to `#000000`.

## 7. Components, file by file

| File | Change |
| --- | --- |
| `ui/button.tsx` | `default` becomes solid ink; add `read` (`bg-seal`) for actions that open a page; `outline` is `border-rule border-keyline`; `link` is underlined `text-foreground`; `rounded-md` at every size; `IconButton` is a rounded square. |
| `ui/badge.tsx` | Labels only, `rounded-sm`: `outline` (default), `wash`, `solid`, `success`, `destructive`, `onart`, `adult`. Counts move to the new Stamp. |
| `ui/misc.tsx` | Progress: a `bg-seal` bar with `rounded-full` ends on a dotted track. Skeleton: `bg-muted` with Tone, no pulse. Label: `font-strong text-xs`. |
| `ui/segmented.tsx` | Segmented: joined cells in a ruled `rounded-md` box, the chosen one `bg-primary`. FilterChip: `rounded-md`, `bg-primary` with the `check` icon when on. |
| `ui/input.tsx` | `rounded-md border-rule border-input bg-card`; on focus `border-ring` at twice the width. |
| `ui/card.tsx` | `rounded-lg border border-border bg-card p-5`, no shadow; add a `ruled` variant. |
| `ui/icon.tsx` | Rewritten for the app's own icons (section 5), with `icons.json` beside it. |
| new in `ui/` | `stamp.tsx`, `seal.tsx`, `obi.tsx`, `caption-box.tsx`, `balloon.tsx`, `symbol.tsx`, `loader.tsx`, `switch.tsx`, `tone.tsx`. |
| `SeriesCard.tsx` | SeriesTile: ruled `rounded-md` cover, Stamp for unread, Seal in place of the bookmark button, blank cover on a stock, the progress pill inside the bottom edge. ContinueCard: `rounded-lg`, no play disc. Add Bookmark. |
| `Cover.tsx` | `rounded-md border-rule border-keyline` (`rounded-sm` under 60px wide); the placeholder is the blank cover, not a book icon. |
| `states.tsx` | Empty and ErrorView: a `rounded-lg` stock panel with a Symbol. Loading: the Loader. |
| `AppNav.tsx` | Active item `bg-primary` (`rounded-md` row in the sidebar, `rounded-full` behind the icon on the bar); the mark and the avatar seal; the `library` and `updates` icons; sentence-case group labels. |
| `PageHeader.tsx` | Title in `title`. |
| `Sheet.tsx` | `rounded-t-xl`, top edge `border-foreground`, a `rounded-full` ink grip, `rounded-md` rows, Tone level 3 over the scrim. |
| `SeriesExtras.tsx` | People as 4:5 `rounded-md` panels; tags as outline Badges. |
| `app/series/[id].tsx` | SeriesHeader with the Obi; one line of facts in place of the three Stat boxes; CaptionBox per volume; ChapterRows without the card around them. |
| `app/read/[id].tsx` | `reader` tokens in place of zinc classes; the EndCard. |
| `app/(tabs)/updates.tsx` | The Issue; CaptionBox per day. |
| `app/(tabs)/index.tsx` | The Bookmark above the shelf. |
| `app/(tabs)/settings.tsx`, `AdminSettings.tsx` | The new Switch in place of the platform one. |

## 8. Copy

| Now | Becomes |
| --- | --- |
| "2 series · 3 unread chapters" | "2 series, 3 unread chapters" |
| "Chapter 2 · page 2" | "Chapter 2, page 2 of 4" |
| "All read · read again" | "All read. Read again" |
| "End of Chapter 2" | "To be continued", with "End of Chapter 2" as the small line above it |
| "You’re all caught up" | "You’re caught up" |
| "LIBRARY", "ACTIVITY" | "Library", "Activity" |
| "L→R", "R→L" | "Left to right", "Right to left" |
