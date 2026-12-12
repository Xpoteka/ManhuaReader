import { Platform, Pressable, View } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Icon } from './icon';
import { Loader } from './loader';
import { Glyph } from './mark';

/** The seal drawn, without a press: in a Button beside "In my library", or as the stamp on an end card. */
export function SealMark({ size = 32, flat, className }: { size?: number; flat?: boolean; className?: string }) {
  return (
    <View
      className={cn('items-center justify-center border-2 border-background bg-seal', !flat && '-rotate-[4deg]', className)}
      style={{ width: size, height: size, borderRadius: size * 0.22 }}>
      <Glyph size={size * 0.68} color="#ffffff" />
    </View>
  );
}

/**
 * The collector's seal: the mark that a series is in the reader's library, and the button that puts it there.
 * Empty, it is a dashed square with a plus; stamped, the red seal. `label` says what a press will do.
 */
export function Seal({
  inLibrary,
  onToggle,
  pending,
  label,
  testID,
  className,
  hoverOnly,
}: {
  inLibrary: boolean;
  onToggle: () => void;
  pending?: boolean;
  label: string;
  testID?: string;
  className?: string;
  /** On the web, show the empty seal only while the pointer is over the tile (Discover). */
  hoverOnly?: boolean;
}) {
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityLabel={label}
      accessibilityState={{ checked: inLibrary, busy: pending }}
      aria-pressed={inLibrary}
      hitSlop={6}
      disabled={pending}
      onPress={onToggle}
      className={cn(
        'h-8 w-8 items-center justify-center rounded-[7px]',
        inLibrary
          ? '-rotate-[4deg] border-2 border-background bg-seal'
          : 'border-rule border-dashed border-foreground bg-background/85',
        hoverOnly && !inLibrary && Platform.OS === 'web' && 'opacity-0 group-hover:opacity-100',
        className,
      )}>
      {pending ? (
        <Loader className={inLibrary ? 'bg-seal-foreground' : 'bg-foreground'} />
      ) : inLibrary ? (
        <Glyph size={22} color="#ffffff" />
      ) : (
        <Icon name="plus" size={16} />
      )}
    </Pressable>
  );
}
