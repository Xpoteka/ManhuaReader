/** A series cover from the server (or the offline copy). Without one, the blank cover: the title on a stock. */
import { Image } from 'expo-image';
import { useState } from 'react';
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

/** The blank cover: a stock in screentone with the title in the display face. Fills its parent. */
export function BlankCover({ seriesId, title, small }: { seriesId: number; title?: string; small?: boolean }) {
  const c = useColors();
  const stock = stockFor(seriesId);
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

export function Cover({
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
      <BlankCover seriesId={seriesId} title={title} small={small} />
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
}
