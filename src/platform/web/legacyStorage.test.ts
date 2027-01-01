import { describe, expect, it } from "vitest";
import { loadLocalState } from "./legacyStorage";

describe("browser workspace migration", () => {
  const current = "chunithm-mate-b30:v2";
  const legacy = "chunithm-mate-b30:v1";
  const saved = (schemaVersion: number, alias: string) => JSON.stringify({
    schemaVersion, scores: {}, nicknameOverrides: { "10": [alias] },
  });

  it("prefers v2 and can still read the original v1 key without changing either copy", () => {
    const entries = new Map([[legacy, saved(1, "old")], [current, saved(2, "current")]]);
    const storage = { getItem: (key: string) => entries.get(key) ?? null };
    expect(loadLocalState(storage).nicknameOverrides).toEqual({ "10": ["current"] });
    entries.delete(current);
    expect(loadLocalState(storage)).toEqual({ schemaVersion: 2, scores: {}, nicknameOverrides: { "10": ["old"] } });
    expect(entries.get(legacy)).toBe(saved(1, "old"));
  });

  it("does not replace a damaged current save with an older snapshot", () => {
    const storage = { getItem: (key: string) => key === current ? "not-json" : saved(1, "old") };
    expect(() => loadLocalState(storage)).toThrow();
  });
});
