import { describe, expect, it } from "vitest";
import snapshot from "../../data/chunirec-rates.json";
import { chartKey } from "../../core/catalog/chartKey";
import { bundledCnCatalog, bundledJpCatalog } from "../../core/catalog";
import { rateCounts, rateSource } from "./chunirecSnapshot";

describe("chunirec MAT 离线样本", () => {
  it("两服共享同一份统计，保留日服已移除的国服谱面", () => {
    expect(rateSource).toEqual({ name: "chunirec", version: "MAT", date: "2026-12-16" });
    const cn = bundledCnCatalog.map(chartKey).filter(key => rateCounts(key));
    const jp = bundledJpCatalog.map(chartKey).filter(key => rateCounts(key));
    const keys = new Set([...cn, ...jp]);
    expect(cn).toHaveLength(2947);
    expect(jp).toHaveLength(3264);
    expect(keys.size).toBe(3287);
    expect(keys).toEqual(new Set(Object.keys(snapshot.charts)));
    expect(cn).toContain("2586:ULT");
    expect(jp).not.toContain("2586:ULT");
  });

  it("按达标人数读取，区分零人达成、定数待定和暂无统计", () => {
    expect(rateCounts("2537:MAS")).toEqual({ players: 12913, ssPlus: 7673, sss: 5685, sssPlus: 2383, aj: 910 });
    expect(rateCounts("2967:ULT")?.aj).toBe(0);
    expect(rateCounts("3003:MAS")?.players).toBeGreaterThan(0);
    expect(rateCounts("2999:ULT")).toBeUndefined();
    expect(rateCounts("2537:ADV")).toBeUndefined();
  });

  it("各分数档累积人数依次递减，所有计数均在样本范围内", () => {
    const invalid = Object.entries(snapshot.charts).filter(([key, row]) => {
      const [players, ssPlus, sss, sssPlus, aj] = row;
      return !/^\d+:(EXP|MAS|ULT)$/.test(key) || row.length !== 5 || !row.every(Number.isSafeInteger)
        || !(players > 0 && players >= ssPlus && ssPlus >= sss && sss >= sssPlus && sssPlus >= 0
          && players >= aj && aj >= 0);
    });
    expect(invalid).toEqual([]);
  });

  it("共享统计的同一谱面采用相同的本地判定物量和分类", () => {
    const jp = new Map(bundledJpCatalog.map(chart => [chartKey(chart), chart.notes]));
    const shared = bundledCnCatalog.filter(chart => rateCounts(chartKey(chart)) && jp.has(chartKey(chart)));
    expect(shared).toHaveLength(2924);
    for (const chart of shared) expect(jp.get(chartKey(chart)), chartKey(chart)).toEqual(chart.notes);
    expect(jp.get("2120:MAS")).toEqual({ total: 1960, tap: 968, hold: 208, slide: 329, air: 284, flick: 171 });
  });
});
