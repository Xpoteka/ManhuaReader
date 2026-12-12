// Tailwind for ManhuaReader (NativeWind): the Ink & Seal design system (docs/design-system.md).
// Colours are CSS variables in src/global.css, mirrored for native-only spots in src/shared/lib/theme.ts.
const c = (name) => `hsl(var(--${name}))`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        border: c('border'),
        input: c('input'),
        ring: c('ring'),
        keyline: c('keyline'),
        background: c('background'),
        foreground: c('foreground'),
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
        stock: {
          sakura: c('stock-sakura'),
          tamago: c('stock-tamago'),
          wakaba: c('stock-wakaba'),
          sora: c('stock-sora'),
          foreground: c('on-stock'),
        },
        reader: { DEFAULT: c('reader'), chrome: c('reader-chrome'), foreground: c('reader-foreground'), muted: c('reader-muted') },
        scrim: c('scrim'),
        'app-shell': c('app-shell'),
      },
      borderRadius: { sm: '6px', md: '12px', lg: '16px', xl: '24px' },
      borderWidth: { hairline: '1px', rule: '1.5px', heavy: '3px' },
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
