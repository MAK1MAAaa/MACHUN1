import archivedCovers from "../../../data/jp/archived-covers.json";
import sources from "../../../data/jp/catalog-sources.json";
import charts from "../../../data/jp/catalog.json";
import releaseDates from "../../../data/jp/chart-release-dates.json";
import retired from "../../../data/jp/retired-songs.json";
import type { CatalogSnapshot } from "../../../types/catalog";
import { loadBundledCatalog } from "../../catalog/loadCatalog";
import { normalizeSourceTitle } from "../../catalog/search";

const retiredTitles = new Set(Object.values(retired.songs).map(normalizeSourceTitle));

export function isRetiredJpSong(id: string | null, title: string | null): boolean {
  // Oto history only provides a title. An unknown numeric ID must still be reported.
  if (id && /^\d+$/.test(id)) return Object.prototype.hasOwnProperty.call(retired.songs, id);
  return !!title && retiredTitles.has(normalizeSourceTitle(title));
}

export const jpCatalog: Required<CatalogSnapshot> = {
  date: sources.date,
  version: sources.version,
  gameVersion: sources.gameVersion,
  displayName: sources.gameTitle,
  charts: loadBundledCatalog(charts),
  details: [],
  releaseDates,
};

// Active jackets take precedence over archived art for the same song.
export const jpCovers = new Map(Object.entries(archivedCovers));
for (const { id, coverUrl } of jpCatalog.charts) jpCovers.set(id, coverUrl);
