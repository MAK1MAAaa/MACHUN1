import { describe, expect, it } from "vitest";
import snapshot from "../data/chunirec-rates.json";
import { chartKey } from "./b30";
import { bundledCnCatalog, bundledJpCatalog } from "./catalog";
import { noteDifference, rateCounts, rateSource } from "./chunirecSnapshot";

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

  it("仅标记两服物量存在差异的谱面，国服在前", () => {
    const jp = new Map(bundledJpCatalog.map(chart => [chartKey(chart), chart.notes.total]));
    const differences: Record<string, number[]> = {};
    for (const chart of bundledCnCatalog) {
      const key = chartKey(chart);
      const total = jp.get(key);
      if (rateCounts(key) && total !== undefined && chart.notes.total !== total) {
        differences[key] = [chart.notes.total, total];
      }
    }
    expect(Object.keys(differences)).toHaveLength(11);
    expect(snapshot.noteTotalsCNJP).toEqual(differences);
    expect(noteDifference("2120:MAS")).toEqual([1960, 2358]);
    expect(noteDifference("2537:MAS")).toBeUndefined();
  });
});
