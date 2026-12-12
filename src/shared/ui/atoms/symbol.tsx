import Svg, { Circle, Path } from 'react-native-svg';

import { SYMBOLS, type SymbolName, type SymbolPart } from './symbol-paths';

export type { SymbolName };

/** A Symbol: one of six marks that say how things are, drawn in one ink. `ground` fills its panels
 * (the colour beneath it). 56px in an Empty panel, 72px for a whole-screen error, 20px in a Balloon. */
export function MrSymbol({ name, size = 56, color, ground }: { name: SymbolName; size?: number; color: string; ground: string }) {
  const parts = SYMBOLS[name] as SymbolPart[];
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessibilityElementsHidden importantForAccessibility="no">
      {parts.map((p, i) => {
        const paint =
          p.cls === 'p'
            ? { fill: ground, stroke: color, strokeWidth: p.sw ?? 3, strokeLinejoin: 'round' as const }
            : p.cls === 'f'
              ? { fill: color }
              : p.cls === 's'
                ? { fill: 'none', stroke: color, strokeWidth: p.sw ?? 3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
                : { fill: color, stroke: color, strokeWidth: p.sw ?? 1.6, strokeLinejoin: 'round' as const };
        return p.el === 'path' ? <Path key={i} d={p.d} {...paint} /> : <Circle key={i} cx={p.cx} cy={p.cy} r={p.r} {...paint} />;
      })}
    </Svg>
  );
}
