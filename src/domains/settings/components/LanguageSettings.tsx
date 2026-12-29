/** Settings › Language (1.24.0): the device's language, or one of the app's, for this account. */
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { ensureLanguage, LANGUAGES, t } from '@/shared/i18n/i18n';
import { AUTO, deviceLanguage, useLanguage } from '@/shared/i18n/language';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';

import { SettingsCard } from './SettingsCard';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';

const nameOf = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

export function LanguageSettings() {
  const { choice, choose } = useLanguage();
  const { client } = useSession();
  const { me, setMe } = useMe();
  const [busy, setBusy] = useState(false);

  // the list is open: whatever is picked is there already (1.48.0)
  useEffect(() => {
    for (const l of LANGUAGES) void ensureLanguage(l.code).catch(() => {});
  }, []);

  async function pick(next: string) {
    if (next === choice || busy) return;
    setBusy(true);
    // the account keeps it (other devices take it too); a server before 1.24.0 just ignores it
    // (the account's copy here changes first, or useAccountLanguage would switch straight back to it)
    const language = next === AUTO ? null : next;
    if (me) setMe({ ...me, language });
    choose(next);
    if (client && me) {
      const saved = await client.updateMe({ language }).catch(() => null);
      if (saved) setMe(saved);
    }
    setBusy(false);
  }

  const rows = [
    { code: AUTO, name: t('Same as this device'), line: nameOf(deviceLanguage()) },
    ...LANGUAGES.map((l) => ({ ...l, line: undefined as string | undefined })),
  ];
  return (
    <SettingsCard
      title={t('Language')}
      description={t('For the whole app, on every device you sign in on. Series titles and descriptions stay as the sites wrote them.')}
      testID="language-settings">
      <View role="radiogroup" accessibilityLabel={t('Language')}>
        {rows.map((r, i) => {
          const on = r.code === choice;
          return (
            <Pressable
              key={r.code}
              testID={`language-${r.code}`}
              role="radio"
              aria-checked={on}
              accessibilityState={{ checked: on }}
              onPress={() => void pick(r.code)}
              className={cn(
                'min-h-[48px] flex-row items-center gap-3 px-1 py-2.5',
                i < rows.length - 1 && 'border-b-hairline border-border',
                Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }),
              )}>
              <View className="min-w-0 flex-1 gap-0.5">
                <Text variant={on ? 'ui-strong' : 'ui'}>{r.name}</Text>
                {r.line ? (
                  <Text variant="caption" className="text-muted-foreground">
                    {r.line}
                  </Text>
                ) : null}
              </View>
              {on ? <Icon name="check" size={18} className="text-seal-ink" /> : null}
            </Pressable>
          );
        })}
      </View>
    </SettingsCard>
  );
}
