/**
 * The quick 18+ switch: shows or hides 18+ series for this account right away, from the Library, the
 * sidebar and Settings. Only there when an admin allows 18+ for the account; the server checks it too.
 * It sets the account's own choice (Settings › Account can put it back on the server default).
 *
 * The quickest way (1.30.0): hold any place in the tab bar or the sidebar (AppNav) to switch it, from any screen.
 * Every switch buzzes on phones (1.30.1, shared/lib/haptics.ts), on and off differently, so it can be felt without looking.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { buzz } from '@/shared/lib/haptics';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';

import { useAppToast } from '@/domains/shell/components/Toast';
import { FilterChip } from '@/shared/ui/molecules/segmented';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import { t } from '@/shared/i18n/i18n';

/** Whether this account may switch 18+, whether it is shown now, and a toggle that says what it did. */
export function useAdultSwitch() {
  const { me, setShowAdult } = useMe();
  const { handleError } = useSession();
  const say = useAppToast();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<boolean | null>(null);
  const value = shown ?? !!me?.show_adult;
  const toggle = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    setShown(next); // at once; the lists follow when the server answers
    buzz(next ? 'on' : 'off');
    try {
      await setShowAdult(next);
      say(next ? t('18+ series are shown.') : t('18+ series are hidden.'), { testID: 'adult-toast' });
    } catch (e) {
      buzz('failed');
      say(t('18+ did not change. {handleError}', { handleError: handleError(e) }), { symbol: 'sweat', testID: 'adult-toast' });
    } finally {
      setShown(null);
      setBusy(false);
    }
  };
  return { allowed: !!me?.allow_adult, value, toggle };
}

/** A FilterChip "18+" in the Library's filter row: filled when 18+ series are shown. */
export function AdultChip() {
  const a = useAdultSwitch();
  if (!a.allowed) return null;
  return <FilterChip testID="adult-chip" icon={a.value ? 'eye' : 'eye-off'} label={t('18+ series')} active={a.value} onPress={() => void a.toggle(!a.value)} />;
}

/** A row with a Switch, for the sidebar and Settings. */
export function AdultRow({ compact }: { compact?: boolean }) {
  const a = useAdultSwitch();
  if (!a.allowed) return null;
  return (
    <View className="flex-row items-center gap-3">
      <View className="min-w-0 flex-1">
        <Text variant={compact ? 'caption-strong' : 'ui-strong'}>{t('Show 18+ series')}</Text>
        {!compact ? (
          <Text variant="caption" className="text-muted-foreground">
            {t('Or hold any tab to switch it.')}
          </Text>
        ) : null}
      </View>
      <Switch testID={compact ? 'adult-switch-nav' : 'adult-switch'} label={t('Show 18+ series')} value={a.value} onValueChange={(v) => void a.toggle(v)} />
    </View>
  );
}
