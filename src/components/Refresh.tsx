/**
 * Pull down from the top of a list to load it again. In the apps this is the platform's own RefreshControl;
 * the web has none, so Refresh.web.tsx draws its own.
 */
import { RefreshControl, type RefreshControlProps } from 'react-native';

import { useColors } from '@/lib/theme';

export function Refresh(props: RefreshControlProps) {
  const c = useColors();
  return <RefreshControl tintColor={c.text} colors={[c.text]} progressBackgroundColor={c.popover} {...props} />;
}
