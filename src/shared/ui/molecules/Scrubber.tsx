/**
 * A progress bar you can drag (1.49.0): touch it anywhere and slide, the place under the finger shows above
 * it, and letting go jumps there. The bar is thin, what answers to the finger is 44 high. With a screen
 * reader it is a slider: swipe up or down for one step. The arrow keys move it on the web.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { PanResponder, Platform, View } from 'react-native';

import { useLanguageStamp } from '@/shared/i18n/stamp';
import { labelLeft, partOf, placeAt } from '@/shared/lib/scrub';
import { cn } from '@/shared/lib/utils';
import { Text } from '@/shared/ui/atoms/text';
import { DotRow } from '@/shared/ui/atoms/tone';

const LABEL_W = 132;

export function Scrubber({
  index,
  count,
  rtl = false,
  label,
  say,
  toneColor,
  labelClass = 'bg-foreground',
  labelTextClass = 'text-background',
  onSeek,
  testID,
}: {
  /** The place now, 0 to count - 1. */
  index: number;
  count: number;
  /** Reading starts on the right (manga). */
  rtl?: boolean;
  /** What the slider is, for a screen reader: "Page". */
  label: string;
  /** A place in words, over the finger and for a screen reader: "12 / 40". */
  say: (index: number) => string;
  toneColor: string;
  labelClass?: string;
  labelTextClass?: string;
  /** Let go at another place. */
  onSeek: (index: number) => void;
  testID?: string;
}) {
  useLanguageStamp(); // `say` writes in the language
  const [width, setWidth] = useState(0);
  const [held, setHeld] = useState<{ x: number; index: number } | null>(null);
  const live = useRef({ width, count, rtl, index, onSeek });
  // the handlers are made once: a drag must not lose them when the page behind it changes
  useLayoutEffect(() => {
    live.current = { width, count, rtl, index, onSeek };
  });
  const from = useRef(0);

  /* eslint-disable react-hooks/refs -- read when the finger moves, not while drawing */
  const [pan] = useState(() => {
    const at = (x: number) => ({
      x: Math.min(live.current.width, Math.max(0, x)),
      index: placeAt(x, live.current.width, live.current.count, live.current.rtl),
    });
    return PanResponder.create({
      onStartShouldSetPanResponder: () => live.current.count > 1,
      onMoveShouldSetPanResponder: () => live.current.count > 1,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        from.current = e.nativeEvent.locationX;
        setHeld(at(from.current));
      },
      onPanResponderMove: (_, g) => setHeld(at(from.current + g.dx)),
      onPanResponderRelease: (_, g) => {
        setHeld(null);
        const to = at(from.current + g.dx).index;
        if (to !== live.current.index) live.current.onSeek(to);
      },
      onPanResponderTerminate: () => setHeld(null),
    });
  });
  /* eslint-enable react-hooks/refs */

  const step = (by: number) => {
    const to = Math.min(count - 1, Math.max(0, index + by));
    if (to !== index) onSeek(to);
  };
  const shown = held?.index ?? index;
  const part = partOf(shown, count);
  const keys: object =
    Platform.OS === 'web'
      ? {
          tabIndex: 0 as const,
          onKeyDown: (e: { key: string; preventDefault: () => void; stopPropagation: () => void }) => {
            const by = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10, Home: -count, End: count }[
              e.key
            ];
            if (by === undefined) return;
            e.preventDefault();
            e.stopPropagation(); // the reader's own arrow keys turn pages
            step(by);
          },
          onKeyUp: (e: { stopPropagation: () => void }) => e.stopPropagation(), // an ebook turns its pages on key up
        }
      : {};
  return (
    <View
      testID={testID}
      role="slider"
      accessible
      accessibilityLabel={label}
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={shown + 1}
      aria-valuetext={say(shown)}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      className={cn('h-11 w-full justify-center', Platform.select({ web: 'cursor-pointer outline-none focus-visible:opacity-80' }))}
      style={Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none' } as object) : undefined}
      {...keys}
      {...pan.panHandlers}>
      <View pointerEvents="none" className={cn('relative w-full', held ? 'h-2' : 'h-1')}>
        <DotRow color={toneColor} cell={4} radius={0.7} />
        <View className={cn('h-full rounded-full bg-seal', rtl && 'self-end')} style={{ width: `${part * 100}%` }} />
      </View>
      <View
        pointerEvents="none"
        className={cn('absolute rounded-full bg-seal', held ? 'h-6 w-6' : 'h-3.5 w-3.5')}
        style={{ [rtl ? 'right' : 'left']: Math.max(0, part * width - (held ? 12 : 7)) }}
      />
      {held ? (
        <View pointerEvents="none" className="absolute bottom-11 items-center" style={{ left: labelLeft(held.x, width, LABEL_W), width: LABEL_W }}>
          <View className={cn('rounded-md px-3 py-1.5', labelClass)}>
            <Text variant="ui-strong" numberOfLines={1} className={labelTextClass} testID={testID ? `${testID}-label` : undefined}>
              {say(held.index)}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
