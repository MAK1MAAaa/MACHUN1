import { describe, expect, it } from "vitest";
import type { CatalogChart } from "../../types/catalog";
import type { LocalState } from "../../types/workspace";
import { createFullBackup, importBackup } from "./index";
import { EMPTY_STATE } from "../workspace/state";

const chart: CatalogChart = {
  id: "100",
  title: "Authoritative Title",
  difficulty: "MAS",
  constant: 14,
  genre: "ORIGINAL",
  version: "AIR PLUS",
  nickname: [],
  coverUrl: "https://example.com/100.jpg",
  bpm: 180,
  notes: { total: 1000, tap: 500, hold: 100, slide: 150, air: 200, flick: 50 },
};
const chartMap = new Map([["100:MAS", chart]]);

describe("backup import", () => {
  it("recomputes untrusted title, constant and rating", () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      catalogVersion: "old",
      exportedAt: "invalid",
      scores: [{
        id: "100",
        title: "Tampered",
        difficulty: "MAS",
        constant: 99,
        score: 1_000_000,
        rating: 999,
        updatedAt: "2026-08-03T00:00:00.000Z",
      }],
      nicknameOverrides: { "100": ["alias", "ALIAS", ""] },
    });
    const { state, report } = importBackup(raw, structuredClone(EMPTY_STATE), chartMap, "merge");
    expect(report.importedScores).toBe(1);
    expect(state.scores["100:MAS"]).toMatchObject({
      title: "Authoritative Title",
      constant: 14,
      rating: 15,
    });
    expect(state.nicknameOverrides["100"]).toEqual(["alias"]);
  });

  it("merges by high score and skips unknown charts", () => {
    const current: LocalState = {
      schemaVersion: 2,
      scores: {
        "100:MAS": {
          id: "100",
          title: chart.title,
          difficulty: "MAS",
          constant: 14,
          score: 1_005_000,
          rating: 15.5,
          updatedAt: "2026-08-03T00:00:00.000Z",
          source: "manual",
        },
      },
      nicknameOverrides: {},
    };
    const raw = JSON.stringify({
      schemaVersion: 1,
      scores: [
        { id: "100", difficulty: "MAS", score: 1_000_000 },
        { id: "999", difficulty: "MAS", score: 1_000_000 },
      ],
      nicknameOverrides: {},
    });
    const { state, report } = importBackup(raw, current, chartMap, "merge");
    expect(state.scores["100:MAS"].score).toBe(1_005_000);
    expect(report.skippedScores).toBe(2);
    expect(report.warnings).toHaveLength(1);
  });

  it("keeps the highest duplicate when replacing from a malformed backup", () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      scores: [
        { id: "100", difficulty: "MAS", score: 1_005_000 },
        { id: "100", difficulty: "MAS", score: 1_000_000 },
      ],
      nicknameOverrides: {},
    });
    const { state } = importBackup(raw, structuredClone(EMPTY_STATE), chartMap, "replace");
    expect(state.scores["100:MAS"].score).toBe(1_005_000);
  });

  it("rejects malformed JSON", () => {
    expect(() => importBackup("nope", structuredClone(EMPTY_STATE), chartMap, "merge")).toThrow("JSON");
  });

  it("restores an old localStorage object map and exports a full backup with marks and aliases", () => {
    const raw = JSON.stringify({ schemaVersion: 2, scores: { "100:MAS": { id: "100", difficulty: "MAS", score: 1_005_000, source: "rin", combo: "aj", fullChain: "gold" } }, nicknameOverrides: { "100": ["old alias"] } });
    const { state } = importBackup(raw, structuredClone(EMPTY_STATE), chartMap, "merge");
    const backup = createFullBackup(state, "test");
    expect(backup.scores).toHaveLength(1);
    expect(backup.scores[0]).toMatchObject({ source: "rin", combo: "aj", fullChain: "gold" });
    expect(backup.nicknameOverrides).toEqual({ "100": ["old alias"] });
    expect(importBackup(JSON.stringify(backup), structuredClone(EMPTY_STATE), chartMap, "replace").state).toEqual(state);
  });

  it.each(["Mate-2026-11-01-13plus", undefined])("restores legacy MATE backups with catalog version %s", catalogVersion => {
    const raw = JSON.stringify({
      schemaVersion: 2, catalogVersion,
      scores: [{ id: "100", difficulty: "MAS", score: 1_000_000, source: "lxns", constant: 99, rating: 100 }],
      nicknameOverrides: { "100": ["旧别名"] },
    });
    const { state } = importBackup(raw, EMPTY_STATE, chartMap, "replace", "jp");
    expect(state.scores["100:MAS"]).toMatchObject({ source: "lxns", constant: 14, rating: 15 });
    const exported = createFullBackup(state, "Mate-2026-12-05-all-difficulties", "jp");
    expect(exported).toMatchObject({ schemaVersion: 2, region: "jp", nicknameOverrides: { "100": ["旧别名"] } });
    expect(importBackup(JSON.stringify(exported), EMPTY_STATE, chartMap, "replace", "jp").state).toEqual(state);
  });

  it.each([
    ["untagged CN catalog", { catalogVersion: "LXNS-CN-24000-2026-12-06" }],
    ["region-tagged CN backup", { catalogVersion: "custom", region: "cn" }],
    ["contradictory metadata", { catalogVersion: "LXNS-CN-24000-2026-12-06", region: "jp" }],
  ])("rejects a %s in MATE", (_, metadata) => {
    const raw = JSON.stringify({ schemaVersion: 2, scores: [], ...metadata });
    expect(() => importBackup(raw, EMPTY_STATE, chartMap, "replace", "jp")).toThrow("备份与当前区服不匹配");
  });
});

describe("JP backup sync history", () => {
  const date = "2026-12-19T21:38:02.000Z";
  const checkpoint = { accountKey: "a".repeat(64), playDate: 15, title: chart.title, difficulty: 3, score: 1_005_000, track: 2 };
  const history = { lastSuccessAt: { otogame: date, rin: date, munet: null, lxns: null }, otogame: checkpoint };
  const state = { ...EMPTY_STATE, syncHistory: history };

  it("puts only portable sync data before scores and restores it across devices", () => {
    const raw = JSON.stringify(createFullBackup(state, "Mate-Plus", "jp"));
    expect(raw.indexOf('"syncHistory"')).toBeLessThan(raw.indexOf('"scores"'));
    expect(importBackup(raw, EMPTY_STATE, chartMap, "replace", "jp").state.syncHistory).toEqual(history);
    expect(createFullBackup(state, "LXNS-CN", "cn")).not.toHaveProperty("syncHistory");
  });

  it("drops unknown fields, invalid dates and invalid checkpoints without losing scores", () => {
    const backup = {
      schemaVersion: 2, scores: [{ id: "100", difficulty: "MAS", score: 1_006_000 }],
      syncHistory: { ...history, lastSuccessAt: { ...history.lastSuccessAt, rin: "bogus" }, token: "secret",
        otogame: { ...checkpoint, score: -1 } },
    };
    const { state: restored } = importBackup(JSON.stringify(backup), state, chartMap, "replace", "jp");
    expect(restored.syncHistory).toEqual({ lastSuccessAt: { otogame: date, munet: null, rin: null, lxns: null } });
    expect(restored.scores["100:MAS"].score).toBe(1_006_000);
  });

  it("keeps the newer marker on merge and forgets it on legacy or incomplete replacement", () => {
    const old = JSON.stringify({ schemaVersion: 1, scores: [] });
    expect(importBackup(old, state, chartMap, "merge", "jp").state.syncHistory).toEqual(history);
    expect(importBackup(old, state, chartMap, "replace", "jp").state.syncHistory?.otogame).toBeUndefined();
    const partial = JSON.stringify({ ...createFullBackup(state, "Mate", "jp"),
      scores: ["100", "999"].map(id => ({ id, difficulty: "MAS", score: 1_005_000 })) });
    expect(importBackup(partial, state, chartMap, "replace", "jp").state.syncHistory?.otogame).toBeUndefined();
  });
});
