/** Updates became the Calendar (1.2.0), one agenda since 1.3.0: old links and bookmarks land there. */
import { Redirect } from 'expo-router';

export default function Updates() {
  return <Redirect href="/calendar" />;
}
