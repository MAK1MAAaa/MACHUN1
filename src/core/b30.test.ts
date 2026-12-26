import { describe, expect, it } from "vitest";
import type { SingleRating } from "../types";
import { B30_SIZE, getB30, getB30Summary, getRatingGains } from "./b30";
import { calculateRating } from "./rating";

function record(index: number, rating = index): SingleRating {
  return {
    id: String(index),
    title: `Song ${index}`,
    difficulty: "MAS",
    constant: 14,
    score: 1_000_000 + index,
    rating,
    updatedAt: "2026-08-03T00:00:00.000Z",
    source: "manual",
  };
}

describe("B30", () => {
  it("sorts descending and keeps exactly the best 30", () => {
    const scores = Array.from({ length: 35 }, (_, index) => record(index));
    const b30 = getB30(scores);
    expect(b30).toHaveLength(B30_SIZE);
    expect(b30[0].rating).toBe(34);
    expect(b30.at(-1)?.rating).toBe(5);
  });

  it("uses a fixed denominator of 30 for incomplete data", () => {
    const summary = getB30Summary([record(1, 15), record(2, 16)]);
    expect(summary.count).toBe(2);
    expect(summary.average).toBeCloseTo(31 / 30);
    expect(summary).not.toHaveProperty("total");
  });
});

describe("rating gains", () => {
  const played = (index: number, score: number, constant = 15): SingleRating => ({
    ...record(index), constant, score, rating: calculateRating(score, constant),
  });

  it("compares a BEST 30 chart with itself and an outside chart with the lowest slot", () => {
    const table = Array.from({ length: B30_SIZE }, (_, index) => played(index, 1_009_000));
    table[0] = played(0, 1_007_000);
    const outside = played(99, 1_007_400, 14.8);
    const gains = getRatingGains([...table, outside]);
    expect(gains.map(({ record: { id }, target, gap }) => [id, target, gap])).toEqual([["0", 1_007_500, 500]]);
    expect(gains[0].gain).toBeCloseTo((17 - calculateRating(1_007_000, 15)) / 30);
    const raised = getB30Summary([...table.slice(1), played(0, 1_007_500)]).average - getB30Summary(table).average;
    expect(gains[0].gain).toBeCloseTo(raised);
  });

  it("ignores finished charts and targets out of reach, largest gain first", () => {
    const gains = getRatingGains([played(1, 1_009_500), played(2, 1_002_000), played(3, 1_004_900), played(4, 1_006_100)]);
    expect(gains.map(gain => gain.record.id)).toEqual(["4", "3"]);
  });
});
