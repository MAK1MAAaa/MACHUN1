import { isDifficulty, type CatalogChart } from "../types/catalog";
import type { ImportMode, ImportReport, LocalState, WorkspaceRegion } from "../types/workspace";
import type { ScoreSource, SingleRating } from "../types/score";
import { acceptsScoreSource, REGIONS, REGION_RULES } from "./regions/rules";
import { calculateChartRating } from "./score/rating";
import { isWorkspaceRegion } from "./regions";
import { readScoreAchievements } from "./score/achievements";
import { upsertHighScore } from "./storage";
import { emptySyncHistory, mergeSyncHistory, readSyncHistory } from "./syncHistory";
import { downloadBlob } from "./fileDelivery";
import { cloneWorkspaceData } from "./workspaceRuntime";

export function createFullBackup(state: LocalState, catalogVersion: string, region?: WorkspaceRegion) {
  return { schemaVersion: 2, catalogVersion, exportedAt: new Date().toISOString(),
    ...(region ? { region } : {}),
    ...(region && REGION_RULES[region].syncHistory ? { syncHistory: readSyncHistory(state.syncHistory) ?? emptySyncHistory() } : {}),
    scores: Object.values(state.scores), nicknameOverrides: cloneWorkspaceData(state.nicknameOverrides) };
}

export function downloadFullBackup(backup: ReturnType<typeof createFullBackup>) {
  return downloadBlob(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }), "machun1-backup.json");
}

function normalizeAliases(aliases: unknown): string[] {
  if (!Array.isArray(aliases)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const value of aliases) {
    if (typeof value !== "string") continue;
    const alias = value.normalize("NFKC").trim();
    const key = alias.toLocaleLowerCase("zh-CN");
    if (!alias || seen.has(key)) continue;
    seen.add(key);
    normalized.push(alias);
  }
  return normalized;
}

export function importBackup(
  raw: string,
  current: LocalState,
  charts: Map<string, CatalogChart>,
  mode: ImportMode,
  expectedRegion?: WorkspaceRegion,
): { state: LocalState; report: ImportReport } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("备份文件不是有效的 JSON");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("备份文件格式无效");
  const backup = parsed as Record<string, unknown>;
  if (backup.schemaVersion !== 1 && backup.schemaVersion !== 2) {
    throw new Error("备份版本不受支持");
  }
  if (expectedRegion) {
    if (backup.region !== undefined && !isWorkspaceRegion(backup.region)) throw new Error("备份区服无效");
    const catalogVersion = typeof backup.catalogVersion === "string" ? backup.catalogVersion : "";
    const catalogRegion = REGIONS.find(region => REGION_RULES[region].legacyCatalogVersion.test(catalogVersion));
    if ((backup.region && backup.region !== expectedRegion) || (catalogRegion && catalogRegion !== expectedRegion)) {
      throw new Error("备份与当前区服不匹配");
    }
  }
  const scoreList = Array.isArray(backup.scores) ? backup.scores
    : backup.scores && typeof backup.scores === "object" ? Object.values(backup.scores) : null;
  if (!scoreList) throw new Error("备份缺少成绩列表");

  const state: LocalState = mode === "replace" ? {
    schemaVersion: 2,
    scores: {},
    nicknameOverrides: {},
  } : cloneWorkspaceData(current);
  const report: ImportReport = {
    importedScores: 0,
    skippedScores: 0,
    importedAliases: 0,
    warnings: [],
  };

  for (const value of scoreList) {
    if (!value || typeof value !== "object") {
      report.skippedScores += 1;
      continue;
    }
    const candidate = value as Record<string, unknown>;
    if (
      typeof candidate.id !== "string" ||
      !isDifficulty(candidate.difficulty) ||
      typeof candidate.score !== "number" ||
      !Number.isInteger(candidate.score) ||
      candidate.score < 0 ||
      candidate.score > 1_010_000
    ) {
      report.skippedScores += 1;
      continue;
    }
    if (expectedRegion && !acceptsScoreSource(expectedRegion, candidate.source)) {
      throw new Error("国服备份仅支持落雪成绩");
    }

    const key = `${candidate.id}:${candidate.difficulty}`;
    const chart = charts.get(key);
    if (!chart) {
      report.skippedScores += 1;
      report.warnings.push(`已跳过曲库中不存在的谱面：${key}`);
      continue;
    }

    const score = candidate.score as number;
    const record: SingleRating = {
      id: chart.id,
      title: chart.title,
      difficulty: chart.difficulty,
      constant: chart.constant,
      score,
      rating: calculateChartRating(score, chart.constant),
      updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : new Date().toISOString(),
      source: parseSource(candidate.source),
      ...readScoreAchievements(candidate),
    };
    if (upsertHighScore(state, record) !== "rejected") {
      report.importedScores += 1;
    } else {
      report.skippedScores += 1;
    }
  }

  if (backup.nicknameOverrides && typeof backup.nicknameOverrides === "object") {
    for (const [id, aliases] of Object.entries(backup.nicknameOverrides)) {
      if (["__proto__", "constructor", "prototype"].includes(id)) continue;
      const imported = normalizeAliases(aliases);
      if (imported.length === 0) continue;
      const existing = mode === "replace" ? [] : state.nicknameOverrides[id] ?? [];
      const merged = normalizeAliases([...existing, ...imported]);
      state.nicknameOverrides[id] = merged;
      report.importedAliases += merged.length - existing.length;
    }
  }

  if (mode === "replace" && scoreList.length && !report.importedScores && !report.importedAliases) {
    throw new Error("备份中没有可恢复的成绩或别名");
  }

  const targetRegion = expectedRegion ?? backup.region;
  if (isWorkspaceRegion(targetRegion) && REGION_RULES[targetRegion].syncHistory) {
    const history = readSyncHistory(backup.syncHistory) ?? emptySyncHistory();
    // Incomplete backups cannot prove that the plays before the saved boundary were restored.
    if (report.skippedScores) delete history.otogame;
    state.syncHistory = mode === "replace" ? history : mergeSyncHistory(current.syncHistory, history);
  }
  return { state, report };
}

function parseSource(value: unknown): ScoreSource {
  if (value === "rin" || value === "otogame" || value === "lxns" || value === "munet") return value;
  return "manual";
}
