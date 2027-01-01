import type { CatalogChart } from "../../types/catalog";
import type { SingleRating } from "../../types/score";
import { GRADE_COLORS, LAMP_COLORS, scoreTier } from "../score/colors";
import { chartKey } from "./chartKey";
import { scoreGrade } from "../score/rating";
import { EMPTY_CHART_FILTERS, getAvailableChartConstants, matchesChartFilters, restoreChartFilters, type ChartFilters } from "./filters";
import { resolveChartLevelSelection } from "./levels";
import { getChartReleaseDate } from "./chartReleaseDates";

export const MAX_CONSTANT_TABLE_SELECTION = 5;
export const CONSTANT_TABLE_DIFFICULTY_ORDER = ["ULT", "MAS", "EXP", "ADV", "BAS"] as const;

export interface ConstantTableFilters extends ChartFilters {
  constants: string[];
  selectionMode?: ConstantTableSelectionMode;
}

export const DEFAULT_CONSTANT_TABLE_FILTERS: ConstantTableFilters = {
  ...EMPTY_CHART_FILTERS, constants: ["14.0"], selectionMode: "single",
};

export type ConstantTableSelectionMode = "single" | "all";

export function restoreConstantFilters(charts: readonly CatalogChart[], saved: ConstantTableFilters): ConstantTableFilters {
  const filters = restoreChartFilters(charts, saved);
  filters.level = resolveChartLevelSelection(charts, filters.difficulty, filters.level);
  const available = getAvailableChartConstants(charts, filters);
  if (saved.selectionMode === "all" && filters.level && available.length) {
    return { ...filters, selectionMode: "all", constants: available };
  }
  // Preserve an explicitly empty selection. The initial 14.0 is only valid for some levels.
  const selection = saved.selectionMode === "all" ? undefined : saved.constants?.[0];
  const constants = selection && available.includes(selection) ? [selection]
    : saved.constants?.length ? DEFAULT_CONSTANT_TABLE_FILTERS.constants.filter(value => available.includes(value)) : [];
  return { ...filters, selectionMode: "single", constants };
}

export function resolveConstantTableSelection(
  charts: readonly CatalogChart[],
  filters: ConstantTableFilters,
  mode: ConstantTableSelectionMode = filters.selectionMode ?? "single",
): string[] {
  const available = getAvailableChartConstants(charts, filters);
  if (mode === "all") return filters.level ? available : [];
  return reconcileConstantSelection(filters.constants, available);
}

export interface ConstantTableEntry {
  chart: CatalogChart & { constant: number };
  record: SingleRating | undefined;
  releaseDate: string | null;
}

export interface ConstantTableGroup {
  constant: string;
  entries: ConstantTableEntry[];
}

export type ConstantTableLamp = "unplayed" | "clear" | "fc" | "aj" | "ajc";
export const CONSTANT_TABLE_LAMP_LABELS: Record<ConstantTableLamp, string> = {
  unplayed: "未游玩", clear: "CLEAR", fc: "FULL COMBO", aj: "ALL JUSTICE", ajc: "AJC",
};

/** This table's four visual achievement groups do not change source clear lamps. */
export function constantTableLamp(record: SingleRating | undefined): ConstantTableLamp {
  return record?.combo ?? (record ? "clear" : "unplayed");
}

export function constantTableStats(entries: readonly ConstantTableEntry[]) {
  const grades: Record<string, number> = { "SSS+": 0, SSS: 0, "SS+": 0, SS: 0, "S+": 0, S: 0, below_s: 0, unplayed: 0 };
  const lamps: Record<ConstantTableLamp, number> = { ajc: 0, aj: 0, fc: 0, clear: 0, unplayed: 0 };
  for (const { record } of entries) {
    const grade = record ? scoreGrade(record.score) : "unplayed";
    grades[grade in grades ? grade : "below_s"]++;
    lamps[constantTableLamp(record)]++;
  }
  return { grades, lamps };
}

export function constantTableAppearance(record: SingleRating | undefined) {
  const tier = scoreTier(record?.score);
  const lamp = constantTableLamp(record);
  const gradeColors = GRADE_COLORS[tier];
  const lampColors = LAMP_COLORS[lamp];
  const continuous = gradeColors.background === lampColors.background;
  const sparkles = tier === "max" ? (lamp === "ajc" ? "panel" : "grade") : lamp === "ajc" ? "lamp" : undefined;
  return { tier, lamp, gradeColors, lampColors, continuous, sparkles };
}

function tenths(constant: string): number {
  if (!/^\d{1,2}\.\d$/.test(constant)) throw new Error("定数格式无效。");
  return Math.round(Number(constant) * 10);
}

export function validateConstantSelection(constants: readonly string[], availableConstants?: readonly string[]): string[] {
  if (!constants.length) throw new Error("请至少选择一个定数。");
  const values = [...new Set(constants.map(tenths))].sort((a, b) => a - b);
  const last = values[values.length - 1];
  if (values.length > MAX_CONSTANT_TABLE_SELECTION || last - values[0] >= MAX_CONSTANT_TABLE_SELECTION) {
    throw new Error("最多选择连续 5 档定数，跨度不超过 0.4。");
  }
  if (availableConstants) {
    const available = [...new Set(availableConstants.map(tenths))].sort((left, right) => left - right);
    if (values.some(value => !available.includes(value))) throw new Error("选择中包含当前条件下不存在的定数。");
    if (available.filter(value => value >= values[0] && value <= last).length !== values.length) throw new Error("定数必须按当前可用选项连续选择。");
  } else if (last - values[0] + 1 !== values.length) throw new Error("定数必须连续选择。");
  return values.map(value => (value / 10).toFixed(1));
}

export function validateConstantTableSelection(filters: ConstantTableFilters, availableConstants: readonly string[]): string[] {
  if (filters.selectionMode === "all") {
    if (!filters.level || !availableConstants.length) throw new Error("当前等级没有可选定数。");
    return [...availableConstants];
  }
  return validateConstantSelection(filters.constants, availableConstants);
}

/** Drop hidden values and fill the interval using only current options, never synthetic tenths. */
export function reconcileConstantSelection(current: readonly string[], availableConstants: readonly string[]): string[] {
  const available = new Set(availableConstants);
  const values = [...new Set(current.filter(value => available.has(value)).map(tenths))].sort((left, right) => left - right);
  if (!values.length) return [];
  // Bound recovery from stale state as well as ordinary selections.
  const windows = values.map(start => values.filter(value => value >= start && value < start + MAX_CONSTANT_TABLE_SELECTION));
  const kept = windows.sort((left, right) => right.length - left.length || left[0] - right[0])[0];
  return [...new Set(availableConstants.map(tenths))].filter(value => value >= kept[0] && value <= kept[kept.length - 1])
    .sort((left, right) => left - right).map(value => (value / 10).toFixed(1));
}

/** Selecting an endpoint fills only existing values; an unavailable gap cannot become hidden state. */
export function toggleConstantSelection(current: readonly string[], constant: string, availableConstants?: readonly string[]): string[] {
  const value = tenths(constant);
  if (availableConstants && !availableConstants.includes(constant)) throw new Error("当前筛选条件下没有这个定数。");
  if (availableConstants) current = reconcileConstantSelection(current, availableConstants);
  if (!current.length) return [(value / 10).toFixed(1)];
  const selected = validateConstantSelection(current, availableConstants);
  const values = selected.map(tenths);
  const last = values[values.length - 1];
  if (values.includes(value)) {
    if (value !== values[0] && value !== last) throw new Error("只能移除区间两端的定数，以保持连续。");
    return selected.filter(item => tenths(item) !== value);
  }
  const minimum = Math.min(value, values[0]);
  const maximum = Math.max(value, last);
  if (maximum - minimum >= MAX_CONSTANT_TABLE_SELECTION) throw new Error("最多选择连续 5 档定数，请先清空定数或缩小区间。");
  return availableConstants
    ? [...new Set(availableConstants.map(tenths))].filter(value => value >= minimum && value <= maximum)
      .sort((left, right) => left - right).map(value => (value / 10).toFixed(1))
    : Array.from({ length: maximum - minimum + 1 }, (_, index) => ((minimum + index) / 10).toFixed(1));
}

export function buildConstantTableGroups(
  charts: readonly CatalogChart[],
  scores: Readonly<Record<string, SingleRating>>,
  filters: ConstantTableFilters,
): ConstantTableGroup[] {
  const available = getAvailableChartConstants(charts, filters);
  const selected = filters.selectionMode === "all" ? (filters.level ? available : [])
    : reconcileConstantSelection(filters.constants, available);
  if (!selected.length) return [];
  const constants = validateConstantTableSelection({ ...filters, constants: selected }, available);
  const groups = new Map<string, ConstantTableEntry[]>(constants.map(constant => [constant, []]));
  for (const chart of charts) {
    const { constant } = chart;
    if (constant === null || !matchesChartFilters(chart, filters)) continue;
    groups.get(constant.toFixed(1))?.push({ chart: { ...chart, constant }, record: scores[chartKey(chart)], releaseDate: getChartReleaseDate(chart) });
  }
  return [...groups].reverse().map(([constant, entries]) => ({
    constant,
    entries: entries.sort((left, right) =>
      CONSTANT_TABLE_DIFFICULTY_ORDER.indexOf(left.chart.difficulty) - CONSTANT_TABLE_DIFFICULTY_ORDER.indexOf(right.chart.difficulty)
      || (left.releaseDate ?? "9999-12-31").localeCompare(right.releaseDate ?? "9999-12-31")
      || left.chart.id.localeCompare(right.chart.id, "en", { numeric: true })
      || chartKey(left.chart).localeCompare(chartKey(right.chart))),
  }));
}
