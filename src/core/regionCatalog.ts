import type { CatalogSnapshot } from '../accountTypes';
import cnSources from '../data/catalog-sources.json';
import cnReleaseDates from '../data/chart-release-dates.json';
import cnDetails from '../data/song-chart-details.json';
import jpSources from '../data/jp/catalog-sources.json';
import jpReleaseDates from '../data/jp/chart-release-dates.json';
import { bundledCnCatalog, bundledJpCatalog } from './catalog';
import type { WorkspaceRegion } from './regions';
import type { SongChartDetail } from './songDetails';

const jpCatalog: CatalogSnapshot = {
  date: jpSources.date,
  version: `Mate-${jpSources.date}-all-difficulties`,
  gameVersion: 'MATE',
  displayName: 'CHUNITHM MATE',
  charts: bundledJpCatalog,
  details: [],
  releaseDates: jpReleaseDates,
};

const cnCatalog: CatalogSnapshot = {
  date: cnSources.date,
  version: cnSources.version,
  gameVersion: cnSources.versionName,
  displayName: cnSources.gameTitle,
  charts: bundledCnCatalog,
  details: cnDetails as SongChartDetail[],
  releaseDates: cnReleaseDates,
};

export function getRegionCatalog(region: WorkspaceRegion): CatalogSnapshot {
  return region === 'cn' ? cnCatalog : jpCatalog;
}
