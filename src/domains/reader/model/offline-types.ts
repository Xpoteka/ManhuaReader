import { t } from '@/shared/i18n/i18n';
export type OfflineEntry = {
  chapterId: number;
  seriesId: number;
  seriesTitle: string;
  label: string;
  number: number;
  pages: number;
  bytes: number;
  /** When it was downloaded (ms since 1970). */
  at: number;
  /** ManhuaScraper's file version: differs when the chapter was downloaded again there. */
  version: string;
};

export type OfflineIndex = Record<string, OfflineEntry>;

/** Downloaded chapters grouped by series, series A to Z, chapters in reading order. */
export function groupBySeries(index: OfflineIndex): { seriesId: number; seriesTitle: string; chapters: OfflineEntry[]; bytes: number }[] {
  const groups = new Map<number, { seriesId: number; seriesTitle: string; chapters: OfflineEntry[]; bytes: number }>();
  for (const e of Object.values(index)) {
    const g = groups.get(e.seriesId) ?? { seriesId: e.seriesId, seriesTitle: e.seriesTitle, chapters: [], bytes: 0 };
    g.chapters.push(e);
    g.bytes += e.bytes;
    groups.set(e.seriesId, g);
  }
  const out = [...groups.values()];
  for (const g of out) g.chapters.sort((a, b) => a.number - b.number);
  return out.sort((a, b) => a.seriesTitle.localeCompare(b.seriesTitle));
}

export function formatBytes(n: number): string {
  if (n < 1024) return t('{n} B', { n });
  if (n < 1024 ** 2) return t('{n} KB', { n: (n / 1024).toFixed(0) });
  if (n < 1024 ** 3) return t('{n} MB', { n: (n / 1024 ** 2).toFixed(1) });
  return t('{n} GB', { n: (n / 1024 ** 3).toFixed(2) });
}

/** Runs `work` on every item, at most `limit` at a time. Stops at the first error or abort. */
export async function pool<T>(items: T[], limit: number, work: (item: T, i: number) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  let failed: unknown = null;
  async function worker() {
    while (next < items.length && failed === null) {
      if (signal?.aborted) throw new Error(t('Cancelled'));
      const i = next++;
      try {
        await work(items[i], i);
      } catch (e) {
        failed = e;
        throw e;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
