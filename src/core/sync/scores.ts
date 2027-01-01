import { SyncError } from "./provider";
import type { CatalogChart } from "../../types/catalog";
import type { LocalState, WorkspaceRegion } from "../../types/workspace";
import type { SyncResult } from "../../types/sync";
import { catalogByKey } from "../catalog";
import { REGION_RULES } from "../regions/rules";
import { importSourcePayload } from "./sources";
import type { ExternalScoreSource, OtogameCheckpoint } from "../../types/sources";
import { mergeScoreAchievements } from "../score/achievements";
import { emptySyncHistory, readOtogameCheckpoint } from "./history";
import { EMPTY_STATE } from "../workspace/state";

export function parseSyncScores(
  payload: unknown,
  source: ExternalScoreSource,
  charts: Map<string, CatalogChart>,
  region: WorkspaceRegion,
  previousCheckpoint?: OtogameCheckpoint,
) {
  let progress: Pick<SyncResult, "otogameCheckpoint" | "previousCheckpoint"> | undefined;
  if (source === "otogame" && payload && typeof payload === "object" && "checkpoint" in payload) {
    const checkpoint = payload.checkpoint === null ? null : readOtogameCheckpoint(payload.checkpoint);
    if (checkpoint === undefined || !("scores" in payload) || !Array.isArray(payload.scores)) {
      throw new SyncError("INVALID_RESPONSE", "大饼返回的同步记录无效。");
    }
    progress = { otogameCheckpoint: checkpoint, previousCheckpoint };
    payload = payload.scores;
  }
  const { state, report } = importSourcePayload(payload, source, EMPTY_STATE, charts, undefined, region);
  if (report.parsedScores > 0 && report.invalidEntries === report.parsedScores) {
    throw new SyncError("INVALID_RESPONSE", "来源返回的成绩字段无法识别，本次未更新成绩。");
  }
  return { records: Object.values(state.scores), report, ...progress };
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
  if (region && REGION_RULES[region].syncHistory) {
    const history = merged.state.syncHistory ??= emptySyncHistory();
    if (result.source === "otogame" && result.otogameCheckpoint !== undefined) {
      // A concurrent restore/clear may have removed plays the incremental read skipped.
      if (JSON.stringify(readOtogameCheckpoint(history.otogame)) !== JSON.stringify(readOtogameCheckpoint(result.previousCheckpoint))) {
        throw new SyncError("HISTORY_CHANGED", "本地大饼同步记录已变化，请重新同步。", 409);
      }
      if (result.otogameCheckpoint) history.otogame = result.otogameCheckpoint;
      else delete history.otogame;
    }
    history.lastSuccessAt[result.source] = new Date().toISOString();
  }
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
