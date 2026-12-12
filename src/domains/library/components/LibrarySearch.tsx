/**
 * The Library's search field (1.15.0; before, the search was a page of its own). On phones it is a bar at
 * the bottom of the Library, where the tab bar is (the tab bar fades away while it is out, see
 * lib/searchBar.ts), above the keyboard, with the mini player above the field while an audiobook is loaded
 * (1.16.0). Since 1.21.0 it is the tab bar's own see-through capsule, grown out of the round search button
 * over the place of the tab bar, with the cross that ends the search inside it. On wide screens it is
 * a field in the Library's header that is always there. Either way the Library's own list is the result,
 * with its filters and its sort.
 */
import { type ComponentRef, type Ref, useEffect, useState } from 'react';
import { Platform, TextInput, View } from 'react-native';
import Animated, { Easing, Extrapolation, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { MiniPlayerCard } from '@/domains/books/components/MiniPlayer';
import { BAR_HEIGHT, BAR_INSET } from '@/domains/shell/components/AppNav';
import { IconButton } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { t } from '@/shared/i18n/i18n';

/** The search button's lens, the same size as in the tab bar. */
const LENS = 21;
/** How long the capsule takes to grow out of the search button. */
const GROW_MS = 280;

/** The field itself, for whoever puts the cursor in it. */
export type SearchInput = ComponentRef<typeof TextInput>;
type FieldRef = Ref<SearchInput>;

/** Phones: the bar in the tab bar's place. */
export function SearchBar({
  ref,
  value,
  onChangeText,
  onClose,
  placeholder,
}: {
  ref?: FieldRef;
  value: string;
  onChangeText: (text: string) => void;
  /** The cross: the search ends and the tab bar is back. */
  onClose: () => void;
  placeholder: string;
}) {
  const insets = useSafeAreaInsets();
  const c = useColors();
  const still = useReducedMotion();
  const [full, setFull] = useState(0);
  // 0: the round search button of the tab bar; 1: the whole width of the bar
  const grow = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    if (!still) grow.set(withTiming(1, { duration: GROW_MS, easing: Easing.out(Easing.cubic) }));
  }, [grow, still]);
  const capsule = useAnimatedStyle(() => ({ width: interpolate(grow.get(), [0, 1], [BAR_HEIGHT, Math.max(full, BAR_HEIGHT)]) }));
  const inside = useAnimatedStyle(() => ({ opacity: interpolate(grow.get(), [0.45, 1], [0, 1], Extrapolation.CLAMP) }));
  return (
    <View
      testID="search-bar"
      className="items-center gap-2.5 pt-2"
      style={{ paddingBottom: Math.max(insets.bottom, BAR_INSET), paddingLeft: insets.left + BAR_INSET, paddingRight: insets.right + BAR_INSET }}>
      {/* an audiobook that is playing: its mini player rides on the bar (the floating one steps aside, lib/playing.ts) */}
      <View className="w-full max-w-[520px]">
        <MiniPlayerCard testID="mini-player-search" />
      </View>
      {/* the capsule grows out of the round search button, from the right, over the place of the tab bar (1.21.0) */}
      <View className="w-full max-w-[520px] flex-row justify-end" onLayout={(e) => setFull(Math.round(e.nativeEvent.layout.width))}>
        <Animated.View style={[{ height: BAR_HEIGHT }, capsule]}>
          <View
            className={cn(
              'flex-1 flex-row items-center rounded-full border-hairline border-border bg-background/90',
              Platform.select({ web: 'backdrop-blur-md' }),
            )}>
            {/* where the search button's lens was, so it stays put while the capsule grows */}
            <View pointerEvents="none" className="absolute" style={{ left: (BAR_HEIGHT - LENS) / 2 - 1 }}>
              <Icon name="search" size={LENS} className="text-foreground" />
            </View>
            <Animated.View style={[{ flex: 1, flexDirection: 'row', alignItems: 'center', height: '100%' }, inside]}>
              <TextInput
                ref={ref}
                testID="library-search"
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={c.muted}
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
                accessibilityLabel={t('Search the library')}
                className={cn('h-full min-w-0 flex-1 font-sans text-base text-foreground', Platform.select({ web: 'outline-none' }))}
                style={{ paddingLeft: BAR_HEIGHT - 6 }}
              />
              <IconButton testID="search-close" icon="close" label={t('Close the search')} className="mr-1.5 rounded-full" onPress={onClose} />
            </Animated.View>
          </View>
        </Animated.View>
      </View>
    </View>
  );
}

/** Wide screens: the field in the Library's header. A cross (or Escape) empties it. */
export function SearchField({ ref, value, onChangeText, width }: { ref?: FieldRef; value: string; onChangeText: (text: string) => void; width: number }) {
  return (
    <View style={{ width }}>
      <Input
        ref={ref}
        testID="library-search"
        icon="search"
        value={value}
        onChangeText={onChangeText}
        placeholder={t('Search the library')}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        className={value ? 'pr-11' : undefined}
        accessibilityLabel={t('Search the library')}
        onKeyPress={(e) => {
          if (e.nativeEvent.key === 'Escape') onChangeText('');
        }}
      />
      {value ? (
        <View className="absolute right-0.5 top-0.5">
          <IconButton testID="search-clear" icon="close" label={t('Clear the search')} iconSize={16} onPress={() => onChangeText('')} />
        </View>
      ) : null}
    </View>
  );
}
