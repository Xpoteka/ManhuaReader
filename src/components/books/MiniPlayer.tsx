/**
 * The audiobook that is playing, at hand on every tab (1.6.0): its cover, the chapter, play and pause, and
 * a thin bar of how far in. A tap opens the player; the cross stops and saves the place.
 */
import { router } from 'expo-router';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { lift, useColors } from '@/lib/theme';
import { usePlayer } from '@/lib/player';
import { WIDE_SCREEN } from '@/lib/layout';
import { cn } from '@/lib/utils';

import { useTabBarSpace } from '../AppNav';
import { IconButton } from '../ui/button';
import { Icon } from '../ui/icon';
import { Text } from '../ui/text';
import { BookCover } from './BookTile';

export const MINI_PLAYER_HEIGHT = 64;

export function MiniPlayer() {
  const player = usePlayer();
  const c = useColors();
  const { width } = useWindowDimensions();
  const barSpace = useTabBarSpace();
  const b = player.book;
  if (!b) return null;
  const wide = width >= WIDE_SCREEN;
  const chapter = player.chapter >= 0 ? b.chapters[player.chapter]?.title : null;
  const fraction = player.total ? Math.min(1, player.position / player.total) : 0;
  return (
    <View
      pointerEvents="box-none"
      className={cn('absolute', wide ? 'bottom-4 right-4 w-[380px]' : 'inset-x-3')}
      style={wide ? undefined : { bottom: barSpace + 4 }}
      testID="mini-player">
      <Pressable
        onPress={() => router.push(`/book/listen/${b.id}`)}
        accessibilityLabel={`Open the player, ${b.title}`}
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
          accessibilityLabel={player.playing ? 'Pause' : 'Play'}
          className="h-11 w-11 items-center justify-center rounded-full bg-seal active:opacity-85">
          <Icon name={player.playing ? 'pause' : 'play'} size={22} className="text-seal-foreground" />
        </Pressable>
        <IconButton icon="close" label="Stop" size="icon" onPress={player.close} testID="mini-close" />
        <View pointerEvents="none" className="absolute inset-x-0 bottom-0 h-[3px] bg-muted">
          <View className="h-full bg-seal" style={{ width: `${fraction * 100}%` }} />
        </View>
      </Pressable>
    </View>
  );
}
