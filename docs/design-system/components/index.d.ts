// ManhuaReader components, as documentation. The app builds them in React Native with NativeWind;
// names follow src/components where the component exists there today.
import type { ReactNode } from 'react';
import type { PressableProps, TextInputProps, ViewProps } from 'react-native';

/** The app's own icons (assets/Icons). */
export type IconName =
  | 'back' | 'forward' | 'swap' | 'sort-down' | 'sort-up' | 'sort-az' | 'search' | 'more'
  | 'more-vertical' | 'close' | 'plus' | 'check' | 'check-all' | 'external' | 'refresh' | 'library'
  | 'server' | 'updates' | 'download' | 'downloaded' | 'offline' | 'drive' | 'settings' | 'play'
  | 'skip-back' | 'skip-forward' | 'pages' | 'rows' | 'eye' | 'eye-off' | 'star' | 'clock'
  | 'alert' | 'trash' | 'user' | 'user-plus' | 'sign-out' | 'lock' | 'key' | 'link'
  | 'plug' | 'sun' | 'moon' | 'monitor';
export interface IconProps { name: IconName; /** Pixels; 18 unless set. */ size?: number; className?: string }

export interface ButtonProps extends PressableProps {
  variant?: 'default' | 'read' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  title?: string;
  icon?: IconName;
  /** Shows the Loader in place of the icon and blocks presses. */
  busy?: boolean;
}
export interface ObiProps { label: string; meta?: string; icon?: IconName; quiet?: boolean; onPress: () => void }
export type SegmentOption<T extends string | number> = { value: T; label: string; icon?: IconName; testID?: string };
export interface SegmentedProps<T extends string | number = string> { value: T; options: SegmentOption<T>[]; onChange: (value: T) => void; size?: 'default' | 'sm' }
export interface FilterChipProps { label: string; active?: boolean; onPress: () => void; icon?: IconName }
export interface SwitchProps { value: boolean; onValueChange: (value: boolean) => void; label: string; disabled?: boolean }
export interface StampProps { count: number; size?: 'sm' | 'default' | 'lg'; /** Read by screen readers, such as "7 unread". */ label: string }
export interface SealProps { inLibrary: boolean; onToggle?: () => void; pending?: boolean; label: string; size?: number }
export interface ProgressProps { /** 0 to 1 */ value: number; variant?: 'default' | 'thin' | 'onart' }
export interface BadgeProps extends ViewProps { variant?: 'outline' | 'wash' | 'solid' | 'success' | 'destructive' | 'onart' | 'adult'; label?: string | number; children?: ReactNode }
export interface CaptionBoxProps { children: ReactNode; onArt?: boolean }
export interface CardProps extends ViewProps { ruled?: boolean }
export type SheetAction = { label: string; icon: IconName; onPress: () => void; destructive?: boolean };
export interface SheetProps { title?: string; actions: SheetAction[] | null; onClose: () => void }
export interface BalloonProps { children: ReactNode; tail?: 'down' | 'up' | 'none'; toast?: boolean; leading?: ReactNode }
export interface SeparatorProps extends ViewProps { vertical?: boolean; strong?: boolean }
export interface InputProps extends TextInputProps { icon?: IconName; label?: string; error?: string }
/** The fields of the API's SeriesCard that the tiles read. */
export interface SeriesCard { id: number; title: string; poster?: string | null; unread: number; adult: boolean; in_library?: boolean; next: { id: number; label: string; progress: { page: number; pages: number | null; completed: boolean } | null } | null }
export interface SeriesTileProps { s: SeriesCard; width: number; subtitle?: string; onToggleLibrary?: (s: SeriesCard) => void; pending?: boolean }
export interface ContinueCardProps { s: SeriesCard; width: number }
export interface BookmarkProps { s: SeriesCard; width: number }
export interface IssueProps { week: number; count: number; /** Such as "Monday". */ since: string }
export interface ChapterRowProps { label: string; title?: string | null; state: 'unread' | 'current' | 'read'; place?: string; date?: string; download?: 'none' | 'queued' | 'downloading' | 'done'; onPress: () => void; onMenu: () => void }
export interface UpdateRowProps { seriesId: number; poster?: string | null; seriesTitle: string; chapter: string; read: boolean; onPress: () => void }
export interface Person { name: string; role: string | null; image: string | null }
export interface CastProps { people: Person[] }
export interface SeriesHeaderProps { title: string; altTitle?: string; people: string[]; banner?: string | null; badges: ReactNode; obi: ObiProps; onBack: () => void; onMenu: () => void }
export interface ReaderBarProps { seriesTitle: string; chapter: string; page: number; pages: number; mode: 'vertical' | 'paged'; onClose: () => void; onPrev?: () => void; onNext?: () => void; onToggleMode: () => void }
export interface EndCardProps { chapterLabel: string; next?: { label: string; onPress: () => void }; onBack: () => void }
export interface PageHeaderProps { title: string; description?: ReactNode; right?: ReactNode; children?: ReactNode }
export type SymbolName = 'silence' | 'flash' | 'sweat' | 'vein' | 'glint' | 'asleep';
export interface SymbolProps { name: SymbolName; size?: number; color?: string }
export interface EmptyProps { symbol: SymbolName; title: string; text?: string; stock?: 'sakura' | 'tamago' | 'wakaba' | 'sora'; children?: ReactNode }
export interface LoaderProps { size?: 'sm' | 'lg'; label: string }
export interface SkeletonProps extends ViewProps {}

/** On the web, components/bundle.js carries the drawings that image files cannot recolour. */
declare global {
  interface Window {
    ManhuaReader: {
      /** The mark's glyph as inline SVG markup that takes the text colour. */
      mark(): string;
      /** One of the app's icons as inline SVG markup that takes the text colour; size in pixels, 18 unless set. */
      icon(name: IconName, size?: number): string;
      /** The path data of an icon, on a 24 unit grid, to be filled with fill-rule evenodd. */
      iconPath(name: IconName): string;
      icons: IconName[];
      /** A status symbol as inline SVG markup. */
      symbol(name: SymbolName, size?: 'sm' | 'lg'): string;
      symbols: SymbolName[];
    };
  }
}
