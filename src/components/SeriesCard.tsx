import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import type { SeriesCard as Card } from '@/lib/api';
import { radius, useColors } from '@/lib/theme';

import { Cover } from './Cover';
import { Badge, T } from './ui';

export function SeriesTile({ s, width, subtitle }: { s: Card; width: number; subtitle?: string }) {
  const c = useColors();
  return (
    <View style={{ width }}>
      <Link href={`/series/${s.id}`} asChild>
      <Pressable testID={`series-${s.id}`} accessibilityLabel={s.title} style={{ width }}>
        <View>
          <Cover seriesId={s.id} />
          <View style={styles.badge}>
            <Badge count={s.unread} />
          </View>
          {s.adult ? (
            <View style={[styles.adult, { backgroundColor: c.danger }]}>
              <T size={11} bold style={{ color: '#fff' }}>18+</T>
            </View>
          ) : null}
        </View>
        <T numberOfLines={2} size={13} bold style={{ marginTop: 6 }}>
          {s.title}
        </T>
        {subtitle ? (
          <T numberOfLines={1} size={12} muted>
            {subtitle}
          </T>
        ) : null}
      </Pressable>
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { position: 'absolute', top: 6, right: 6 },
  adult: { position: 'absolute', top: 6, left: 6, borderRadius: radius.sm, paddingHorizontal: 5, paddingVertical: 1 },
});
