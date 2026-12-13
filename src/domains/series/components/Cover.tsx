/** A series cover from the server (or the offline copy). Without one, the blank cover: the title on a stock. */
import { memo } from 'react';
import { View, ViewStyle } from 'react-native';

import { offlineCover } from '@/domains/reader/services/offline';
import { useSession } from '@/shared/session/session';
import { sizedPath, sizesOf, type PictureSize } from '@/shared/lib/pictures';
import { stockFor, useColors, type Stock } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { Picture, useGone } from '@/shared/ui/molecules/Picture';
import { Text } from '@/shared/ui/atoms/text';
import { Tone } from '@/shared/ui/atoms/tone';

/** The cover to load: the offline copy, else `path` (a poster from the API), else the regular cover. */
export function useCoverUri(
  seriesId: number,
  poster?: string | null,
  preferredSize?: PictureSize | null,
): { uri: string | null; cacheKey: string | undefined } {
  const { client } = useSession();
  const local = offlineCover(seriesId);
  const rawPath = poster || `/api/series/${seriesId}/cover`;
  const size = preferredSize && sizesOf(rawPath).includes(preferredSize) ? preferredSize : null;
  const path = sizedPath(rawPath, size);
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
  width,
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
  /**
   * How wide the cover is shown, in points, when `style` doesn't say: a row loads the small copy of the
   * poster the server keeps, not the poster (1.13.0, Picture.tsx). Without either: the poster itself.
   */
  width?: number;
}) {
  const { client } = useSession();
  const local = offlineCover(seriesId);
  const path = poster || `/api/series/${seriesId}/cover`;
  // a picture that could not be loaded: another one (a poster found later) gets its own try
  const [gone, onGone] = useGone(path);
  const shown = (!!local || !!client) && !gone;
  const shownWidth = width ?? (typeof style?.width === 'number' ? style.width : undefined);
  return (
    <View
      className={cn('aspect-[2/3] overflow-hidden border-rule border-keyline bg-muted', small ? 'rounded-sm' : 'rounded-md', className)}
      style={style}>
      <BlankCover seriesId={seriesId} title={title} small={small} plain={shown} />
      {shown ? <Picture path={path} local={local} width={shownWidth} onGone={onGone} /> : null}
    </View>
  );
}, sameCoverProps);
