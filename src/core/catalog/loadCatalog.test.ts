import { describe, expect, it } from "vitest";
import { validateCatalog } from "./loadCatalog";

describe("catalog validation", () => {
  it("rejects invalid and duplicate chart data", () => {
    expect(() => validateCatalog([{ id: "1", title: "A", difficulty: "MAS", constant: 13.9, nickname: [], coverUrl: "http://invalid" }])).toThrow();
    const duplicate = {
      id: "1",
      title: "A",
      difficulty: "MAS",
      constant: 14,
      genre: "ORIGINAL",
      version: "AIR PLUS",
      nickname: [],
      coverUrl: "https://example.com/a.jpg",
      bpm: 180,
      notes: { total: 1000, tap: 500, hold: 100, slide: 150, air: 200, flick: 50 },
    };
    expect(() => validateCatalog([duplicate, duplicate])).toThrow("重复谱面");
    expect(validateCatalog([{ ...duplicate, constant: 13 }])).toHaveLength(1);
    expect(validateCatalog([{ ...duplicate, constant: 13.9 }])).toHaveLength(1);
    expect(validateCatalog([{ ...duplicate, constant: 12.9 }])).toHaveLength(1);
    expect(validateCatalog([{ ...duplicate, difficulty: "BAS", level: "3", constant: null }])).toHaveLength(1);
    expect(() => validateCatalog([{ ...duplicate, constant: null }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, level: "?" }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, constant: 0 }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, difficulty: "WE" }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, genre: " " }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, version: "" }])).toThrow("无效谱面");
  });
});
