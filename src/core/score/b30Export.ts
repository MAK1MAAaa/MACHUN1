import type { CatalogChart, Difficulty } from "../../types/catalog";
import type { ScoreAchievements, ScoreSource, SingleRating } from "../../types/score";
import { B30_SIZE, compareRatings, getB30, isRankedScore, rankScores, type RankedScore } from "./b30";
import { chartKey } from "../catalog/chartKey";
import { mergeScoreAchievements } from "./achievements";
import { GAME_VERSION_ORDER } from "../catalog/versions";
import { CATALOG_GAME_VERSION } from "../catalog";
import { buildOverPower, sumOverPower, type OverPowerEntry } from "./overPower";

export interface B30ExportSlot extends ScoreAchievements {
  rank: number;
  id: string;
  title: string;
  difficulty: RankedScore["difficulty"];
  constant: number;
  score: number;
  rating: number;
  coverUrl: string;
  source: ScoreSource;
}

export interface B30ExportV3 {
  schemaVersion: 3;
  type: "machun1-b30";
  catalogVersion: string;
  exportedAt: string;
  summary: {
    filled: number;
    average: number;
  };
  b30: Array<B30ExportSlot | null>;
}

export interface AjB30Export extends Omit<B30ExportV3, "type"> {
  type: "machun1-aj-b30";
}

export interface OpB30ExportSlot extends Omit<B30ExportSlot, "rating" | "difficulty"> {
  difficulty: Difficulty;
  op: number;
  maximum: number;
}

export interface OpB30Export extends Omit<B30ExportV3, "type" | "summary" | "b30"> {
  type: "machun1-op-b30";
  summary: { filled: number; total: number; average: number };
  b30: Array<OpB30ExportSlot | null>;
}

export function createOpB30Export(
  scores: Record<string, SingleRating>,
  charts: readonly CatalogChart[],
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): OpB30Export {
  // Rank distinct songs with the same unrounded contributions and tie-break as the OP page.
  const ranked = buildOverPower(charts, scores).entries
    .filter((entry): entry is OverPowerEntry & { record: SingleRating } => !!entry.record)
    .sort((a, b) => b.value - a.value || b.maximum - a.maximum)
    .slice(0, B30_SIZE);
  const total = sumOverPower(ranked);
  const b30 = Array.from({ length: B30_SIZE }, (_, index): OpB30ExportSlot | null => {
    const entry = ranked[index];
    if (!entry || entry.chart.constant === null) return null;
    const { chart, record } = entry;
    return {
      rank: index + 1, id: chart.id, title: chart.title, difficulty: chart.difficulty,
      constant: entry.chart.constant, coverUrl: chart.coverUrl, score: record.score, source: record.source,
      op: entry.value, maximum: entry.maximum, ...mergeScoreAchievements(record, {}),
    };
  });
  return {
    schemaVersion: 3, type: "machun1-op-b30", catalogVersion, exportedAt,
    summary: { filled: ranked.length, total, average: total / B30_SIZE }, b30,
  };
}

export interface B50Export {
  schemaVersion: 3;
  type: "machun1-b50";
  catalogVersion: string;
  exportedAt: string;
  summary: {
    filled: number;
    average: number;
    oldFilled: number;
    newFilled: number;
    oldAverage: number;
    newAverage: number;
  };
  old30: Array<B30ExportSlot | null>;
  new20: Array<B30ExportSlot | null>;
}

export function createB50Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): B50Export {
  const currentGameVersionIndex = GAME_VERSION_ORDER.findIndex(version => version === CATALOG_GAME_VERSION);
  const oldVersions = new Set<string>(GAME_VERSION_ORDER.slice(0, Math.max(0, currentGameVersionIndex)));
  const old = new Map<string, RankedScore>();
  const fresh = new Map<string, RankedScore>();
  for (const record of scores) {
    if (!isRankedScore(record)) continue;
    const key = chartKey(record);
    const chart = charts.get(key);
    if (!chart) continue;
    const version = chart.version.normalize("NFKC").trim().toUpperCase();
    if (version !== CATALOG_GAME_VERSION && !oldVersions.has(version)) continue;
    const group = version === CATALOG_GAME_VERSION ? fresh : old;
    const previous = group.get(key);
    if (!previous) group.set(key, record);
    else {
      const best = compareRatings(record, previous) < 0 ? record : previous;
      group.set(key, { ...best, ...mergeScoreAchievements(previous, record) });
    }
  }
  const oldRanked = [...old.values()].sort(compareRatings).slice(0, 30);
  const newRanked = [...fresh.values()].sort(compareRatings).slice(0, 20);
  const slots = (records: RankedScore[], count: number): Array<B30ExportSlot | null> => Array.from({ length: count }, (_, index) => {
    const record = records[index];
    return record ? { rank: index + 1, id: record.id, title: record.title, difficulty: record.difficulty,
      constant: record.constant, score: record.score, rating: record.rating,
      coverUrl: charts.get(chartKey(record))!.coverUrl, source: record.source,
      ...mergeScoreAchievements(record, {}) } : null;
  });
  const oldTotal = oldRanked.reduce((sum, record) => sum + record.rating, 0);
  const newTotal = newRanked.reduce((sum, record) => sum + record.rating, 0);
  return {
    schemaVersion: 3, type: "machun1-b50", catalogVersion, exportedAt,
    summary: { filled: oldRanked.length + newRanked.length, average: (oldTotal + newTotal) / 50,
      oldFilled: oldRanked.length, newFilled: newRanked.length, oldAverage: oldTotal / 30, newAverage: newTotal / 20 },
    old30: slots(oldRanked, 30), new20: slots(newRanked, 20),
  };
}

export function createB30Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): B30ExportV3 {
  const ranked = getB30(scores);
  const total = ranked.reduce((sum, record) => sum + record.rating, 0);
  const b30 = Array.from({ length: B30_SIZE }, (_, index): B30ExportSlot | null => {
    const record = ranked[index];
    if (!record) return null;
    return {
      rank: index + 1,
      id: record.id,
      title: record.title,
      difficulty: record.difficulty,
      constant: record.constant,
      score: record.score,
      rating: record.rating,
      coverUrl: charts.get(chartKey(record))?.coverUrl ?? "",
      source: record.source,
      ...mergeScoreAchievements(record, {}),
    };
  });

  return {
    schemaVersion: 3,
    type: "machun1-b30",
    catalogVersion,
    exportedAt,
    summary: {
      filled: ranked.length,
      average: total / B30_SIZE,
    },
    b30,
  };
}

export function createAjB30Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): AjB30Export {
  const ajScores = Array.from(scores).filter((record) => record.combo === "aj" || record.combo === "ajc");
  return { ...createB30Export(ajScores, charts, catalogVersion, exportedAt), type: "machun1-aj-b30" };
}

export interface B30CandidatesExport extends B30ExportV3 {
  candidates: Array<B30ExportSlot | null>;
}

export function createB30CandidatesExport(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
): B30CandidatesExport {
  const ranked = rankScores(scores);
  const data = createB30Export(ranked, charts, catalogVersion);
  const candidates = Array.from({ length: 20 }, (_, index): B30ExportSlot | null => {
    const record = ranked[B30_SIZE + index];
    if (!record) return null;
    return {
      rank: B30_SIZE + index + 1,
      id: record.id,
      title: record.title,
      difficulty: record.difficulty,
      constant: record.constant,
      score: record.score,
      rating: record.rating,
      coverUrl: charts.get(chartKey(record))?.coverUrl ?? "",
      source: record.source,
      ...mergeScoreAchievements(record, {}),
    };
  });
  return { ...data, candidates };
}
