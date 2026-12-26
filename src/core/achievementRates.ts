import type { CatalogChart, SingleRating } from "../types";
import { chartKey } from "./b30";
import { rateCounts, type RateCounts } from "./chunirecSnapshot";
import { SSS_PLUS_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "./rating";
import { getChartLevel } from "./recordsView";

export const RATE_DIFFICULTIES = ["EXP", "MAS", "ULT"] as const;
export const RATE_METRICS = [
  { key: "ssPlus", label: "SS+" },
  { key: "sss", label: "SSS" },
  { key: "sssPlus", label: "SSS+" },
  { key: "aj", label: "AJ" },
] as const;
type Metric = typeof RATE_METRICS[number]["key"];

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
}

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

export function rankRateCharts(charts: readonly CatalogChart[], { metric, ascending }: RateFilters) {
  const ranked: (RateRow & { counts: RateCounts })[] = [];
  const missing: RateRow[] = [];
  for (const chart of charts) {
    const key = chartKey(chart);
    const counts = rateCounts(key);
    if (counts?.players) ranked.push({ chart, key, counts });
    else missing.push({ chart, key });
  }
  // A rounded percentage can mask a difference between two ratios.
  const compare = (a: RateCounts, b: RateCounts) => a[metric] * b.players - b[metric] * a.players;
  ranked.sort((a, b) => (ascending ? 1 : -1) * compare(a.counts, b.counts)
    || b.counts.players - a.counts.players || a.key.localeCompare(b.key));
  let rank = 0;
  ranked.forEach((row, index) => {
    if (!index || compare(row.counts, ranked[index - 1].counts)) rank = index + 1;
    row.rank = rank;
  });
  const count = ranked.length;
  const median = count ? (ratePercent(ranked[Math.floor((count - 1) / 2)].counts, metric)
    + ratePercent(ranked[Math.floor(count / 2)].counts, metric)) / 2 : null;
  return { rows: [...ranked, ...missing], count, median };
}

const METRIC_SCORES = { ssPlus: 1_005_000, sss: SSS_SCORE_MINIMUM, sssPlus: SSS_PLUS_SCORE_MINIMUM } as const;

export type RateStanding = { state: "unplayed" } | { state: "achieved" } | { state: "missed"; gap: number | null };

/** The player's own result against a community metric. AJ has no score gap to report. */
export function rateStanding(record: SingleRating | undefined, metric: Metric): RateStanding {
  if (!record) return { state: "unplayed" };
  if (metric === "aj") {
    return record.combo === "aj" || record.combo === "ajc" ? { state: "achieved" } : { state: "missed", gap: null };
  }
  const gap = METRIC_SCORES[metric] - record.score;
  return gap <= 0 ? { state: "achieved" } : { state: "missed", gap };
}

/** Charts that at least half of the sampled players have cleared at this metric and the player has not. */
export function majorityTargets(rows: readonly RateRow[], metric: Metric, scores: Readonly<Record<string, SingleRating>>) {
  return rows.flatMap(({ chart, key, counts }) => {
    const standing = rateStanding(scores[key], metric);
    const percent = counts ? ratePercent(counts, metric) : 0;
    return percent >= 50 && standing.state !== "achieved" ? [{ chart, key, percent, standing }] : [];
  }).sort((left, right) => right.percent - left.percent);
}
