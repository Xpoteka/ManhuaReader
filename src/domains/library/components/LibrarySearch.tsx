/**
 * The Library's search field (1.15.0; before, the search was a page of its own). On phones it is a bar at
 * the bottom of the Library, where the tab bar is, above the keyboard, with the mini player above the field
 * while an audiobook is loaded (1.16.0). In the apps the tab bar itself turns into it (1.42.0, BarShape.tsx):
 * the places draw together into a round button with the one the search came from, which goes back there, and
 * the search button flows out over the rest as the field, with the cross that ends the search inside it. It
 * floats: the list runs on under it, and shows through the glass. On wide screens it is
 * a field in the Library's header that is always there. Either way the Library's own list is the result,
 * with its filters and its sort.
 */
import { router } from 'expo-router';
import { type ComponentRef, type Ref, useEffect } from 'react';
import { Platform, TextInput, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNavMode } from '@/shared/lib/screen';
import { useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { MiniPlayerCard } from '@/domains/books/components/MiniPlayer';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { TabCorner, TabPlaces } from '@/domains/shell/components/AppNav';
import { BAR_HEIGHT, BAR_INSET, BarShape, FLOW } from '@/domains/shell/components/BarShape';
import { useSearchFrom } from '../hooks/searchBar';
import { IconButton } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { t } from '@/shared/i18n/i18n';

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
  const tabs = useNavMode() === 'bar';
  const from = useSearchFrom() ?? 'library';
  // 0: the tab bar as it was; 1: the field
  const grow = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    if (!still) grow.set(withSpring(1, FLOW));
  }, [grow, still]);
  const inside = useAnimatedStyle(() => ({ opacity: interpolate(grow.get(), [0.15, 0.6], [0, 1], Extrapolation.CLAMP) }));
  const back = () => {
    onClose();
    if (from !== 'library') router.navigate(from === 'index' ? '/' : from === 'calendar' ? '/calendar' : '/settings');
  };
  return (
    <View
      testID="search-bar"
      pointerEvents="box-none"
      className="absolute inset-x-0 bottom-0 items-center gap-2.5"
      style={{ paddingBottom: Math.max(insets.bottom, BAR_INSET), paddingLeft: insets.left + BAR_INSET, paddingRight: insets.right + BAR_INSET }}>
      {/* an audiobook that is playing: its mini player rides on the bar (the floating one steps aside, lib/playing.ts) */}
      <View pointerEvents="box-none" className="w-full max-w-[520px]">
        <MiniPlayerCard testID="mini-player-search" />
      </View>
      <BarShape grow={grow} searching places={tabs ? <TabPlaces lit={from} /> : undefined} corner={<TabCorner name={from} onPress={back} />}>
        <Animated.View style={[{ flex: 1, flexDirection: 'row', alignItems: 'center' }, inside]}>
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
      </BarShape>
    </View>
  );
}

/** Room to leave at the end of the list, so it can scroll out from under the bar. */
export function useSearchBarSpace(): number {
  const insets = useSafeAreaInsets();
  return BAR_HEIGHT + Math.max(insets.bottom, BAR_INSET) + 12 + useMiniPlayerSpace();
}

/** How far the bar sinks into the room it keeps for the home indicator once the keyboard is under it (KeyboardAvoidingView's offset). */
export function useSearchBarKeyboardOffset(): number {
  const insets = useSafeAreaInsets();
  return BAR_INSET - Math.max(insets.bottom, BAR_INSET);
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
