import { describe, expect, it } from "vitest";
import { bundledCnCatalog, bundledJpCatalog } from "./catalog";
import jpSources from "../data/jp/catalog-sources.json";
import { AJ_HIGH, AJ_LOW, ajScore, justiceRange, scoreTolerance, TOLERANCE_DIFFICULTIES } from "./scoreTolerance";

describe("score tolerance", () => {
  it("reserves JUSTICE before calculating independent ATTACK and MISS maxima", () => {
    expect(justiceRange(2000)).toEqual({ min: 20, max: 60 });
    expect(ajScore(2000, 40)).toBe(1_009_800);
    expect(scoreTolerance(2000, 60)).toEqual({ sss: { attack: 8, miss: 4 }, sssPlus: { attack: 2, miss: 1 } });
    expect(scoreTolerance(2000, 20)).toEqual({ sss: { attack: 9, miss: 4 }, sssPlus: { attack: 3, miss: 1 } });
  });

  it("distinguishes zero remaining mistakes from missing a threshold", () => {
    expect(scoreTolerance(2000, 40, 1).sssPlus?.attack).toBe(1);
    expect(scoreTolerance(2000, 48, 1).sssPlus?.attack).toBe(1);
    expect(scoreTolerance(2000, 49, 1).sssPlus?.attack).toBe(0);
    expect(scoreTolerance(2000, 99, 1).sssPlus).toEqual({ attack: 0, miss: 0 });
    expect(scoreTolerance(2000, 100, 1).sssPlus).toBeNull();
    expect(scoreTolerance(2000, 500).sss?.miss).toBe(0);
    expect(scoreTolerance(2000, 501).sss).toBeNull();
  });

  it("includes AJ scores with a fractional part above the displayed upper bound", () => {
    expect(ajScore(2020, 20)).toBe(1_009_900);
    expect(justiceRange(2020)).toEqual({ min: 20, max: 60 });
  });

  it("tracks missing totals separately from charts with known totals and unknown constants", () => {
    const missing = (charts: typeof bundledJpCatalog) => charts
      .filter(c => TOLERANCE_DIFFICULTIES.includes(c.difficulty) && !c.notes.total)
      .map(c => `${c.id}:${c.difficulty}`).sort();
    expect(missing(bundledCnCatalog)).toEqual([]);
    expect(missing(bundledJpCatalog)).toEqual(jpSources.matePlusMetadata.missingNoteTotals.filter(key => /:(EXP|MAS|ULT)$/.test(key)).sort());
  });

  it("matches direct judgement scoring at both limits for every supported note total", () => {
    const charts = [...bundledCnCatalog, ...bundledJpCatalog].filter(chart =>
      TOLERANCE_DIFFICULTIES.includes(chart.difficulty) && chart.notes.total > 0);
    expect(new Set(charts.map(chart => chart.difficulty))).toEqual(new Set(["EXP", "MAS", "ULT"]));
    for (const total of new Set(charts.map(chart => chart.notes.total))) {
      const score = (j: number, a = 0, m = 0) =>
        Math.floor(((total - j - a - m) * 1_010_000 + j * 1_000_000 + a * 500_000) / total);
      const { min, max } = justiceRange(total);
      expect(min).toBeLessThanOrEqual(max);
      expect(score(min - 1)).toBeGreaterThan(AJ_HIGH);
      expect(score(min)).toBeLessThanOrEqual(AJ_HIGH);
      expect(score(max)).toBeGreaterThanOrEqual(AJ_LOW);
      expect(score(max + 1)).toBeLessThan(AJ_LOW);
      for (const justice of [min, max]) {
        const limits = scoreTolerance(total, justice);
        for (const [grade, target] of [["sss", 1_007_500], ["sssPlus", 1_009_000]] as const) {
          const { attack, miss } = limits[grade]!;
          expect(score(justice, attack)).toBeGreaterThanOrEqual(target);
          expect(score(justice, attack + 1)).toBeLessThan(target);
          expect(score(justice, 0, miss)).toBeGreaterThanOrEqual(target);
          expect(score(justice, 0, miss + 1)).toBeLessThan(target);
        }
      }
    }
  });
});
