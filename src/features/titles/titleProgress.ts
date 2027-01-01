import type { TitlePlate, CatalogChart } from "../../types/catalog";
import type { SingleRating } from "../../types/score";
import { chartKey } from "../../core/catalog/chartKey";
import { getChartReleaseDate } from "../../core/catalog/chartReleaseDates";
import { S_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "../../core/score/rating";
import { getChartLevel } from "../../core/catalog/levels";

export const TITLE_DIFFICULTIES = ["MAS", "EXP", "ADV", "BAS"] as const;
export type TitleDifficulty = (typeof TITLE_DIFFICULTIES)[number];

export interface TitleChartProgress {
  chart: CatalogChart;
  score: number | undefined;
  achieved: boolean;
}

export const TITLE_SCORE_TARGETS = {
  SPIRIT: S_SCORE_MINIMUM,
  TRIBUTE: SSS_SCORE_MINIMUM,
  LEGEND: null,
} as const;

export function buildTitleProgress(
  charts: readonly CatalogChart[],
  scores: Readonly<Record<string, SingleRating>>,
  version: string,
  plate: TitlePlate,
) {
  const versionCharts = charts.filter(chart => chart.version === version);
  const target = TITLE_SCORE_TARGETS[plate];
  const groups = TITLE_DIFFICULTIES.map(difficulty => {
    const entries: TitleChartProgress[] = versionCharts
      .filter(chart => chart.difficulty === difficulty)
      .map(chart => {
        const record = scores[chartKey(chart)];
        const achieved = target === null
          ? record?.combo === "aj" || record?.combo === "ajc"
          : !!record && record.score >= target;
        return { chart, score: record?.score, achieved };
      });
    return { difficulty, achieved: entries.filter(entry => entry.achieved).length, entries };
  }).filter(group => group.entries.length > 0);

  return {
    groups,
    earned: groups.length > 0 && groups.every(group => group.achieved === group.entries.length),
  };
}

function compareTitleCharts(left: TitleChartProgress, right: TitleChartProgress) {
  return (right.chart.constant ?? -1) - (left.chart.constant ?? -1)
    || (getChartReleaseDate(left.chart) ?? "9999-12-31").localeCompare(getChartReleaseDate(right.chart) ?? "9999-12-31")
    || left.chart.id.localeCompare(right.chart.id, "en", { numeric: true });
}

export function groupTitleChartsByProgress(entries: readonly TitleChartProgress[]) {
  const remaining: TitleChartProgress[] = [];
  const unplayed: TitleChartProgress[] = [];
  const achieved: TitleChartProgress[] = [];
  for (const entry of entries) {
    if (entry.achieved) achieved.push(entry);
    else if (entry.score === undefined) unplayed.push(entry);
    else remaining.push(entry);
  }
  // A higher score leaves a smaller gap to the shared target. LEGEND has no score target.
  remaining.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || compareTitleCharts(a, b));
  return { remaining, unplayed: unplayed.sort(compareTitleCharts), achieved: achieved.sort(compareTitleCharts) };
}

export function groupTitleChartsByLevel(entries: readonly TitleChartProgress[]) {
  const groups = new Map<string | null, TitleChartProgress[]>();
  for (const entry of entries) {
    const level = getChartLevel(entry.chart);
    const group = groups.get(level);
    if (group) group.push(entry);
    else groups.set(level, [entry]);
  }

  return Array.from(groups, ([level, charts]) => ({
    level,
    entries: charts.sort(compareTitleCharts),
  })).sort((left, right) => (right.level ?? "").localeCompare(left.level ?? "", "en", { numeric: true }));
}
