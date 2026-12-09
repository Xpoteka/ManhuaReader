/**
 * The Library's search field (1.15.0; before, the search was a page of its own). On phones it is a bar at
 * the bottom of the Library, where the tab bar is (the tab bar steps aside while it is out, see
 * lib/searchBar.ts), above the keyboard, with a round button that closes the search. On wide screens it is
 * a field in the Library's header that is always there. Either way the Library's own list is the result,
 * with its filters and its sort.
 */
import type { ComponentRef, Ref } from 'react';
import { type TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton } from './ui/button';
import { Input } from './ui/input';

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
  /** The round button: the search ends and the tab bar is back. */
  onClose: () => void;
  placeholder: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="search-bar"
      className="border-t-hairline border-border bg-background pt-2.5"
      style={{ paddingBottom: Math.max(insets.bottom, 12), paddingLeft: insets.left + 12, paddingRight: insets.right + 12 }}>
      <View className="flex-row items-center gap-2">
        <Input
          ref={ref}
          testID="library-search"
          icon="search"
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          containerClassName="min-w-0 flex-1"
          className="rounded-full bg-background"
          accessibilityLabel="Search the library"
        />
        <IconButton testID="search-close" icon="close" label="Close the search" variant="outline" className="rounded-full" onPress={onClose} />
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
        placeholder="Search the library"
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        className={value ? 'pr-11' : undefined}
        accessibilityLabel="Search the library"
        onKeyPress={(e) => {
          if (e.nativeEvent.key === 'Escape') onChangeText('');
        }}
      />
      {value ? (
        <View className="absolute right-0.5 top-0.5">
          <IconButton testID="search-clear" icon="close" label="Clear the search" iconSize={16} onPress={() => onChangeText('')} />
        </View>
      ) : null}
    </View>
  );
}
