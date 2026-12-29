/** A book on its way (1.46.0): its cover and title on the page's own colour, instead of a blank loading screen. */
import { View } from 'react-native';

import type { BookCard } from '../model/types';
import { names } from '../model/books';
import { Loader } from '@/shared/ui/atoms/loader';
import { Text } from '@/shared/ui/atoms/text';

import { BookCover } from './BookTile';

export function OpeningBook({ b, label, bg, fg }: { b: BookCard; label: string; bg: string; fg: string }) {
  return (
    <View testID="opening-book" className="flex-1 items-center justify-center gap-4 p-6" style={{ backgroundColor: bg }}>
      <BookCover b={b} style={{ width: 140 }} />
      <View className="items-center gap-1">
        <Text variant="heading" className="text-center" numberOfLines={2} style={{ color: fg }}>
          {b.title}
        </Text>
        {b.authors.length ? <Text style={{ color: fg, opacity: 0.7 }}>{names(b.authors)}</Text> : null}
      </View>
      <Loader label={label} />
    </View>
  );
}
