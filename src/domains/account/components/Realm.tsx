/**
 * The cultivation realm (1.31.0), the easter egg behind seven taps on the app's version (Settings, About):
 * the reader's realm from the chapters they have read, the ink spirit ringed by one aura per realm, how far
 * to the next one, and their cultivation record. Reaching a new realm is a breakthrough: a burst, a stamp
 * and one heavy thud.
 */
import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { buzz } from '@/shared/lib/haptics';
import { shortDate } from '@/shared/lib/dates';
import { SettingRow, SettingsCard } from '@/domains/settings/components/SettingsCard';
import { Card } from '@/shared/ui/molecules/card';
import { Progress } from '@/shared/ui/atoms/misc';
import { InkSpirit } from '@/shared/ui/atoms/spirit';
import { Text } from '@/shared/ui/atoms/text';
import { N_, num, t, tn } from '@/shared/i18n/i18n';
import { REALMS, realmOf, type RealmKey } from '../model/realm';
import type { ReadingStats } from '../model/types';

const NAMES: Record<RealmKey, string> = {
  mortal: N_('Mortal'),
  qi: N_('Qi Condensation'),
  foundation: N_('Foundation Establishment'),
  core: N_('Core Formation'),
  soul: N_('Nascent Soul'),
  ascension: N_('Immortal Ascension'),
};

const SAYINGS: Record<RealmKey, string> = {
  mortal: N_('Every immortal was once a reader with no chapters.'),
  qi: N_('The first threads of qi gather. Keep reading.'),
  foundation: N_('Your foundation is laid, one chapter at a time.'),
  core: N_('A golden core forms. The sects have taken notice.'),
  soul: N_('Your soul reads ahead of your eyes.'),
  ascension: N_('The heavens have run out of chapters for you.'),
};

const STAGE = 132;
const SPIRIT = 64;

/** "2 h 10 min", "45 min". */
function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return t('{m} min', { m });
  return m ? t('{h} h {m} min', { h, m }) : t('{h} h', { h });
}

export function RealmView({ stats, celebrate = false }: { stats: ReadingStats; celebrate?: boolean }) {
  const st = realmOf(stats.chapters_read);
  const [burst] = useState(() => new Animated.Value(celebrate ? 0 : 1));
  useEffect(() => {
    if (!celebrate) return;
    buzz('breakthrough');
    const go = Animated.timing(burst, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    go.start();
    return () => go.stop();
  }, [celebrate, burst]);

  const ringScale = burst.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1.9] });
  const ringOpacity = burst.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.9, 0] });
  const hop = burst.interpolate({ inputRange: [0, 0.3, 0.6, 1], outputRange: [1, 1.25, 0.95, 1] });
  const sitting = stats.longest_sitting;
  const since = shortDate(stats.reading_since);

  return (
    <View className="gap-6" testID="realm">
      <Card className="items-center gap-3 px-6 py-8">
        <View style={{ width: STAGE, height: STAGE }} className="items-center justify-center">
          {/* one aura for each realm above Mortal */}
          {REALMS.slice(1, st.index + 1).map((r, i) => (
            <View
              key={r.key}
              className="absolute rounded-full border-seal"
              style={{ width: SPIRIT + 14 + i * 13, height: SPIRIT + 14 + i * 13, borderWidth: 1.5, opacity: 0.85 - i * 0.13 }}
            />
          ))}
          {celebrate ? (
            <Animated.View
              pointerEvents="none"
              style={{ position: 'absolute', width: STAGE, height: STAGE, opacity: ringOpacity, transform: [{ scale: ringScale }] }}>
              <View className="h-full w-full rounded-full border-seal" style={{ borderWidth: 3 }} />
            </Animated.View>
          ) : null}
          <Animated.View style={{ transform: [{ scale: hop }] }}>
            <InkSpirit size={SPIRIT} waving={celebrate} />
          </Animated.View>
        </View>
        {celebrate ? (
          <View className="-rotate-3 rounded-md border-2 border-seal px-3 py-1" testID="breakthrough">
            <Text variant="stamp" className="text-seal-ink">
              {t('Breakthrough!')}
            </Text>
          </View>
        ) : null}
        <Text variant="caption-strong" className="uppercase tracking-widest text-muted-foreground">
          {t('Realm {n} of {total}', { n: st.index + 1, total: REALMS.length })}
        </Text>
        <Text variant="title-xl" className="text-center" testID="realm-name">
          {t(NAMES[st.key])}
        </Text>
        <Text variant="muted" className="text-center">
          {t(SAYINGS[st.key])}
        </Text>
        <View className="mt-3 w-full max-w-[320px] gap-2">
          <Progress value={st.progress} testID="realm-progress" />
          <Text variant="caption" className="text-center text-muted-foreground" testID="realm-next">
            {st.next ? tn('{n} chapters to {realm}', st.toNext, { realm: t(NAMES[st.next]) }) : t('The peak. Nothing above but the sky.')}
          </Text>
        </View>
      </Card>
      <SettingsCard title={t('Cultivation record')}>
        <SettingRow title={t('Chapters read')}>
          <Text variant="ui-strong" testID="realm-chapters">
            {num(stats.chapters_read)}
          </Text>
        </SettingRow>
        <SettingRow
          title={t('Longest closed-door seclusion')}
          description={sitting.chapters > 1 ? t('{chapters} in {time}', { chapters: tn('{n} chapters', sitting.chapters), time: duration(sitting.minutes) }) : undefined}>
          <Text variant="ui-strong">{sitting.chapters ? tn('{n} chapters', sitting.chapters) : '—'}</Text>
        </SettingRow>
        <SettingRow title={t('Heavenly tribulations survived')} description={t('Finished series, read to the end')}>
          <Text variant="ui-strong">{num(stats.series_finished)}</Text>
        </SettingRow>
        <SettingRow title={t('Cultivating since')} last>
          <Text variant="ui-strong">{since ?? t('Not yet')}</Text>
        </SettingRow>
      </SettingsCard>
    </View>
  );
}
