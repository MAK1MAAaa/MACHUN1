import { describe, expect, it } from "vitest";
import type { CatalogChart, Difficulty } from "../../types/catalog";
import type { SingleRating } from "../../types/score";
import { chartKey } from "../catalog/chartKey";
import { createOpB30Export } from "./b30Export";
import { bundledCnCatalog } from "../catalog";

function chart(id: string, difficulty: Difficulty, constant: number | null): CatalogChart {
  return { ...bundledCnCatalog[0], id, title: "Song " + id, difficulty, constant, coverUrl: id + ".jpg" };
}

function record(chart: CatalogChart, score: number, combo?: SingleRating["combo"]): SingleRating {
  return { ...chart, score, combo, rating: null, source: "lxns", updatedAt: "2026-12-01T00:00:00Z" };
}

function scores(...records: SingleRating[]) {
  return Object.fromEntries(records.map(item => [chartKey(item), item]));
}

describe("OP B30 图片数据", () => {
  it("按歌曲取含加成的最高 OP，理论值取该曲最高定数，排除无定数、未玩及下架曲", () => {
    const master = chart("1", "MAS", 14.8);
    const ultima = chart("1", "ULT", 15.1);
    const unknown = chart("2", "EXP", null);
    const data = createOpB30Export(scores(
      record(ultima, 1_006_500), record(master, 1_007_500, "aj"),
      record(unknown, 1_010_000), record(chart("4", "MAS", 16), 1_010_000),
    ), [ultima, master, unknown, chart("3", "MAS", 15)], "test");
    expect(data.type).toBe("machun1-op-b30");
    expect(data.b30[0]).toMatchObject({
      rank: 1, id: "1", title: "Song 1", difficulty: "MAS", constant: 14.8, score: 1_007_500,
      op: 85, maximum: 90.5, coverUrl: "1.jpg", source: "lxns", combo: "aj",
    });
    expect(data.b30.slice(1)).toEqual(Array(29).fill(null));
    expect(data.summary).toMatchObject({ filled: 1, total: 85, average: 85 / 30 });
  });

  it("保留低难度和零贡献成绩，同 OP 时先比理论值，再保留曲库顺序", () => {
    const charts = [chart("3", "ADV", 8), chart("2", "ADV", 8), chart("1", "ULT", 9), chart("4", "BAS", 3)];
    const data = createOpB30Export(scores(
      record(charts[1], 1_007_500), record(charts[0], 1_007_500), record(charts[2], 1_000_000), record(charts[3], 123),
    ), charts, "test");
    expect(data.b30.slice(0, 4).map(slot => [slot?.id, slot?.op])).toEqual([
      ["1", 50], ["3", 50], ["2", 50], ["4", 0],
    ]);
  });

  it("末位按未截断 OP 比较，汇总只计入榜的 30 首", () => {
    const charts = Array.from({ length: 31 }, (_, i) => chart(String(i + 1), "MAS", 14));
    const records = charts.map((item, i) => record(item, i < 29 ? 1_010_000 : i === 29 ? 1_007_500 : 1_007_501));
    const data = createOpB30Export(scores(...records), charts, "test");
    expect(data.b30).toHaveLength(30);
    expect(data.b30[29]).toMatchObject({ rank: 30, id: "31" });
    expect(data.summary.filled).toBe(30);
    expect(data.summary.total).toBeCloseTo(2545.0015, 8);
    expect(data.summary.average).toBeCloseTo(2545.0015 / 30, 8);
  });
});
