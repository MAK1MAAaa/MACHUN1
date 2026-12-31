import type { OtogameCheckpoint } from "./core/syncHistory";
import type { RegionReports, WorkspaceSnapshot } from "./accountTypes";
import type { SingleRating } from "./types";
import type { ExternalScoreSource, SourceImportReport } from "./core/sources";

export const SYNC_SOURCE = "lxns";
export const BROWSER_SOURCES = ["munet", "rin", "otogame"] as const;
export const SYNC_SOURCES = [...BROWSER_SOURCES, SYNC_SOURCE] as const;
export type BrowserSource = (typeof BROWSER_SOURCES)[number];
export type ConnectionStatus = "unbound" | "binding" | "ready" | "syncing" | "auth_required" | "error";

export interface SourceIdentity {
  id: string;
  label: string;
  cardId?: string;
}

export interface SyncProgress {
  completedPages: number;
  retryAt: string | null;
}

export interface SourceConnection {
  source: ExternalScoreSource;
  status: ConnectionStatus;
  bound: boolean;
  identity: SourceIdentity | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  error: string | null;
  progress?: SyncProgress;
}

export interface SyncResult {
  otogameCheckpoint?: OtogameCheckpoint | null;
  previousCheckpoint?: OtogameCheckpoint;
  workspace?: WorkspaceSnapshot;
  source: ExternalScoreSource;
  records: SingleRating[];
  report: SourceImportReport;
  regionReports?: RegionReports;
  connection: SourceConnection;
}

export interface ApiError {
  error: string;
  code: string;
}
