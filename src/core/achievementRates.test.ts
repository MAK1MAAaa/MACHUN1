import { describe, expect, it } from "vitest";
import { DEFAULT_RATE_FILTERS, rankRateCharts, selectRateCharts } from "./achievementRates";
import { chartKey } from "./b30";
import { bundledCnCatalog, bundledJpCatalog } from "./catalog";

describe("达成率排行", () => {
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
});
