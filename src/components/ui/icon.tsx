import type { LucideIcon, LucideProps } from 'lucide-react-native';
import { cssInterop } from 'nativewind';

import { cn } from '@/lib/utils';

type IconProps = LucideProps & { as: LucideIcon; className?: string };

function IconImpl({ as: IconComponent, ...props }: IconProps) {
  return <IconComponent {...props} />;
}

cssInterop(IconImpl, {
  className: { target: 'style', nativeStyleToProp: { height: 'size', width: 'size' } },
});

/** A Lucide icon styled with Tailwind: `text-*` sets its colour, `size-*` its size. */
export function Icon({ as, className, size = 20, ...props }: IconProps) {
  return <IconImpl as={as} className={cn('text-foreground', className)} size={size} {...props} />;
}
