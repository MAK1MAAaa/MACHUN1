import { DIFFICULTIES, type CatalogChart } from "../../types/catalog";
import type { ComboStatus, SingleRating } from "../../types/score";
import { chartKey } from "../catalog/chartKey";
import { SCORE_MAX, S_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "./rating";
import { getChartLevel } from "../catalog/levels";
import { mergeScoreAchievements } from "./achievements";

export interface OverPowerFilter {
  field: "version" | "genre" | "level";
  value: string;
}

export interface OverPowerEntry {
  chart: CatalogChart;
  record: SingleRating | undefined;
  value: number;
  maximum: number;
  charts: CatalogChart[];
}

// 国服 OP 在 AA 单独设锚点，SSS 以上继续线性增长，全程不截断单曲 Rating。
function scoreContribution(score: number, constant: number): number {
  if (score < 500_000) return 0;
  if (score < 800_000) return (constant - 5) * 2.5 * (score - 500_000) / 300_000;
  if (score < 900_000) return (constant - 5) * 2.5 * (score - 700_000) / 100_000;
  if (score < 925_000) return (constant - 5) * 5 + (score - 900_000) / 2_500;
  if (score < S_SCORE_MINIMUM) return (constant - 3) * 5 + (score - 925_000) * 3 / 10_000;
  if (score < 1_000_000) return constant * 5 + (score - S_SCORE_MINIMUM) / 5_000;
  if (score < 1_005_000) return (constant + 1) * 5 + (score - 1_000_000) / 2_000;
  if (score < SSS_SCORE_MINIMUM) return (constant + 1.5) * 5 + (score - 1_005_000) / 1_000;
  return (constant + 2) * 5 + (score - SSS_SCORE_MINIMUM) * 0.0015;
}

export function calculateOverPower(score: number, constant: number, combo?: ComboStatus) {
  if (!Number.isInteger(score) || score < 0 || score > SCORE_MAX) {
    throw new RangeError(`分数必须是 0 到 ${SCORE_MAX} 之间的整数`);
  }
  if (!Number.isFinite(constant) || constant <= 0) throw new RangeError("谱面定数必须是正数");

  const scorePower = Math.max(0, scoreContribution(score, constant));
  let bonus = 0;
  if (score === SCORE_MAX) bonus = 1.25;
  else if (score >= S_SCORE_MINIMUM && combo) bonus = combo === "fc" ? 0.5 : 1;
  return { scorePower, bonus, value: scorePower + bonus, maximum: constant * 5 + 15 };
}

// 定数精确到一位小数，最小分值步长为 0.25 / 300000。以整数求和避免总值截位误差。
const OP_SCALE = 1_200_000;

const decimal = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatOp(value: number) {
  return decimal.format(Math.floor(value * 100 + 1e-8) / 100);
}

export function sumOverPower(entries: readonly OverPowerEntry[]) {
  return entries.reduce((sum, entry) => sum + Math.round(entry.value * OP_SCALE), 0) / OP_SCALE;
}

export function projectOverPower(
  entry: OverPowerEntry,
  chart: CatalogChart,
  record: SingleRating | undefined,
  score: number,
  combo?: ComboStatus,
) {
  if (chart.constant === null) throw new RangeError("缺少谱面定数");
  const trial = calculateOverPower(score, chart.constant, combo);
  const bestScore = Math.max(score, record?.score ?? 0);
  const best = mergeScoreAchievements(record ?? {}, { combo });
  const projected = calculateOverPower(bestScore, chart.constant, best.combo);
  const gain = Math.max(0, Math.round((projected.value - entry.value) * OP_SCALE)) / OP_SCALE;
  return { trial, gain };
}

export function buildOverPower(
  charts: readonly CatalogChart[],
  scores: Record<string, SingleRating>,
  filter?: OverPowerFilter,
) {
  const groups = new Map<string, OverPowerEntry>();
  for (const chart of charts) {
    if (chart.constant === null || chart.constant <= 0) continue;
    if (filter?.value) {
      const fieldValue = filter.field === "level" ? getChartLevel(chart) : chart[filter.field];
      if (fieldValue !== filter.value) continue;
    }
    const record = scores[chartKey(chart)];
    const { value, maximum } = calculateOverPower(record?.score ?? 0, chart.constant, record?.combo);
    const entry = groups.get(chart.id);
    if (!entry) {
      groups.set(chart.id, { chart, record, value, maximum, charts: [chart] });
      continue;
    }

    entry.charts.push(chart);
    if (record ? !entry.record || value > entry.value : !entry.record && maximum > entry.maximum) {
      entry.chart = chart;
      entry.record = record;
      entry.value = value;
    }
    entry.maximum = Math.max(entry.maximum, maximum);
  }

  const entries = [...groups.values()];
  let maximum = 0;
  let played = 0;
  for (const entry of entries) {
    entry.charts.sort((a, b) => DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty));
    maximum += entry.maximum;
    if (entry.record) played++;
  }
  return { entries, value: sumOverPower(entries), maximum, played };
}
