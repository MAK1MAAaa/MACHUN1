import { describe, expect, it } from "vitest";
import { DIFFICULTIES } from "../../../types/catalog";
import type { SingleRating } from "../../../types/score";
import { chartKey } from "../../catalog/chartKey";
import { bundledJpCatalog } from "../../catalog";
import { createMunetSongData } from "./munetExport";
import { importSourcePayload } from "../../sync/sources";
import { EMPTY_STATE } from "../../workspace/state";

function record(changes: Partial<SingleRating> = {}): SingleRating {
  return {
    id: "101", title: "本地曲名", difficulty: "MAS", constant: 13, score: 1_007_500,
    rating: 15, updatedAt: "2026-12-01T00:00:00Z", source: "manual", ...changes,
  };
}

describe("MuNET song data export", () => {
  it("uses only music fields and keeps all saved difficulties, sources and zero scores", () => {
    const records = DIFFICULTIES.map((difficulty, index) => record({
      difficulty, source: index % 2 ? "lxns" : "rin", score: index * 250_000,
    }));
    const data = createMunetSongData([...records].reverse().concat(record({ id: "9", combo: "aj", clear: "hard" })));
    expect(Object.keys(data).sort()).toEqual(["gameId", "userMusicDetailList"]);
    expect(data.gameId).toBe("SDHD");
    const [first, ...rest] = data.userMusicDetailList;
    expect(first).toEqual({
      musicId: 9, level: 3, scoreMax: 1_007_500, scoreRank: 12, isSuccess: 1, isLock: false,
      isFullCombo: true, isAllJustice: true, fullChain: 0, maxChain: 0,
      maxComboCount: 0, missCount: 0, playCount: 1, theoryCount: 0, ext1: 0,
    });
    expect(rest.map(row => [row.musicId, row.level, row.scoreMax])).toEqual(
      records.map((row, index) => [101, index, row.score]),
    );
    expect(rest[0]).toMatchObject({ isSuccess: 0, isAllJustice: false, isFullCombo: false });
  });

  it("derives the 14 grade codes from scores and keeps clear lamps independent", () => {
    const scores = [0, 500_000, 600_000, 700_000, 800_000, 900_000, 925_000, 950_000,
      975_000, 990_000, 1_000_000, 1_005_000, 1_007_500, 1_009_000];
    const rows = scores.map((score, i) => record({ id: String(i + 1), score, clear: "failed" }));
    const list = createMunetSongData(rows).userMusicDetailList;
    expect(list.map(row => row.scoreRank)).toEqual(scores.map((_, index) => index));
    expect(list.every(row => row.isSuccess === 0)).toBe(true);
  });

  it("preserves known chains and does not turn an edited AJC mark into a perfect score", () => {
    const list = createMunetSongData([
      record({ id: "1", score: 1_010_000, fullChain: "platinum" }),
      record({ id: "2", combo: "fc", fullChain: "gold" }),
      record({ id: "3", score: 1_008_000, combo: "ajc", fullChain: "fchain" }),
    ]).userMusicDetailList;
    expect(list[0]).toMatchObject({ isFullCombo: true, isAllJustice: true, fullChain: 1, theoryCount: 1 });
    expect(list[1]).toMatchObject({ isFullCombo: true, isAllJustice: false, fullChain: 2, theoryCount: 0 });
    expect(list[2]).toMatchObject({ scoreMax: 1_008_000, fullChain: 0, theoryCount: 0 });
  });

  it("lets the existing MuNET reader recover each chart and score without modifying the originals", () => {
    const charts = bundledJpCatalog.slice(0, 10);
    const rows = charts.map((chart, i) => record({ id: chart.id, difficulty: chart.difficulty, score: 980_000 + i }));
    const before = structuredClone(rows);
    const data = createMunetSongData(rows);
    const { state, report } = importSourcePayload(JSON.parse(JSON.stringify(data)), "munet", EMPTY_STATE,
      new Map(charts.map(chart => [chartKey(chart), chart])), undefined, "jp");
    expect(report.importedScores).toBe(rows.length);
    for (const row of rows) expect(state.scores[chartKey(row)].score).toBe(row.score);
    expect(rows).toEqual(before);
  });

  it("rejects empty exports and identifiers that cannot be represented as MuNET music IDs", () => {
    expect(() => createMunetSongData([])).toThrow(/没有/);
    expect(() => createMunetSongData([record({ id: "1e3" })])).toThrow(/曲目/);
  });
});
