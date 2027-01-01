import { describe, expect, it } from "vitest";
import { bundledJpCatalog, catalog, catalogByKey, CATALOG_DATE, CATALOG_GAME_VERSION, CATALOG_VERSION } from "../../catalog";
import detailData from "../../../data/cn/song-chart-details.json";
import sources from "../../../data/cn/catalog-sources.json";
import archivedJpCovers from "../../../data/jp/archived-covers.json";
import { DIFFICULTIES } from "../../../types/catalog";

describe("落雪国服曲库", () => {
  it("覆盖五种常规难度，保留唯一谱面键并按歌曲 ID 复用日服曲绘", () => {
    expect(catalogByKey.size).toBe(catalog.length);
    expect(catalog).toHaveLength(sources.coverage.expectedCharts);
    expect(new Set(catalog.map(({ id }) => id)).size).toBe(sources.coverage.songs);
    for (const difficulty of DIFFICULTIES) {
      const charts = catalog.filter(chart => chart.difficulty === difficulty);
      expect(charts).toHaveLength(sources.coverage.chartsByDifficulty[difficulty]);
      expect(charts.filter(chart => chart.constant === null)).toHaveLength(sources.coverage.unknownConstantsByDifficulty[difficulty]);
    }
    const jpCovers = new Map<string, string>(Object.entries(archivedJpCovers));
    for (const { id, coverUrl } of bundledJpCatalog) jpCovers.set(id, coverUrl);
    expect(catalog.every(({ id, level, coverUrl }) => level && coverUrl === (jpCovers.get(id) ?? ""))).toBe(true);
    expect(catalogByKey.get("3:MAS")!.coverUrl).toBe("https://otoge-db.net/chunithm/jacket/d739ba44da6798a0.jpg");
    expect(catalogByKey.get("2586:MAS")!.coverUrl).toBe("https://otoge-db.net/chunithm/jacket/2274030518738fc8.jpg");
    expect(detailData).toEqual([]);
  });

  it("保留落雪标级、定数、物量和别名", () => {
    expect(catalogByKey.get("3:MAS")).toMatchObject({
      title: "B.B.K.K.B.K.K.", level: "12+", constant: 12.5, genre: "其他游戏", version: "CHUNITHM",
      bpm: 170, nickname: ["bbkkbkk", "bk"],
    });
    expect(catalogByKey.get("6:ULT")).toMatchObject({
      level: "13+", constant: 13.7, version: "CHUNITHM", notes: { total: 1640 },
    });
    expect(catalog.some(chart => chart.version === CATALOG_GAME_VERSION)).toBe(true);
    expect(CATALOG_VERSION).toBe(`LXNS-CN-${sources.gameVersion}-${CATALOG_DATE}`);
    expect(sources.songsSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(sources.aliasesSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("排除落雪从 23000 更新到 24000 后已下架曲目的全部谱面", () => {
    // Includes the 2027 launch removals and メルティランドナイトメア from the prior release.
    const removedSongIds = new Set(["515", "921", "2481", "2483", "2490", "2491", "2492", "2494", "2495", "2496", "2497", "2498", "2508"]);
    expect(catalog.filter(chart => removedSongIds.has(chart.id))).toEqual([]);
    expect(catalogByKey.get("1066:MAS")?.title).toBe("Blazing:Storm");
  });
});
