import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import type { ChapterDetail } from '../model/types';
import { isNightOwl } from '../model/nightOwl';
import type { SeriesDetail } from '@/domains/series/model/types';
import { SealMark } from '@/shared/ui/atoms/seal';
import { Button } from '@/shared/ui/molecules/button';
import { Text } from '@/shared/ui/atoms/text';
import { cn } from '@/shared/lib/utils';
import { t } from '@/shared/i18n/i18n';

/** Where this chapter stands in its series, for the end card. `finished`: chapters read to the end in this reader. */
function standing(series: SeriesDetail | null, chapterId: number, finished: ReadonlySet<number>) {
  if (!series) return null;
  const list = series.chapter_list;
  const at = list.findIndex((c) => c.id === chapterId);
  if (at < 0) return null;
  const done = (c: { id: number; progress: { completed: boolean } | null }, i: number) => i === at || finished.has(c.id) || !!c.progress?.completed;
  const read = list.filter(done).length;
  const from = Math.max(0, Math.min(at - 5, list.length - 10));
  const dots = list.slice(from, from + 10).map((c, i) => done(c, from + i));
  return { read, total: list.length, title: series.title, dots };
}

/**
 * The EndCard: after the last page. The chapter is stamped read, its place in the series as dots, then
 * "To be continued" and the next chapter, or "You're caught up".
 * The next chapter follows right after the card: scrolling or turning on simply goes on.
 */
export function EndCard({
  chapter,
  series,
  finished,
  mode,
  onNext,
  onClose,
  bottom,
}: {
  chapter: ChapterDetail;
  series: SeriesDetail | null;
  finished: ReadonlySet<number>;
  mode: 'vertical' | 'paged';
  onNext: () => void;
  onClose: () => void;
  bottom: number;
}) {
  const st = standing(series, chapter.id, finished);
  const caughtUp = !chapter.next;
  // the clock when the card first came, so it doesn't change while it is read
  const [owl] = useState(() => isNightOwl(new Date()));
  return (
    <View testID="end-card" className="items-start gap-4 bg-reader px-6 pt-8" style={{ paddingBottom: 32 + bottom }}>
      <View className="w-full max-w-[420px] flex-row items-center gap-4">
        <SealMark size={56} className="border-reader" />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-strong text-[15px] leading-5 text-reader-foreground">{t('{label}, read', { label: chapter.label })}</Text>
          {st ? (
            <Text variant="ui" className="text-reader-muted">
              {st.read === st.total ? t('All {total} chapters of {title}', { total: st.total, title: st.title }) : t('{read} of {total} chapters in {title}', { read: st.read, total: st.total, title: st.title })}
            </Text>
          ) : null}
          {st ? (
            <View className="mt-1 flex-row gap-1.5" accessibilityLabel={t('{read} of {total} read', { read: st.read, total: st.total })}>
              {st.dots.map((read, i) => (
                <View key={i} className={cn('h-2.5 w-2.5 rounded-full', read ? 'bg-seal' : 'border border-dashed border-reader-muted')} />
              ))}
            </View>
          ) : null}
        </View>
      </View>
      <Text className="font-display text-[40px] leading-[48px] text-reader-foreground" role="heading">
        {caughtUp ? t('You’re caught up') : t('To be continued')}
      </Text>
      {owl ? (
        <Text variant="ui" className="-mt-2 text-reader-muted" testID="night-owl">
          {t('The sect elders are asleep. You should be too.')}
        </Text>
      ) : null}
      <View className="w-full max-w-[420px] gap-3">
        {caughtUp ? (
          <>
            <Button
              testID="find-new"
              size="lg"
              variant="outline"
              className="border-reader-foreground bg-transparent"
              onPress={() => router.navigate('/library')}>
              <Text className="text-reader-foreground">{t('Find something new')}</Text>
            </Button>
            <Button variant="link" className="self-start" onPress={onClose} testID="back-to-series">
              <Text className="text-reader-foreground">{t('Back to the series')}</Text>
            </Button>
          </>
        ) : (
          <>
            <Button testID="next-chapter" size="lg" variant="read" title={t('Next: {label}', { label: chapter.next!.label })} icon="play" onPress={onNext} />
            <Text variant="ui" className="text-reader-muted">
              {mode === 'vertical' ? t('Or keep scrolling, it follows right here') : t('Or keep turning, it follows right here')}
            </Text>
          </>
        )}
      </View>
    </View>
  );
}
