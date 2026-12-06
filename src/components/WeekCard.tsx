/** The Issue: this week as an issue number on a stock. With `days`, the reading week, one Stamp per day. */
import { View } from 'react-native';

import { isoWeek, todayIndex, WEEKDAYS } from '@/lib/home';
import { useColors, type Stock } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { Stamp } from './ui/stamp';
import { Text } from './ui/text';
import { Tone } from './ui/tone';

const STOCK_BG: Record<Stock, string> = {
  sakura: 'bg-stock-sakura',
  tamago: 'bg-stock-tamago',
  wakaba: 'bg-stock-wakaba',
  sora: 'bg-stock-sora',
};
const STOCK_BORDER: Record<Stock, string> = {
  sakura: 'border-stock-sakura',
  tamago: 'border-stock-tamago',
  wakaba: 'border-stock-wakaba',
  sora: 'border-stock-sora',
};

/** The stock of an issue turns with the week, so each week looks a little different. */
export function weekStock(now = new Date()): Stock {
  return (['wakaba', 'sora', 'tamago', 'sakura'] as Stock[])[isoWeek(now) % 4];
}

export function Issue({
  title,
  sub,
  stock,
  days,
  wide,
  now = new Date(),
  testID,
}: {
  title: string;
  sub?: string;
  stock?: Stock;
  /** Chapters read per day, Monday first. */
  days?: number[];
  wide?: boolean;
  now?: Date;
  testID?: string;
}) {
  const c = useColors();
  const st = stock ?? weekStock(now);
  const today = todayIndex(now);
  const slots = days ? (
    <View className={cn('flex-row', wide ? 'gap-3' : 'justify-between')} accessibilityLabel={days.map((n, i) => `${WEEKDAYS[i]} ${n}`).join(', ')}>
      {days.map((n, i) => (
        <View key={i} className="w-[30px] items-center gap-1">
          <View className="h-[26px] items-center justify-center">
            {n > 0 ? (
              <Stamp count={n} className={STOCK_BORDER[st]} label={`${n} on ${WEEKDAYS[i]}`} />
            ) : (
              <View className="h-[22px] w-[22px] rounded-full border-rule border-dashed border-stock-foreground opacity-60" />
            )}
          </View>
          <Text
            variant={i === today ? 'caption-strong' : 'caption'}
            className={cn('text-[11px] text-stock-foreground', i === today && 'underline')}
            style={i === today ? { textDecorationLine: 'underline' } : undefined}>
            {WEEKDAYS[i]}
          </Text>
        </View>
      ))}
    </View>
  ) : null;
  return (
    <View
      testID={testID}
      className={cn('overflow-hidden rounded-lg border-rule border-keyline px-4 py-3', STOCK_BG[st], wide ? 'flex-row items-center gap-4' : 'gap-3')}>
      <Tone level={1} color={c.text} style={{ opacity: 0.08 }} />
      <View className={cn('flex-row items-center gap-4', wide && 'flex-1')}>
        <Text className="font-display text-[56px] leading-[64px] text-stock-foreground" accessibilityLabel={`Week ${isoWeek(now)}`}>
          {isoWeek(now)}
        </Text>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="subheading" className="text-stock-foreground">
            {title}
          </Text>
          {sub ? (
            <Text variant="caption" className="text-stock-foreground">
              {sub}
            </Text>
          ) : null}
        </View>
      </View>
      {slots}
    </View>
  );
}
