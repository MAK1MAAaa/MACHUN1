import type { CatalogChart, CatalogSnapshot } from "../../types/catalog";
import { chartKey } from "./chartKey";
import { installChartReleaseDates } from "./chartReleaseDates";
import { validateCatalog } from "./loadCatalog";
import { getRegionCatalog } from "./regionCatalog";

export { isCatalogChart, validateCatalog } from "./loadCatalog";

const initialCatalog = getRegionCatalog("cn");
export let CATALOG_DATE = initialCatalog.date;
export let CATALOG_VERSION = initialCatalog.version;
export let CATALOG_GAME_VERSION = initialCatalog.gameVersion;
export let CATALOG_DISPLAY_NAME = initialCatalog.displayName;

export const bundledJpCatalog = getRegionCatalog("jp").charts;
export const bundledCnCatalog = initialCatalog.charts;
export let catalog = bundledCnCatalog;

export let catalogByKey: Map<string, CatalogChart> = new Map(
  catalog.map((chart) => [chartKey(chart), chart] as const),
);

/** Install the regional catalog before mounting its workspace. */
export function installCatalogSnapshot(snapshot: Omit<CatalogSnapshot, "details">): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshot.date) || typeof snapshot.version !== "string" || !snapshot.version) throw new Error("曲库版本无效");
  const validated = snapshot.charts === bundledCnCatalog || snapshot.charts === bundledJpCatalog
    ? snapshot.charts : validateCatalog(snapshot.charts);
  if (!validated.length) throw new Error("数据库曲库为空");
  catalog = validated;
  catalogByKey = new Map(catalog.map(chart => [chartKey(chart), chart]));
  CATALOG_DATE = snapshot.date;
  CATALOG_VERSION = snapshot.version;
  CATALOG_GAME_VERSION = snapshot.gameVersion ?? initialCatalog.gameVersion;
  CATALOG_DISPLAY_NAME = snapshot.displayName ?? initialCatalog.displayName;
  installChartReleaseDates(snapshot.releaseDates);
}
