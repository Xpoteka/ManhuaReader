/** A book on a shelf (1.6.0): its cover (square for audiobooks), how far the reader is, the Seal for My library. */
import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import type { BookCard } from '@/lib/api';
import { bookSubtitle, names } from '@/lib/books';
import { useSession } from '@/lib/session';
import { stockFor, useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { Progress } from '../ui/misc';
import { Seal } from '../ui/seal';
import { Text } from '../ui/text';
import { Tone } from '../ui/tone';

const STOCK_BG = { sakura: 'bg-stock-sakura', tamago: 'bg-stock-tamago', wakaba: 'bg-stock-wakaba', sora: 'bg-stock-sora' } as const;

const HOVER_LIFT = Platform.select({
  web: 'transition-transform duration-100 group-hover:-translate-x-[3px] group-hover:-translate-y-[3px] group-hover:shadow-[3px_3px_0_0_hsl(var(--keyline))] group-active:-translate-x-px group-active:-translate-y-px',
  default: '',
});

/** Audiobook covers are square, ebook covers 2:3; in a grid mixed with series (`even`), every tile is 2:3. */
export const coverRatio = (b: Pick<BookCard, 'kind'>, even?: boolean) => (b.kind === 'audiobook' && !even ? 1 : 2 / 3);

/** A book's cover from the server; without one, a stock with the title and author in the display face. */
export function BookCover({
  b,
  style,
  className,
  small,
  even,
}: {
  b: Pick<BookCard, 'id' | 'kind' | 'title' | 'authors' | 'cover'>;
  style?: ViewStyle;
  className?: string;
  small?: boolean;
  /** A 2:3 tile like a series' (1.8.0): an audiobook's square art sits at its foot, over its stock. */
  even?: boolean;
}) {
  const { client } = useSession();
  const c = useColors();
  const [failed, setFailed] = useState(false);
  const uri = b.cover && client ? client.imageUrl(b.cover) : null;
  return (
    <View
      className={cn('overflow-hidden border-rule border-keyline bg-muted', small ? 'rounded-sm' : 'rounded-md', className)}
      style={[{ aspectRatio: coverRatio(b, even) }, style]}>
      <View className={cn('absolute inset-0 justify-between overflow-hidden p-2.5', STOCK_BG[stockFor(`book${b.id}`)])}>
        <Tone color={c.text} radius={1.1} style={{ opacity: 0.16 }} />
        {!small ? (
          <>
            <Text
              numberOfLines={even && b.kind === 'audiobook' && uri && !failed ? 2 : 4}
              className="font-display text-base leading-[22px] text-stock-foreground">
              {b.title}
            </Text>
            <Text numberOfLines={2} variant="caption" className="text-stock-foreground">
              {names(b.authors)}
            </Text>
          </>
        ) : null}
      </View>
      {uri && !failed ? (
        <Image
          source={{ uri, cacheKey: `${client?.server}${b.cover}` }}
          style={even && b.kind === 'audiobook' ? { position: 'absolute', left: 0, right: 0, bottom: 0, aspectRatio: 1 } : StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
        />
      ) : null}
      {b.kind === 'audiobook' && !small ? (
        <View className="absolute bottom-1.5 right-1.5 rounded-full bg-black/70 p-1">
          <Icon name="headphones" size={14} className="text-white" />
        </View>
      ) : null}
    </View>
  );
}

export function BookTile({
  b,
  width,
  onToggleLibrary,
  pending,
  even,
}: {
  b: BookCard;
  width: number;
  onToggleLibrary?: (b: BookCard) => void;
  pending?: boolean;
  /** Among series (the mixed Library): 2:3 like theirs. */
  even?: boolean;
}) {
  const p = b.progress;
  const fraction = p && !p.completed ? p.fraction : 0;
  return (
    <View style={{ width }} className="group">
      <Link href={`/book/${b.id}`} asChild>
        <Pressable testID={`book-${b.id}`} accessibilityLabel={b.title} style={{ width }} className="gap-2">
          <View className={cn('rounded-md', HOVER_LIFT)}>
            <BookCover b={b} even={even} />
            {b.adult ? <Badge variant="adult" label="18+" className="absolute left-1.5 top-1.5" /> : null}
            {fraction > 0 ? <Progress variant="onart" value={fraction} /> : null}
          </View>
          <View className="gap-0.5">
            <Text numberOfLines={2} className="font-strong text-sm leading-[18px]">
              {b.title}
            </Text>
            <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
              {bookSubtitle(b)}
            </Text>
          </View>
        </Pressable>
      </Link>
      {onToggleLibrary ? (
        <View className="absolute right-1.5" style={{ top: width / coverRatio(b, even) - 40 }}>
          <Seal
            testID={`toggle-book-${b.id}`}
            inLibrary={b.in_library}
            pending={pending}
            hoverOnly
            onToggle={() => onToggleLibrary(b)}
            label={b.in_library ? `Remove ${b.title} from my library` : `Add ${b.title} to my library`}
          />
        </View>
      ) : null}
    </View>
  );
}
