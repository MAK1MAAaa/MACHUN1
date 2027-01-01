import sources from "../../../data/cn/catalog-sources.json";
import charts from "../../../data/cn/catalog.json";
import releaseDates from "../../../data/cn/chart-release-dates.json";
import details from "../../../data/cn/song-chart-details.json";
import type { CatalogSnapshot, SongChartDetail } from "../../../types/catalog";
import { loadBundledCatalog } from "../../catalog/loadCatalog";

const retiredChartKeys = new Set(sources.retiredChartKeys);

// LXNS files can contain these keys even when imported into the JP workspace.
export function isRetiredLxnsChart(id: string | null, difficulty: string): boolean {
  return id !== null && retiredChartKeys.has(`${id}:${difficulty}`);
}

export function createCnCatalog(covers: ReadonlyMap<string, string>): Required<CatalogSnapshot> {
  return {
    date: sources.date,
    version: sources.version,
    gameVersion: sources.versionName,
    displayName: sources.gameTitle,
    charts: loadBundledCatalog(charts).map(chart => ({
      ...chart,
      coverUrl: covers.get(chart.id) ?? "",
    })),
    details: details as SongChartDetail[],
    releaseDates,
  };
}
