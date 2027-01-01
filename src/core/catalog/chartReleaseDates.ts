import { chartKey } from "./chartKey";
import { getRegionCatalog } from './regionCatalog';
import type { CatalogChart } from '../../types/catalog';

const releaseDates = getRegionCatalog('cn').releaseDates;
let activeReleaseDates = releaseDates;

export function installChartReleaseDates(dates?: Record<string, string | null>): void {
  activeReleaseDates = dates ?? releaseDates;
}

/** Confirmed chart date when available; otherwise the original song release date. */
export function getChartReleaseDate(chart: Pick<CatalogChart, 'id' | 'difficulty'>): string | null {
  return activeReleaseDates[chartKey(chart)] ?? null;
}
