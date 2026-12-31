import type { LocalState, CatalogChart, WorkspaceRegion } from './types';
import type { SourceImportReport } from './core/sources';
import type { SongChartDetail } from './core/songDetails';

export interface CatalogSnapshot {
  date: string;
  version: string;
  charts: CatalogChart[];
  details: SongChartDetail[];
  gameVersion?: string;
  displayName?: string;
  releaseDates?: Record<string, string | null>;
}
export interface WorkspaceSnapshot { state: LocalState; revision: number; legacyMigrated: boolean; exportNickname: string }
export type WorkspaceAction =
  | { type: 'manual'; key: string; score: string }
  | { type: 'edit'; key: string; score: string }
  | { type: 'delete'; key: string }
  | { type: 'clear' }
  | { type: 'export-nickname'; nickname: string }
  | { type: 'aliases'; id: string; aliases: string[] }
  | { type: 'import'; source: string; raw: string; filename: string; region?: WorkspaceRegion }
  | { type: 'backup'; raw: string; mode: 'merge' | 'replace'; region?: WorkspaceRegion };
export type RegionReports = Partial<Record<WorkspaceRegion, SourceImportReport>>;
export interface WorkspaceResult extends WorkspaceSnapshot {
  notice?: string;
  report?: SourceImportReport;
  regionReports?: RegionReports;
}
