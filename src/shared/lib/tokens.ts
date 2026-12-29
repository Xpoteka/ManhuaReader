/** The colour tokens of global.css from a palette (theme.ts), for a part of the screen with colours of its own (1.51.0). */

/** "#fbfaf6" as the "48.0 38.5% 97.5%" the tokens hold. */
export function hsl(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return `0.0 0.0% ${(l * 100).toFixed(1)}%`;
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return `${h.toFixed(1)} ${(s * 100).toFixed(1)}% ${(l * 100).toFixed(1)}%`;
}

type Inks = Record<
  'bg' | 'card' | 'cardAlt' | 'popover' | 'border' | 'text' | 'muted' | 'ink' | 'inkText' | 'seal' | 'sealText' | 'sealInk' | 'sealWash' | 'keyline' | 'tone' | 'toneStrong',
  string
>;

export function tokensOf(c: Inks): Record<`--${string}`, string> {
  const t = {
    background: c.bg,
    foreground: c.text,
    card: c.card,
    'card-foreground': c.text,
    popover: c.popover,
    'popover-foreground': c.text,
    primary: c.ink,
    'primary-foreground': c.inkText,
    secondary: c.cardAlt,
    'secondary-foreground': c.text,
    muted: c.cardAlt,
    'muted-foreground': c.muted,
    accent: c.cardAlt,
    'accent-foreground': c.text,
    seal: c.seal,
    'seal-foreground': c.sealText,
    'seal-ink': c.sealInk,
    'seal-wash': c.sealWash,
    border: c.border,
    input: c.toneStrong,
    keyline: c.keyline,
    ring: c.text,
    tone: c.tone,
    'tone-strong': c.toneStrong,
  };
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [`--${k}`, hsl(v)]));
}
