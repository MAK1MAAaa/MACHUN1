import type { CatalogChart } from "../../types/catalog";
import type { SingleRating } from "../../types/score";
import { chartKey } from "../../core/catalog/chartKey";
import { rateCounts, type RateCounts } from "./chunirecSnapshot";
import { SS_PLUS_SCORE_MINIMUM, SSS_SCORE_MINIMUM, SSS_PLUS_SCORE_MINIMUM } from "../../core/score/rating";
import { getChartLevel } from "../../core/catalog/levels";

export const RATE_DIFFICULTIES = ["EXP", "MAS", "ULT"] as const;
export const RATE_METRICS = [
  { key: "ssPlus", label: "SS+" },
  { key: "sss", label: "SSS" },
  { key: "sssPlus", label: "SSS+" },
  { key: "aj", label: "AJ" },
] as const;
type Metric = typeof RATE_METRICS[number]["key"];
const SCORE_TARGETS = {
  ssPlus: SS_PLUS_SCORE_MINIMUM,
  sss: SSS_SCORE_MINIMUM,
  sssPlus: SSS_PLUS_SCORE_MINIMUM,
  aj: null,
};

export interface RateFilters {
  difficulty: typeof RATE_DIFFICULTIES[number] | "";
  level: string;
  constant: string;
  metric: Metric;
  ascending: boolean;
}

export const DEFAULT_RATE_FILTERS: RateFilters = {
  difficulty: "", level: "14", constant: "", metric: "ssPlus", ascending: false,
};

export interface RateRow {
  chart: CatalogChart;
  key: string;
  counts?: RateCounts;
  rank?: number;
  score?: number;
  achieved: boolean;
  gap?: number;
}

type SampledRow = RateRow & { counts: RateCounts };

const constantOf = (chart: CatalogChart) => chart.constant?.toFixed(1) ?? "?";
const levelOrder = (level: string) => parseInt(level, 10) * 2 + Number(level.endsWith("+"));

// Use the selected catalog's exact display levels, including 16 and charts awaiting a constant.
export function selectRateCharts(charts: readonly CatalogChart[], requested: RateFilters) {
  const difficulty = RATE_DIFFICULTIES.find(d => d === requested.difficulty) ?? "";
  const eligible = charts.filter(c => difficulty ? c.difficulty === difficulty : RATE_DIFFICULTIES.some(d => d === c.difficulty));
  const levels = [...new Set(eligible.map(getChartLevel).filter(l => l !== null))]
    .sort((a, b) => levelOrder(b) - levelOrder(a));
  const level = levels.includes(requested.level) ? requested.level : "";
  const group = level ? eligible.filter(c => getChartLevel(c) === level) : eligible;
  const constants = [...new Set(group.map(constantOf))].sort((a, b) => (Number(b) || 0) - (Number(a) || 0));
  const constant = constants.includes(requested.constant) ? requested.constant : "";
  const metric = RATE_METRICS.find(m => m.key === requested.metric)?.key ?? DEFAULT_RATE_FILTERS.metric;
  const filters: RateFilters = { difficulty, level, constant, metric, ascending: requested.ascending === true };
  return { filters, levels, constants, charts: constant ? group.filter(c => constantOf(c) === constant) : group };
}

export function ratePercent(counts: RateCounts, metric: Metric) {
  return counts[metric] * 100 / counts.players;
}

export function rankRateCharts(
  charts: readonly CatalogChart[],
  { metric, ascending }: RateFilters,
  scores: Readonly<Record<string, SingleRating>> = {},
) {
  const ranked: SampledRow[] = [];
  const missing: RateRow[] = [];
  const target = SCORE_TARGETS[metric];
  let achievedCount = 0;
  for (const chart of charts) {
    const key = chartKey(chart);
    const counts = rateCounts(key);
    const record = scores[key];
    const score = record?.score;
    const achieved = target === null
      ? record?.combo === "aj" || record?.combo === "ajc"
      : score !== undefined && score >= target;
    const gap = target !== null && score !== undefined && score < target ? target - score : undefined;
    if (achieved) achievedCount++;
    const row = { chart, key, score, achieved, gap };
    if (counts?.players) ranked.push({ ...row, counts });
    else missing.push(row);
  }
  // A rounded percentage can mask a difference between two ratios.
  const compare = (a: RateCounts, b: RateCounts) => a[metric] * b.players - b[metric] * a.players;
  const byRate = (asc: boolean) => (a: SampledRow, b: SampledRow) =>
    (asc ? 1 : -1) * compare(a.counts, b.counts)
    || b.counts.players - a.counts.players || a.key.localeCompare(b.key);
  ranked.sort(byRate(ascending));
  let rank = 0;
  ranked.forEach((row, index) => {
    if (!index || compare(row.counts, ranked[index - 1].counts)) rank = index + 1;
    row.rank = rank;
  });
  const count = ranked.length;
  const median = count ? (ratePercent(ranked[Math.floor((count - 1) / 2)].counts, metric)
    + ratePercent(ranked[Math.floor(count / 2)].counts, metric)) / 2 : null;
  const candidates = ranked.filter(row => row.score !== undefined && !row.achieved
    && row.counts[metric] * 2 > row.counts.players);
  if (ascending) candidates.sort(byRate(false));
  return { rows: [...ranked, ...missing], count, median, achievedCount, recommendations: candidates.slice(0, 4) };
}
