/** A series cover from the server (or the offline copy). Without one, the blank cover: the title on a stock. */
import { Image } from 'expo-image';
import { memo, useState } from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';

import { offlineCover } from '@/lib/offline';
import { useSession } from '@/lib/session';
import { stockFor, useColors, type Stock } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { Text } from './ui/text';
import { Tone } from './ui/tone';

/** The cover to load: the offline copy, else `path` (a poster from the API), else the regular cover. */
export function useCoverUri(seriesId: number, poster?: string | null): { uri: string | null; cacheKey: string | undefined } {
  const { client } = useSession();
  const local = offlineCover(seriesId);
  const path = poster || `/api/series/${seriesId}/cover`;
  return { uri: local ?? (client ? client.imageUrl(path) : null), cacheKey: local ?? `${client?.server}${path}` };
}

const STOCK_BG: Record<Stock, string> = {
  sakura: 'bg-stock-sakura',
  tamago: 'bg-stock-tamago',
  wakaba: 'bg-stock-wakaba',
  sora: 'bg-stock-sora',
};

/**
 * The blank cover: a stock in screentone with the title in the display face. Fills its parent. `plain`: the
 * stock alone, under a picture that is loading (the screentone is a drawing of its own, and a list of covers
 * drew hundreds of them that nobody saw; 1.11.0).
 */
export function BlankCover({ seriesId, title, small, plain }: { seriesId: number; title?: string; small?: boolean; plain?: boolean }) {
  const stock = stockFor(seriesId);
  if (plain) return <View className={cn('absolute inset-0', STOCK_BG[stock])} />;
  return <ToneCover stock={stock} title={title} small={small} />;
}

function ToneCover({ stock, title, small }: { stock: Stock; title?: string; small?: boolean }) {
  const c = useColors();
  return (
    <View className={cn('absolute inset-0 justify-end overflow-hidden p-2.5', STOCK_BG[stock])}>
      <Tone color={c.text} radius={1.1} style={{ opacity: 0.16 }} />
      {title && !small ? (
        <Text numberOfLines={4} className="font-display text-base leading-[22px] text-stock-foreground">
          {title}
        </Text>
      ) : null}
    </View>
  );
}

/** Props equal, a `style` given inline included (`{{ width: 40 }}` is a new object each time). */
export function sameCoverProps<P extends { style?: ViewStyle }>(a: P, b: P): boolean {
  const ka = Object.keys(a) as (keyof P)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => (k === 'style' ? shallowSame(a.style, b.style) : Object.is(a[k], b[k])));
}

export function shallowSame(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export const Cover = memo(function Cover({
  seriesId,
  poster,
  title,
  style,
  className,
  small,
}: {
  seriesId: number;
  /** A sharper poster from the API, used when there is one. */
  poster?: string | null;
  /** Shown on the blank cover when there is no image. */
  title?: string;
  style?: ViewStyle;
  className?: string;
  /** Under 60px wide: smaller corners and no title on the blank cover. */
  small?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const { uri, cacheKey } = useCoverUri(seriesId, poster);
  return (
    <View
      className={cn('aspect-[2/3] overflow-hidden border-rule border-keyline bg-muted', small ? 'rounded-sm' : 'rounded-md', className)}
      style={style}>
      <BlankCover seriesId={seriesId} title={title} small={small} plain={!!uri && !failed} />
      {uri && !failed ? (
        <Image
          source={{ uri, cacheKey }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : null}
    </View>
  );
}, sameCoverProps);
