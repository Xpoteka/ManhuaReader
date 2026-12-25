/** Screentone: the grey of Ink & Seal is dots, never a flat tint. */
import { useId } from 'react';
import { Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';

const RADIUS = { 1: 0.7, 2: 1.1, 3: 1.6 } as const;

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '');

/*
 * On the web the dots are a CSS background (1.11.0), not an SVG drawing: the same screen of dots, but a page
 * of covers, progress bars and chapter rows no longer builds hundreds of SVG patterns.
 */
const WEB = Platform.OS === 'web';
const dot = (x: string, y: string, r: number, color: string) => `radial-gradient(circle at ${x} ${y}, ${color} ${Math.max(0, r - 0.35)}px, transparent ${r + 0.15}px)`;
const webDots = (image: string, cell: number) => ({ backgroundImage: image, backgroundSize: `${cell}px ${cell}px` }) as unknown as ViewStyle;

/** Two offset dots in a 6px cell make the 45 degree screen. Draws over whatever is beneath it inside a
 * `relative overflow-hidden` parent. `cell` 4 with `radius` 0.8 is the thin track of a Progress bar. */
export function Tone({
  level = 1,
  color,
  style,
  cell = 6,
  radius,
}: {
  level?: 1 | 2 | 3;
  color: string;
  style?: ViewStyle;
  cell?: number;
  radius?: number;
}) {
  const id = `tone-${safeId(useId())}`;
  const r = radius ?? RADIUS[level];
  if (WEB) {
    const image = `${dot('25%', '25%', r, color)}, ${dot('75%', '75%', r, color)}`;
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip, webDots(image, cell), style]} />;
  }
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip, style]}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id={id} width={cell} height={cell} patternUnits="userSpaceOnUse">
            <Circle cx={cell / 4} cy={cell / 4} r={r} fill={color} />
            <Circle cx={(cell * 3) / 4} cy={(cell * 3) / 4} r={r} fill={color} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/** One row of dots across the middle: the dotted track of Progress and the leader of a chapter row. */
export function DotRow({ color, cell = 6, radius = 1, style }: { color: string; cell?: number; radius?: number; style?: ViewStyle }) {
  if (WEB) return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip, webDots(dot('50%', '50%', radius, color), cell), style]} />;
  // Native uses a single dotted border View instead of allocating an RNSVG offscreen pattern per row/bar.
  const stroke = Math.max(1, Math.round(radius * 2));
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip, styles.center, style]}>
      <View style={{ width: '100%', height: 0, borderTopWidth: stroke, borderStyle: 'dotted', borderColor: color }} />
    </View>
  );
}

// The dots of tone-fade.svg: an 8 by 64 cell whose dots grow downward.
const FADE_DOTS: [number, number, number][] = [
  [0, 2, 0.34],
  [8, 2, 0.34],
  [4, 6, 0.56],
  [0, 10, 0.81],
  [8, 10, 0.81],
  [4, 14, 1.07],
  [0, 18, 1.34],
  [8, 18, 1.34],
  [4, 22, 1.63],
  [0, 26, 1.92],
  [8, 26, 1.92],
  [4, 30, 2.22],
  [0, 34, 2.52],
  [8, 34, 2.52],
  [4, 38, 2.83],
  [0, 42, 3.15],
  [8, 42, 3.15],
  [4, 46, 3.46],
  [0, 50, 3.79],
  [8, 50, 3.79],
  [4, 54, 4.12],
  [0, 58, 4.45],
  [8, 58, 4.45],
  [4, 62, 4.78],
  [0, 66, 4.95],
  [8, 66, 4.95],
];

/** Tonefade: the bottom 64px of a banner dissolving into the page in dots of the page colour. */
export function ToneFade({ color, style }: { color: string; style?: ViewStyle }) {
  const id = `fade-${safeId(useId())}`;
  return (
    <View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, bottom: -1, height: 64 }, style]}>
      <Svg width="100%" height={64}>
        <Defs>
          <Pattern id={id} width={8} height={64} patternUnits="userSpaceOnUse">
            {FADE_DOTS.map(([cx, cy, r], i) => (
              <Circle key={i} cx={cx} cy={cy} r={r} fill={color} />
            ))}
          </Pattern>
        </Defs>
        <Rect width="100%" height={64} fill={`url(#${id})`} />
        <Rect y={63} width="100%" height={1} fill={color} />
      </Svg>
    </View>
  );
}

/**
 * Screentone that rises from the bottom of a panel (1.44.0): the 6px screen of Tone, its dots growing downward
 * from nothing. `height` is the panel's. Lies in a `relative overflow-hidden` parent, behind the words.
 */
export function ToneRise({ color, height }: { color: string; height: number }) {
  const id = `rise-${safeId(useId())}`;
  const from = height * 0.25;
  const rows = Math.max(0, Math.floor((height - from) / 3));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height={height}>
        <Defs>
          <Pattern id={id} width={6} height={height} patternUnits="userSpaceOnUse">
            {Array.from({ length: rows }, (_, i) => (
              <Circle key={i} cx={i % 2 ? 4.5 : 1.5} cy={from + i * 3 + 1.5} r={0.2 + (1.1 * (i + 1)) / rows} fill={color} />
            ))}
          </Pattern>
        </Defs>
        <Rect width="100%" height={height} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({ clip: { overflow: 'hidden' }, center: { justifyContent: 'center' } });
