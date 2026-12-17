/**
 * The audiobook that is playing, at hand on every screen (1.6.0 on the tabs; everywhere since 1.16.0):
 * its cover, the chapter, play and pause, and a thin bar of how far in. A tap opens the player; the cross
 * stops and saves the place.
 *
 * MiniPlayer floats over the whole app (the root layout draws it once): above the tab bar on the tabs, at
 * the bottom edge on the other screens, above a reader's bottom bar while its bars show, and a card in the
 * bottom right corner on wide screens. Where it goes is decided in lib/playing.ts (miniPlayerPlace).
 * MiniPlayerCard is the card alone, for a screen that places it itself (the Library's search bar on a phone).
 */
import { router, useSegments } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNavMode } from '@/shared/lib/screen';
import { usePlayer } from '../hooks/player';
import { MINI_PLAYER_HEIGHT, miniPlayerPlace, usePlayingBook, useReaderBars } from '../hooks/playing';
import { useSearchBarOpen } from '@/domains/library/hooks/searchBar';
import { lift, useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { useTabBarHeight } from '@/domains/shell/components/AppNav';
import { IconButton } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { BookCover } from './BookTile';
import { t } from '@/shared/i18n/i18n';

export { MINI_PLAYER_HEIGHT };

export function MiniPlayerCard({ testID = 'mini-player' }: { testID?: string }) {
  const player = usePlayer();
  const c = useColors();
  const b = player.book;
  if (!b) return null;
  const chapter = player.chapter >= 0 ? b.chapters[player.chapter]?.title : null;
  const fraction = player.total ? Math.min(1, player.position / player.total) : 0;
  return (
    <Pressable
      testID={testID}
      onPress={() => router.push(`/book/listen/${b.id}`)}
      accessibilityLabel={t('Open the player, {title}', { title: b.title })}
      className="flex-row items-center gap-3 overflow-hidden rounded-xl border-rule border-keyline bg-popover px-2"
      style={[{ height: MINI_PLAYER_HEIGHT }, lift(c)]}>
      <BookCover b={b} small style={{ width: 44 }} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} variant="ui-strong">
          {b.title}
        </Text>
        <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
          {chapter ?? b.authors.join(', ')}
        </Text>
      </View>
      <Pressable
        testID="mini-toggle"
        onPress={player.toggle}
        accessibilityLabel={player.playing ? t('Pause') : t('Play')}
        className="h-11 w-11 items-center justify-center rounded-full bg-seal active:opacity-85">
        <Icon name={player.playing ? 'pause' : 'play'} size={22} className="text-seal-foreground" />
      </Pressable>
      <IconButton icon="close" label={t('Stop')} size="icon" onPress={player.close} testID="mini-close" />
      <View pointerEvents="none" className="absolute inset-x-0 bottom-0 h-[3px] bg-muted">
        <View className="h-full bg-seal" style={{ width: `${fraction * 100}%` }} />
      </View>
    </Pressable>
  );
}

export function MiniPlayer() {
  const book = usePlayingBook();
  const segments = useSegments();
  const mode = useNavMode();
  const insets = useSafeAreaInsets();
  const tabBarSpace = useTabBarHeight();
  const bars = useReaderBars();
  const searching = useSearchBarOpen();
  if (!book) return null;
  // in a corner beside the website's sidebar; across the bottom (above the tab bar in the apps) elsewhere
  const wide = mode === 'sidebar';
  const place = miniPlayerPlace({ segments, wide, tabBarSpace, insetBottom: insets.bottom, bars, searching });
  if (!place.shown) return null;
  return (
    <View
      pointerEvents="box-none"
      className={cn('absolute', wide ? 'right-4 w-[380px]' : 'inset-x-3')}
      style={{ bottom: place.bottom, marginLeft: wide ? 0 : insets.left, marginRight: insets.right }}>
      <MiniPlayerCard />
    </View>
  );
}
