import { describe, expect, it } from "vitest";
import sources from "../data/catalog-sources.json";
import type { CatalogChart, SingleRating } from "../types";
import { chartKey } from "./b30";
import { bundledCnCatalog, bundledJpCatalog } from "./catalog";
import { buildOverPower, calculateOverPower, projectOverPower } from "./overPower";

describe("国服单谱 OVER POWER", () => {
  it.each([
    [499_999, 0], [500_000, 0], [650_000, 13], [800_000, 26], [900_000, 52],
    [925_000, 62], [975_000, 77], [975_001, 77.0002], [990_000, 80],
    [1_000_000, 82], [1_005_000, 84.5], [1_007_500, 87], [1_009_000, 89.25],
    [1_009_999, 90.7485],
  ])("按分数 %i 计算未截断的基础值", (score, expected) => {
    expect(calculateOverPower(score, 15.4).scorePower).toBeCloseTo(expected, 8);
  });

  it("S 起计算连击奖励，满分自动认定 AJC", () => {
    expect(calculateOverPower(900_000, 2, "fc").value).toBe(0);
    expect(calculateOverPower(974_999, 15.4, "aj").bonus).toBe(0);
    expect(calculateOverPower(975_000, 15.4, "fc").value).toBe(77.5);
    expect(calculateOverPower(1_009_540, 15.4, "aj").value).toBeCloseTo(91.06);
    expect(calculateOverPower(1_010_000, 15.4)).toEqual({
      scorePower: 90.75, bonus: 1.25, value: 92, maximum: 92,
    });
  });
});

const master: CatalogChart = {
  ...bundledCnCatalog[0], id: "1", difficulty: "MAS", constant: 15.4, version: "NEW", level: "15",
};
const expert: CatalogChart = { ...master, difficulty: "EXP", constant: 14.8, level: "15" };
const ultima: CatalogChart = { ...master, id: "2", difficulty: "ULT", constant: 16, level: "16", version: "OLD" };

function record(chart: CatalogChart, score: number): SingleRating {
  return { ...chart, score, rating: null, source: "manual", updatedAt: "2026-01-01T00:00:00Z" };
}

describe("国服 OVER POWER 模拟", () => {
  it("分别保留历史最高分和最好标记，单次结果独立显示", () => {
    const previous = { ...record(master, 1_007_500), combo: "fc" as const };
    const [entry] = buildOverPower([master], { [chartKey(master)]: previous }).entries;
    const lower = projectOverPower(entry, master, previous, 1_000_000, "aj");
    expect(lower.trial.value).toBe(83);
    expect(lower.gain).toBe(0.5);
    const higher = projectOverPower(entry, master, previous, 1_007_501);
    expect(higher.trial.bonus).toBe(0);
    expect(higher.gain).toBe(0.0015);
    expect(entry.value).toBe(87.5);
  });

  it("另一难度超过当前入选谱面后才产生净增量", () => {
    const scores = { [chartKey(expert)]: record(expert, 1_010_000) };
    const [entry] = buildOverPower([master, expert], scores).entries;
    expect(projectOverPower(entry, master, undefined, 1_007_500).gain).toBe(0);
    expect(projectOverPower(entry, master, undefined, 1_010_000).gain).toBe(3);
  });
});

describe("OVER POWER 汇总", () => {
  it("同一成绩按当前区服的定数计算贡献和理论值，不沿用成绩中的旧定数", () => {
    const key = "2739:MAS";
    const cn = bundledCnCatalog.find(chart => chartKey(chart) === key)!;
    const jp = bundledJpCatalog.find(chart => chartKey(chart) === key)!;
    const scores = { [key]: record(cn, 1_007_500) };
    expect(buildOverPower([cn], scores)).toMatchObject({ value: 87.5, maximum: 92.5 });
    expect(buildOverPower([jp], scores)).toMatchObject({ value: 88, maximum: 93 });
    const missing = bundledJpCatalog.find(chart => chartKey(chart) === "160:MAS")!;
    expect(buildOverPower([missing], { "160:MAS": record(missing, 1_010_000) }).entries).toHaveLength(0);
  });

  it("按曲取最高实得值和独立的理论上限，忽略已下架成绩和无定数谱面", () => {
    const scores = {
      [chartKey(master)]: record(master, 975_000),
      [chartKey(expert)]: record(expert, 1_010_000),
      [chartKey(ultima)]: record(ultima, 1_010_000),
    };
    const charts = [master, expert, { ...ultima, constant: null }];
    const result = buildOverPower(charts, scores);
    expect(result).toMatchObject({ value: 89, maximum: 92, played: 1 });
    expect(result.entries).toEqual([{
      chart: expert, record: scores[chartKey(expert)], value: 89, maximum: 92, charts: [expert, master],
    }]);
  });

  it("指定版本未游玩时取最高定数，零贡献的游玩仍然计数", () => {
    const charts = [expert, master, ultima];
    const result = buildOverPower(charts, {}, { field: "version", value: "NEW" });
    expect(result).toMatchObject({ value: 0, maximum: 92, played: 0 });
    expect(result.entries[0].chart).toBe(master);
    const played = buildOverPower(charts, { [chartKey(expert)]: record(expert, 123) }, { field: "version", value: "NEW" });
    expect(played.played).toBe(1);
    expect(played.entries[0].chart).toBe(expert);
  });

  it("按实际等级选谱后再取每首最高值，16 与 15+ 分开计算", () => {
    const charts = [master, expert, ultima, { ...master, id: "3", constant: 15.8, level: "15+" }];
    const result = buildOverPower(charts, {}, { field: "level", value: "15" });
    expect(result.entries.map(entry => entry.charts)).toEqual([[expert, master]]);
    expect(result.maximum).toBe(92);
    expect(buildOverPower(charts, {}, { field: "level", value: "15+" }).maximum).toBe(94);
    expect(buildOverPower(charts, {}, { field: "level", value: "16" }).maximum).toBe(95);
  });

  it("按版本或分类筛选不会重复计入常规谱与 ULT，也不会混入范围外的成绩", () => {
    const black = { ...master, difficulty: "ULT" as const, constant: 15.8, level: "15+" };
    const other = { ...ultima, genre: "其他分类" };
    const charts = [master, black, other];
    const scores = {
      [chartKey(master)]: record(master, 1_010_000),
      [chartKey(black)]: record(black, 975_000),
      [chartKey(other)]: record(other, 1_010_000),
    };
    const combined = buildOverPower(charts, scores, { field: "version", value: "NEW" });
    expect(combined).toMatchObject({ value: 92, maximum: 94, played: 1 });
    expect(combined.entries[0].charts).toEqual([master, black]);
    expect(buildOverPower(charts, scores, { field: "genre", value: master.genre })).toEqual(combined);
    expect(buildOverPower(charts, scores, { field: "genre", value: other.genre }))
      .toMatchObject({ value: 95, maximum: 95, played: 1 });
    expect(buildOverPower(charts, scores, { field: "genre", value: "" })).toEqual(buildOverPower(charts, scores));
    expect(buildOverPower(charts, scores, { field: "level", value: "15+" }))
      .toMatchObject({ value: 79, maximum: 94, entries: [{ charts: [black] }] });
  });

  it("同等级的 ULT 与常规谱只计最高 OP，试算另一张谱只增加超出部分", () => {
    const black = { ...master, difficulty: "ULT" as const, constant: 15.3 };
    const scores = { [chartKey(master)]: record(master, 975_000), [chartKey(black)]: record(black, 1_010_000) };
    const result = buildOverPower([master, black], scores, { field: "level", value: "15" });
    expect(result).toEqual(buildOverPower([master, black], scores));
    expect(result).toMatchObject({
      played: 1, value: 91.5, maximum: 92, entries: [{ chart: black, charts: [master, black] }],
    });
    expect(projectOverPower(result.entries[0], master, scores[chartKey(master)], 1_010_000).gain).toBe(0.5);
  });

  it("核对内置国服曲库的理论总值", () => {
    const result = buildOverPower(bundledCnCatalog, {});
    const highest = new Map<string, number>();
    for (const { id, constant } of bundledCnCatalog) {
      if (constant !== null) highest.set(id, Math.max(highest.get(id) ?? 0, constant));
    }
    expect(result.entries).toHaveLength(sources.coverage.songs);
    expect(result.maximum).toBe([...highest.values()].reduce((sum, constant) => sum + (constant + 3) * 5, 0));
  });
});
