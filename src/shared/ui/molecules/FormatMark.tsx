/** What a cover opens (1.50.0): a comic, an ebook or an audiobook, as the icons the Library's filter has. */
import { View } from 'react-native';

import { t } from '@/shared/i18n/i18n';
import { cn } from '@/shared/lib/utils';
import { Icon, type IconName } from '@/shared/ui/atoms/icon';

export type Format = 'comics' | 'ebook' | 'audiobook';
const ICON: Record<Format, IconName> = { comics: 'library', ebook: 'book', audiobook: 'headphones' };

export const formatName = (f: Format): string => (f === 'comics' ? t('Comic') : f === 'ebook' ? t('Ebook') : t('Audiobook'));

/** On a cover, so on black like the other marks there. The tile says it to a screen reader in its own label. */
export function FormatMark({ format, className }: { format: Format; className?: string }) {
  return (
    <View testID={`format-${format}`} aria-hidden className={cn('h-5 w-6 items-center justify-center rounded-sm bg-black/75', className)}>
      <Icon name={ICON[format]} size={13} className="text-white" />
    </View>
  );
}
