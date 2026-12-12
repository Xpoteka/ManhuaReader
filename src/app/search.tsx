/**
 * The search was a page of its own until 1.15.0. It is the Library's now: an old link or bookmark to this
 * page lands there, with the search field ready and the words it carried.
 */
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { libraryHref } from '@/domains/library/model/links';

export default function Search() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  // one link, not a new one (with a new stamp) each time this draws
  const [href] = useState(() => libraryHref({ q: q || undefined, focus: true }));
  return <Redirect href={href} />;
}
