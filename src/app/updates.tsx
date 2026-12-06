/** Updates became the Calendar's "Arrived" (1.1.0): old links and bookmarks land there. */
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

export default function Updates() {
  const { scope } = useLocalSearchParams<{ scope?: string }>();
  const [t] = useState(() => String(Date.now()));
  return <Redirect href={{ pathname: '/calendar', params: { view: 'arrived', scope: scope === 'server' ? 'server' : 'mine', t } }} />;
}
