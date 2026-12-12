import { cssInterop } from 'nativewind';
import Svg, { Path, type SvgProps } from 'react-native-svg';

import { cn } from '@/shared/lib/utils';

import paths from './icons.json';

export type IconName = keyof typeof paths;

type IconProps = SvgProps & { name: IconName; size?: number; className?: string };

function IconImpl({ name, size = 18, ...props }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...props}>
      <Path d={paths[name]} fill="currentColor" fillRule="evenodd" />
    </Svg>
  );
}

cssInterop(IconImpl, {
  className: { target: 'style', nativeStyleToProp: { height: 'size', width: 'size' } },
});

/** One of the app's own icons (filled, on a 24 grid): `text-*` sets its colour, `size-*` its size. */
export function Icon({ className, ...props }: IconProps) {
  return <IconImpl className={cn('text-foreground', className)} {...props} />;
}
