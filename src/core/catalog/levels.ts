import type { CatalogChart, Difficulty } from "../../types/catalog";

export function getChartLevel(chart: Pick<CatalogChart, "level" | "constant">): string | null {
  if (chart.level) return chart.level;
  if (chart.constant === null) return null;
  // Old snapshots derived the level at the x.5 boundary.
  const tenths = Math.round(chart.constant * 10);
  return `${Math.floor(tenths / 10)}${tenths % 10 >= 5 ? "+" : ""}`;
}

export function levelFilterGroup(level: string | null): string | null {
  return level === "16" ? "15+" : level;
}

export function getAvailableChartLevels(charts: readonly CatalogChart[], difficulty: Difficulty | "" = ""): string[] {
  const levels = new Set<string>();
  for (const chart of charts) {
    if (difficulty && chart.difficulty !== difficulty) continue;
    const level = levelFilterGroup(getChartLevel(chart));
    if (level !== null) levels.add(level);
  }
  return [...levels].sort((left, right) =>
    Number.parseInt(left) - Number.parseInt(right) || Number(left.endsWith("+")) - Number(right.endsWith("+")));
}

export function resolveChartLevelSelection(charts: readonly CatalogChart[], difficulty: Difficulty | "", level: string): string {
  const group = levelFilterGroup(level);
  return group && getAvailableChartLevels(charts, difficulty).includes(group) ? group : "";
}
