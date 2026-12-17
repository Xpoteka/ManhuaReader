/** The Library's sort sheet: one of five orders, and which way round. */
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { isAscending, type LibrarySort, type LibraryView, reverseFor, SORTS } from '../model/library';
import { cn } from '@/shared/lib/utils';
import { SheetFrame } from '@/shared/ui/organisms/sheet/Sheet';
import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import { t } from '@/shared/i18n/i18n';

const SORT_ICONS: Record<LibrarySort, IconName> = {
  title: 'sort-az',
  released: 'calendar',
  added: 'server',
  recent: 'clock',
  chapters: 'pages',
};

export function SortSheet({
  visible,
  view,
  onChange,
  onClose,
}: {
  visible: boolean;
  view: LibraryView;
  onChange: (sort: LibrarySort, reverse: boolean) => void;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <SheetFrame visible={visible} onClose={onClose} onHidden={() => setMounted(false)} testID="sort-sheet">
      <Text variant="caption-strong" className="px-3 py-2 text-muted-foreground">{t('Sort by')}</Text>
      {SORTS.map((o) => {
        const on = view.sort === o.value;
        return (
          <Pressable
            key={o.value}
            testID={`sort-${o.value}`}
            role="radio"
            aria-checked={on}
            onPress={() => {
              onChange(o.value, on ? !view.reverse : false);
              onClose();
            }}
            className={cn('min-h-12 flex-row items-center gap-3 rounded-md px-3 py-1.5 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
            <Icon name={SORT_ICONS[o.value]} size={18} className={on ? 'text-foreground' : 'text-muted-foreground'} />
            <View className="min-w-0 flex-1">
              <Text variant={on ? 'ui-strong' : 'ui'}>{o.label}</Text>
              <Text variant="caption" className="text-muted-foreground">
                {on && view.reverse ? t('The other way round') : o.line}
              </Text>
            </View>
            {on ? <Icon name={isAscending(view) ? 'sort-up' : 'sort-down'} size={18} /> : null}
          </Pressable>
        );
      })}
      <View className="flex-row items-center justify-between gap-3 px-3 pb-1 pt-3">
        <Text variant="caption-strong" className="text-muted-foreground">{t('Order')}</Text>
        <Segmented
          label={t('Order')}
          size="sm"
          value={isAscending(view) ? 'up' : 'down'}
          onChange={(v) => {
            onChange(view.sort, reverseFor(view.sort, v === 'up'));
            onClose();
          }}
          options={[
            { value: 'up', label: t('Ascending'), icon: 'sort-up', testID: 'order-ascending' },
            { value: 'down', label: t('Descending'), icon: 'sort-down', testID: 'order-descending' },
          ]}
        />
      </View>
    </SheetFrame>
  );
}
