import type { ScoreSource } from "./score";

export type ExternalScoreSource = Exclude<ScoreSource, "manual">;

export interface SourceImportReport {
  parsedScores: number;
  importedScores: number;
  updatedScores: number;
  skippedScores: number;
  unknownCharts: number;
  invalidEntries: number;
}

export interface OtogameCheckpoint {
  accountKey: string;
  playDate: number;
  title: string;
  musicId?: string;
  difficulty: number;
  score: number;
  track?: number;
}

export interface SyncHistory {
  lastSuccessAt: Partial<Record<ExternalScoreSource, string | null>>;
  otogame?: OtogameCheckpoint;
}
