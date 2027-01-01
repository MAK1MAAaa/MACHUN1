import type { SingleRating } from "./score";
import type { SourceImportReport, SyncHistory } from "./sources";

export type WorkspaceRegion = "cn" | "jp";

export interface LocalState {
  syncHistory?: SyncHistory;
  schemaVersion: 2;
  scores: Record<string, SingleRating>;
  nicknameOverrides: Record<string, string[]>;
}

export type ImportMode = "merge" | "replace";

export interface BackupV2 {
  syncHistory?: SyncHistory;
  schemaVersion: 2;
  catalogVersion: string;
  exportedAt: string;
  scores: SingleRating[];
  nicknameOverrides: Record<string, string[]>;
}

export interface ImportReport {
  importedScores: number;
  skippedScores: number;
  importedAliases: number;
  warnings: string[];
}

export interface WorkspaceNotice {
  kind: "success" | "warning" | "error";
  text: string;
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
