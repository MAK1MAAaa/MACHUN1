import { SyncError } from "../../server/provider";
import type { CatalogChart, LocalState, WorkspaceRegion } from "../types";
import type { SyncResult } from "../syncTypes";
import { catalogByKey } from "./catalog";
import { importSourcePayload, type ExternalScoreSource } from "./sources";
import { mergeScoreAchievements } from "./scoreAchievements";
import { EMPTY_STATE } from "./storage";

export function parseSyncScores(
  payload: unknown,
  source: ExternalScoreSource,
  charts: Map<string, CatalogChart>,
  region: WorkspaceRegion,
) {
  const { state, report } = importSourcePayload(payload, source, EMPTY_STATE, charts, undefined, region);
  if (report.parsedScores > 0 && report.invalidEntries === report.parsedScores) {
    throw new SyncError("INVALID_RESPONSE", "来源返回的成绩字段无法识别，本次未更新成绩。");
  }
  return { records: Object.values(state.scores), report };
}

/** Merge against the state at response time; never replace it with a request-time snapshot. */
export function mergeSyncResult(
  current: LocalState,
  result: SyncResult,
  charts: Map<string, CatalogChart> = catalogByKey,
  region?: WorkspaceRegion,
) {
  const candidates = result.records.map((record) => ({
    musicId: record.id,
    level: record.difficulty,
    scoreMax: record.score,
    updatedAt: record.updatedAt,
    ...mergeScoreAchievements(record, {}),
  }));
  const payload = result.source === "munet"
    ? { gameId: "SDHD", userMusicDetailList: candidates }
    : candidates;
  const merged = importSourcePayload(payload, result.source, current, charts, undefined, region);
  return {
    state: merged.state,
    report: {
      ...result.report,
      importedScores: merged.report.importedScores,
      updatedScores: merged.report.updatedScores,
      skippedScores: result.report.skippedScores + merged.report.skippedScores,
      unknownCharts: result.report.unknownCharts + merged.report.unknownCharts,
      invalidEntries: result.report.invalidEntries + merged.report.invalidEntries,
    },
  };
}
