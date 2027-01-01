import { afterEach, describe, expect, it, vi } from "vitest";
import type { SingleRating } from "../../types/score";
import { DEFAULT_RATE_FILTERS, rankRateCharts, selectRateCharts } from "./achievementRates";
import { chartKey } from "../../core/catalog/chartKey";
import { bundledCnCatalog, bundledJpCatalog } from "../../core/catalog";
import * as snapshot from "./chunirecSnapshot";

function makeChart(id: string) {
  return { ...bundledJpCatalog[0], id, difficulty: "MAS" as const };
}

function record(id: string, score: number, combo?: SingleRating["combo"]): SingleRating {
  return { ...makeChart(id), score, combo, rating: null, source: "manual", updatedAt: "2026-12-01T00:00:00Z" };
}

function scoreMap(...records: SingleRating[]) {
  return Object.fromEntries(records.map(score => [chartKey(score), score]));
}

describe("达成率排行", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("按所选区服的等级合并红紫黑谱，定数筛选使用该区服的数值", () => {
    const all = selectRateCharts(bundledCnCatalog, DEFAULT_RATE_FILTERS);
    expect(new Set(all.charts.map(c => c.difficulty))).toEqual(new Set(["EXP", "MAS", "ULT"]));
    expect(all.charts.every(c => c.level === "14")).toBe(true);
    expect(all.constants).toContain("14.1");
    const filter = { ...DEFAULT_RATE_FILTERS, constant: "14.0" };
    const cn = selectRateCharts(bundledCnCatalog, filter).charts.map(chartKey);
    const jp = selectRateCharts(bundledJpCatalog, filter).charts.map(chartKey);
    expect(cn).toContain("180:EXP");
    expect(jp).not.toContain("180:EXP");
    expect(cn).not.toContain("2859:MAS");
    expect(jp).toContain("2859:MAS");
  });

  it("切服时仅重置目标曲库缺少的筛选项", () => {
    const selected = { difficulty: "ULT", level: "16", constant: "16.0", metric: "aj", ascending: true } as const;
    const jp = selectRateCharts(bundledJpCatalog, selected);
    expect(jp.filters).toEqual(selected);
    expect(selectRateCharts(bundledCnCatalog, jp.filters).filters).toEqual({ ...selected, level: "", constant: "" });
  });

  it("零人达成参与排名和中位数，无样本的谱面始终排在末尾", () => {
    const charts = bundledJpCatalog.filter(c => ["2999:ULT", "2967:ULT", "2537:MAS"].includes(chartKey(c)));
    for (const ascending of [true, false]) {
      const { rows, count, median } = rankRateCharts(charts, { ...DEFAULT_RATE_FILTERS, metric: "aj", ascending });
      expect(count).toBe(2);
      expect(median).toBeCloseTo(910 / 12913 * 50);
      expect(rows[ascending ? 0 : 1].key).toBe("2967:ULT");
      expect(rows.map(row => row.rank)).toEqual([1, 2, undefined]);
      expect(rows[2].key).toBe("2999:ULT");
    }
  });

  it.each([
    ["ssPlus", 1_005_000], ["sss", 1_007_500], ["sssPlus", 1_009_000],
  ] as const)("%s 以门槛分判定，缺少统计仍计个人达成，未游玩不显示分差", (metric, minimum) => {
    const charts = ["3", "90001", "90002"].map(makeChart);
    const scores = scoreMap(record("3", minimum - 1), record("90001", minimum), record("90003", minimum));
    const { rows, count, achievedCount } = rankRateCharts(charts, { ...DEFAULT_RATE_FILTERS, metric }, scores);
    expect(count).toBe(1);
    expect(achievedCount).toBe(1);
    expect(rows.map(row => [row.score, row.achieved, row.gap])).toEqual([
      [minimum - 1, false, 1], [minimum, true, undefined], [undefined, false, undefined],
    ]);
  });

  it("AJ 和 AJC 标记均达成，高分不推断 AJ，未达成也不计算分差", () => {
    const scores = scoreMap(record("37", 1_010_000), record("49", 1_007_500, "aj"), record("65", 1_010_000, "ajc"));
    const { rows, achievedCount, recommendations } = rankRateCharts(["37", "49", "65"].map(makeChart),
      { ...DEFAULT_RATE_FILTERS, metric: "aj" }, scores);
    expect(achievedCount).toBe(2);
    expect(rows.every(row => row.gap === undefined)).toBe(true);
    expect(recommendations.map(row => row.key)).toEqual(["37:MAS"]);
  });

  it("只推荐超过半数达成且已玩未达标的谱面，前四位按原始比率及样本数排序", () => {
    const samples = [[10, 5], [10, 6], [10, 7], [20, 14], [25_001, 17_501], [10, 9], [10, 10]];
    const charts = samples.map((_, i) => makeChart(String(i)));
    vi.spyOn(snapshot, "rateCounts").mockImplementation(key => {
      const [players, ssPlus] = samples[Number(key.split(":")[0])];
      return { players, ssPlus, sss: 0, sssPlus: 0, aj: 0 };
    });
    const scores = scoreMap(...charts.slice(0, 6).map(chart => record(chart.id, 0)));
    for (const ascending of [false, true]) {
      const filters = { ...DEFAULT_RATE_FILTERS, ascending };
      const { rows, recommendations } = rankRateCharts(charts, filters, scores);
      expect(recommendations.map(row => row.chart.id)).toEqual(["5", "4", "3", "2"]);
      expect(recommendations.every(row => rows.includes(row))).toBe(true);
      expect(rankRateCharts(charts.slice(0, 2), filters, scores).recommendations.map(row => row.chart.id)).toEqual(["1"]);
    }
  });
});
