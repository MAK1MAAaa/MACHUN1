import { chartKey } from "./chartKey";
import releaseDates from '../../data/chart-release-dates.json';
import type { CatalogChart } from '../../types/catalog';

let activeReleaseDates: Record<string, string | null> = releaseDates;

export function installChartReleaseDates(dates?: Record<string, string | null>): void {
  activeReleaseDates = dates ?? releaseDates;
}

/** Confirmed chart date when available; otherwise the original song release date. */
export function getChartReleaseDate(chart: Pick<CatalogChart, 'id' | 'difficulty'>): string | null {
  return activeReleaseDates[chartKey(chart)] ?? null;
}
