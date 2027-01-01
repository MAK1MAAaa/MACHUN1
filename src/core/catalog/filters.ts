import { isDifficulty, type CatalogChart, type Difficulty } from "../../types/catalog";
import { getAvailableChartLevels, getChartLevel, levelFilterGroup } from "./levels";
import { compareGameVersions } from "./versions";

export interface ChartFilters {
  difficulty: Difficulty | "";
  level: string;
  genre: string;
  version: string;
}

export const EMPTY_CHART_FILTERS: ChartFilters = {
  difficulty: "", level: "", genre: "", version: "",
};

export function restoreChartFilters(charts: readonly CatalogChart[], saved: ChartFilters): ChartFilters {
  const difficulty: ChartFilters["difficulty"] = isDifficulty(saved.difficulty) && charts.some(c => c.difficulty === saved.difficulty)
    ? saved.difficulty : "";
  return {
    difficulty,
    level: saved.level,
    genre: charts.some(c => c.genre === saved.genre) ? saved.genre : "",
    version: charts.some(c => c.version === saved.version) ? saved.version : "",
  };
}

export function matchesChartFilters(chart: CatalogChart, filters: ChartFilters): boolean {
  return (!filters.difficulty || chart.difficulty === filters.difficulty)
    && (!filters.level || levelFilterGroup(getChartLevel(chart)) === levelFilterGroup(filters.level))
    && (!filters.genre || chart.genre === filters.genre)
    && (!filters.version || chart.version === filters.version);
}

export function getChartFilterOptions(charts: readonly CatalogChart[]): {
  levels: string[];
  constants: string[];
  genres: string[];
  versions: string[];
} {
  return {
    levels: getAvailableChartLevels(charts),
    constants: getAvailableChartConstants(charts, EMPTY_CHART_FILTERS),
    genres: [...new Set(charts.map((chart) => chart.genre))].sort((left, right) => left.localeCompare(right, "en")),
    versions: [...new Set(charts.map((chart) => chart.version))].sort(compareGameVersions),
  };
}

/** The constant itself is excluded so choosing one value cannot hide the others. */
export function getAvailableChartConstants(
  charts: readonly CatalogChart[],
  filters: ChartFilters,
): string[] {
  const constants = new Set<string>();
  for (const chart of charts) {
    if (chart.constant !== null && matchesChartFilters(chart, filters)) constants.add(chart.constant.toFixed(1));
  }
  return [...constants].sort((left, right) => Number(left) - Number(right));
}
