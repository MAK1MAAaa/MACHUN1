import { describe, expect, it } from "vitest";
import { bundledCnCatalog, bundledJpCatalog } from "./catalog";
import jpSources from "../data/jp/catalog-sources.json";
import { AJ_HIGH, AJ_LOW, ajScore, justiceRange, scoreTolerance, TOLERANCE_DIFFICULTIES } from "./scoreTolerance";

describe("score tolerance", () => {
  it("reserves JUSTICE before calculating ATTACK limits for TiamaT:F minor EXP", () => {
    expect(justiceRange(2587)).toEqual({ min: 26, max: 77 });
    expect(scoreTolerance(2587, 77)).toEqual({ sss: 11, sssPlus: 3 });
    expect(scoreTolerance(2587, 26)).toEqual({ sss: 12, sssPlus: 4 });
    expect(scoreTolerance(2587, 0)).toEqual({ sss: 12, sssPlus: 5 });
  });

  it("distinguishes zero remaining mistakes from missing a threshold", () => {
    expect(scoreTolerance(2000, 149).sssPlus).toBe(1);
    expect(scoreTolerance(2000, 150).sssPlus).toBe(0);
    expect(scoreTolerance(2000, 200).sssPlus).toBe(0);
    expect(scoreTolerance(2000, 201).sssPlus).toBeNull();
    expect(scoreTolerance(2000, 500).sss).toBe(0);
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
      const score = (j: number, a = 0) =>
        Math.floor(((total - j - a) * 1_010_000 + j * 1_000_000 + a * 500_000) / total);
      const { min, max } = justiceRange(total);
      expect(min).toBeLessThanOrEqual(max);
      expect(score(min - 1)).toBeGreaterThan(AJ_HIGH);
      expect(score(min)).toBeLessThanOrEqual(AJ_HIGH);
      expect(score(max)).toBeGreaterThanOrEqual(AJ_LOW);
      expect(score(max + 1)).toBeLessThan(AJ_LOW);
      for (const justice of [min, max]) {
        const limits = scoreTolerance(total, justice);
        for (const [grade, target] of [["sss", 1_007_500], ["sssPlus", 1_009_000]] as const) {
          const attack = limits[grade]!;
          expect(score(justice, attack)).toBeGreaterThanOrEqual(target);
          expect(score(justice, attack + 1)).toBeLessThan(target);
        }
      }
    }
  });
});
