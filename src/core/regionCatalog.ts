import type { CatalogSnapshot } from '../accountTypes';
import cnSources from '../data/catalog-sources.json';
import cnReleaseDates from '../data/chart-release-dates.json';
import cnDetails from '../data/song-chart-details.json';
import jpCharts from '../data/jp/catalog.json';
import jpSources from '../data/jp/catalog-sources.json';
import jpReleaseDates from '../data/jp/chart-release-dates.json';
import { bundledCnCatalog, validateCatalog } from './catalog';
import type { WorkspaceRegion } from './regions';
import type { SongChartDetail } from './songDetails';

const cnCatalog: CatalogSnapshot = {
  date: cnSources.date,
  version: cnSources.version,
  gameVersion: cnSources.versionName,
  displayName: cnSources.gameTitle,
  charts: bundledCnCatalog,
  details: cnDetails as SongChartDetail[],
  releaseDates: cnReleaseDates,
};

let jpCatalog: CatalogSnapshot | undefined;

export function getRegionCatalog(region: WorkspaceRegion): CatalogSnapshot {
  if (region === 'cn') return cnCatalog;
  return jpCatalog ??= {
    date: jpSources.date,
    version: `Mate-${jpSources.date}-all-difficulties`,
    gameVersion: 'MATE',
    displayName: 'CHUNITHM MATE',
    charts: validateCatalog(jpCharts),
    details: [],
    releaseDates: jpReleaseDates,
  };
}
