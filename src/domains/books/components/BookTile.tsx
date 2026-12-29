/** A book on a shelf (1.6.0): its cover (square for audiobooks), how far the reader is, the Seal for My library. */
import { Link } from 'expo-router';
import { memo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import type { BookCard } from '../model/types';
import { bookSubtitle, formatLabel, names, seriesLine } from '../model/books';
import { useSession } from '@/shared/session/session';
import { stockFor, useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { noteBook } from '@/domains/series/services/known';
import { sameCoverProps } from '@/domains/series/components/Cover';

import { Badge } from '@/shared/ui/atoms/badge';
import { Progress } from '@/shared/ui/atoms/misc';
import { ArrivingImage } from '@/shared/ui/molecules/Arriving';
import { FormatMark, formatName } from '@/shared/ui/molecules/FormatMark';
import { Obi } from '@/shared/ui/molecules/obi';
import { Seal } from '@/shared/ui/atoms/seal';
import { Text } from '@/shared/ui/atoms/text';
import { Tone } from '@/shared/ui/atoms/tone';
import { t } from '@/shared/i18n/i18n';

const STOCK_BG = { sakura: 'bg-stock-sakura', tamago: 'bg-stock-tamago', wakaba: 'bg-stock-wakaba', sora: 'bg-stock-sora' } as const;

const HOVER_LIFT = Platform.select({
  web: 'transition-transform duration-100 group-hover:-translate-x-[3px] group-hover:-translate-y-[3px] group-hover:shadow-[3px_3px_0_0_hsl(var(--keyline))] group-active:-translate-x-px group-active:-translate-y-px',
  default: '',
});

/** Audiobook covers are square, ebook covers 2:3; in a grid mixed with series (`even`), every tile is 2:3. */
export const coverRatio = (b: Pick<BookCard, 'kind'>, even?: boolean) => (b.kind === 'audiobook' && !even ? 1 : 2 / 3);

/** A book's cover from the server; without one, a stock with the title and author in the display face. */
export const BookCover = memo(function BookCover({
  b,
  style,
  className,
  small,
  even,
  mark = true,
}: {
  b: Pick<BookCard, 'id' | 'kind' | 'title' | 'authors' | 'cover'>;
  style?: ViewStyle;
  className?: string;
  small?: boolean;
  /** A 2:3 tile like a series' (1.8.0): an audiobook's square art sits at its foot, over its stock. */
  even?: boolean;
  /** Its format on the cover; a tile sets its own beside the 18+. */
  mark?: boolean;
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
        {/* the screentone only where it shows (1.11.0): not under a cover picture */}
        {!uri || failed || (even && b.kind === 'audiobook') ? <Tone color={c.text} radius={1.1} style={{ opacity: 0.16 }} /> : null}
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
        <ArrivingImage
              of={uri}
              source={{ uri, cacheKey: `${client?.server}${b.cover}` }}
              style={even && b.kind === 'audiobook' ? { position: 'absolute', left: 0, right: 0, bottom: 0, aspectRatio: 1 } : StyleSheet.absoluteFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              recyclingKey={uri}
              decodeFormat={Platform.OS === 'android' ? 'rgb' : undefined}
              onError={() => setFailed(true)}
            />
      ) : null}
      {mark && !small ? <FormatMark format={b.kind} className="absolute bottom-1.5 right-1.5" /> : null}
    </View>
  );
}, sameCoverProps);

export const BookTile = memo(function BookTile({
  b,
  width,
  subtitle,
  onToggleLibrary,
  pending,
  even,
}: {
  b: BookCard;
  width: number;
  /** The second line; how far the reader is (or the author) when missing. */
  subtitle?: string;
  onToggleLibrary?: (b: BookCard) => void;
  pending?: boolean;
  /** Among series (the mixed Library): 2:3 like theirs. */
  even?: boolean;
}) {
  const { client } = useSession();
  const p = b.progress;
  const fraction = p && !p.completed ? p.fraction : 0;
  return (
    <View style={{ width }} className="group">
      <Link href={`/book/${b.id}`} asChild>
        <Pressable testID={`book-${b.id}`} onPressIn={() => noteBook(client, b)} accessibilityLabel={`${b.title}, ${formatName(b.kind)}`} style={{ width }} className="gap-2">
          <View className={cn('rounded-md', HOVER_LIFT)}>
            <BookCover b={b} even={even} mark={false} />
            <View className="absolute left-1.5 top-1.5 flex-row items-center gap-1">
              {b.adult ? <Badge variant="adult" label="18+" /> : null}
              <FormatMark format={b.kind} />
            </View>
            {fraction > 0 ? <Progress variant="onart" value={fraction} /> : null}
          </View>
          <View className="gap-0.5">
            <Text numberOfLines={2} className="font-strong text-sm leading-[18px]">
              {b.title}
            </Text>
            <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
              {subtitle ?? bookSubtitle(b)}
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
            label={b.in_library ? t('Remove {title} from my library', { title: b.title }) : t('Add {title} to my library', { title: b.title })}
          />
        </View>
      ) : null}
    </View>
  );
});

/** Where a book opens to go on: the reader or the player. */
export const openHref = (b: Pick<BookCard, 'id' | 'kind'>) => (b.kind === 'audiobook' ? (`/book/listen/${b.id}` as const) : (`/book/read/${b.id}` as const));

/**
 * A book being read or listened to, the size of a ContinueCard (1.8.0): its cover opens the book's page, the
 * rest goes on reading or listening.
 */
export function BookContinueCard({ b, coverWidth = 56, style }: { b: BookCard; coverWidth?: number; style?: ViewStyle }) {
  const fraction = b.progress && !b.progress.completed ? b.progress.fraction : 0;
  const listen = b.kind === 'audiobook';
  return (
    <View testID={`continue-book-${b.id}`} style={style} className="flex-row items-center gap-3 rounded-lg border-rule border-keyline bg-card p-2.5">
      <Link href={`/book/${b.id}`} asChild>
        <Pressable testID={`continue-book-${b.id}-book`} accessibilityLabel={t('Open {title}', { title: b.title })} className={cn('rounded-sm', HOVER_LIFT)}>
          <BookCover b={b} style={{ width: listen ? coverWidth * 1.2 : coverWidth }} small />
        </Pressable>
      </Link>
      <Link href={openHref(b)} asChild>
        <Pressable
          testID={`continue-book-${b.id}-open`}
          accessibilityLabel={listen ? t('Go on listening to {title}', { title: b.title }) : t('Go on reading {title}', { title: b.title })}
          className={cn('min-w-0 flex-1 justify-between gap-2 self-stretch rounded-md py-0.5', Platform.select({ web: 'hover:opacity-80' }))}>
          <View className="gap-0.5">
            <Text numberOfLines={1} variant="ui-strong">
              {b.title}
            </Text>
            <Text numberOfLines={2} variant="caption" className="text-muted-foreground">
              {`${formatLabel(b)}, `}
              <Text variant="caption-strong" className="text-seal-ink">
                {bookSubtitle(b)}
              </Text>
            </Text>
          </View>
          <Progress variant="thin" value={fraction} />
        </Pressable>
      </Link>
    </View>
  );
}

/**
 * The Bookmark for a book (1.8.0): the cover standing on its stock in screentone, the title in the display
 * face, and the Obi that goes on reading or listening. The panel opens the book's page.
 */
export function BookBookmark({ b, testID }: { b: BookCard; testID?: string }) {
  const c = useColors();
  const listen = b.kind === 'audiobook';
  const line = seriesLine(b);
  return (
    <View testID={testID} className="overflow-hidden rounded-lg border-rule border-keyline bg-card">
      <Link href={`/book/${b.id}`} asChild>
        <Pressable
          testID={testID ? `${testID}-book` : undefined}
          accessibilityLabel={t('Open {title}', { title: b.title })}
          className={cn('aspect-video flex-row items-center gap-4 overflow-hidden px-4', STOCK_BG[stockFor(`book${b.id}`)])}>
          <Tone color={c.text} radius={1.1} style={{ opacity: 0.12 }} />
          <View className="h-[80%] justify-center">
            <BookCover b={b} style={{ height: '100%' }} />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text numberOfLines={3} className="font-display text-lg leading-[26px] text-stock-foreground">
              {b.title}
            </Text>
            {b.authors.length ? (
              <Text numberOfLines={1} variant="caption-strong" className="text-stock-foreground">
                {names(b.authors)}
              </Text>
            ) : null}
            {line ? (
              <Text numberOfLines={1} variant="caption" className="text-stock-foreground">
                {line}
              </Text>
            ) : null}
          </View>
        </Pressable>
      </Link>
      <Link href={openHref(b)} asChild>
        <Obi
          testID={testID ? `${testID}-read` : undefined}
          icon={listen ? 'headphones' : undefined}
          label={listen ? t('Continue listening') : t('Continue reading')}
          meta={bookSubtitle(b)}
          flush
        />
      </Link>
    </View>
  );
}
