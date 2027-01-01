import { EMPTY_CHART_FILTERS, getAvailableChartConstants, matchesChartFilters, restoreChartFilters, type ChartFilters } from "../../core/catalog/filters";
import { resolveChartLevelSelection } from "../../core/catalog/levels";
import { chartKey } from "../../core/catalog/chartKey";
import { normalizeSearchText } from "../../core/catalog/search";
import { SCORE_SOURCE_LABELS } from "../../shared/ui/scoreSourceLabels";
import type { CatalogChart } from "../../types/catalog";
import type { ScoreSource, SingleRating } from "../../types/score";

export type RecordsSort = "rating-descending" | "rating-ascending"
  | "score-descending" | "score-ascending";
export type RecordsSortField = "rating" | "score";

export interface RecordsFilters extends ChartFilters {
  query: string;
  constant: string;
  includeUnplayed: boolean;
  source: ScoreSource | "";
  sort: RecordsSort;
}

export const EMPTY_RECORDS_FILTERS: RecordsFilters = {
  ...EMPTY_CHART_FILTERS,
  query: "",
  constant: "",
  includeUnplayed: true,
  source: "",
  sort: "rating-descending",
};

export function cycleRecordsSort(sort: RecordsSort, field: RecordsSortField): RecordsSort {
  return sort === `${field}-descending` ? `${field}-ascending` : `${field}-descending`;
}

export interface RecordsRow {
  chart: CatalogChart;
  record: SingleRating | undefined;
}

export function reconcileRecordsChartFilters(charts: readonly CatalogChart[], filters: RecordsFilters): RecordsFilters {
  const level = resolveChartLevelSelection(charts, filters.difficulty, filters.level);
  const next = level === filters.level ? filters : { ...filters, level };
  return next.constant && !getAvailableChartConstants(charts, next).includes(next.constant)
    ? { ...next, constant: "" } : next;
}

export function restoreRecordsFilters(charts: readonly CatalogChart[], sources: readonly ScoreSource[], saved: RecordsFilters): RecordsFilters {
  const sort = saved.sort;
  return reconcileRecordsChartFilters(charts, {
    ...restoreChartFilters(charts, saved),
    constant: saved.constant || "",
    query: typeof saved.query === "string" ? saved.query : "",
    source: saved.source && sources.includes(saved.source) ? saved.source : "",
    includeUnplayed: typeof saved.includeUnplayed === "boolean" ? saved.includeUnplayed : EMPTY_RECORDS_FILTERS.includeUnplayed,
    sort: sort === "rating-ascending" || sort === "score-ascending" || sort === "score-descending" ? sort : EMPTY_RECORDS_FILTERS.sort,
  });
}

function matchesSearch(row: RecordsRow, query: string, nicknameOverrides: Record<string, string[]>): boolean {
  if (!query) return true;
  const { chart, record } = row;
  const text = [
    chart.id, chart.title, chart.difficulty, ...chart.nickname,
    ...(nicknameOverrides[chart.id] ?? []),
    record ? SCORE_SOURCE_LABELS[record.source] : "未游玩",
  ].join(" ");
  return normalizeSearchText(text).includes(query);
}

function compareCatalogRows(left: RecordsRow, right: RecordsRow, sort: RecordsSort): number {
  // A missing score is not a zero score and always follows played charts.
  if (Boolean(left.record) !== Boolean(right.record)) return left.record ? -1 : 1;
  if (left.record && right.record) {
    const scoreDifference = left.record.score - right.record.score;
    const ascending = sort.endsWith("ascending");
    if (sort.startsWith("score-") && scoreDifference) return ascending ? scoreDifference : -scoreDifference;
    const { rating: leftRating } = left.record;
    const { rating: rightRating } = right.record;
    if (leftRating === null && rightRating !== null) return 1;
    if (leftRating !== null && rightRating === null) return -1;
    const ratingDifference = leftRating !== null && rightRating !== null ? leftRating - rightRating : 0;
    const difference = ratingDifference || scoreDifference;
    if (difference) return ascending ? difference : -difference;
  }
  return (right.chart.constant ?? 0) - (left.chart.constant ?? 0)
    || left.chart.title.localeCompare(right.chart.title, "zh-CN")
    || chartKey(left.chart).localeCompare(chartKey(right.chart));
}

export function buildRecordsRows(
  charts: readonly CatalogChart[],
  scores: Record<string, SingleRating>,
  nicknameOverrides: Record<string, string[]>,
  filters: RecordsFilters,
  order: "score" | "chart" = "score",
): RecordsRow[] {
  const query = normalizeSearchText(filters.query);
  return charts
    .filter((chart) => matchesChartFilters(chart, filters)
      && (!filters.constant || chart.constant?.toFixed(1) === filters.constant))
    .map((chart) => ({ chart, record: scores[chartKey(chart)] }))
    .filter((row) => (filters.source
      ? row.record?.source === filters.source
      : filters.includeUnplayed || row.record !== undefined)
      && matchesSearch(row, query, nicknameOverrides))
    .sort(order === "chart"
      ? (left, right) => (right.chart.constant ?? 0) - (left.chart.constant ?? 0)
        || right.chart.notes.total - left.chart.notes.total
        || left.chart.title.localeCompare(right.chart.title, "zh-CN")
      : (left, right) => compareCatalogRows(left, right, filters.sort));
}
